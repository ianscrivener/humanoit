import assert from 'node:assert/strict'
import test from 'node:test'
import {commands} from '../../src/automation/controls-protocol.js'
import {run} from '../../src/automation/controls.js'
import {CommandError} from '../../src/automation/errors.js'
import {extremityFixture} from '../extremities/measure-fixture.mjs'

function editor(){
  const s={
    engine:'epic',targets:{},look:{},digits:{left:{},right:{}},detail:{},custom:false,layers:[],
    head:{values:{},teeth:{},expression:{},rawExpression:{}}
  }
  const height={id:0,label:'Height',min:135,max:210,step:.01,metric:true,group:'Global'}
  const head={
    controls:[{id:'width',label:'Width',min:-100,max:100,group:'Face',step:1}],
    expressions:[],rawControls:[],teethControls:[]
  }
  const ctx={s,body:{controls:[height],head},bounds:[{min:150,max:195}],model:{values:[163.5]},undo:[],
    edit(write,phase,options){
      assert.equal(phase,'commit')
      this.undo.push(structuredClone(this.s))
      this.options=options
      write(this.s)
    }
  }
  function call(tool,input={},signal=new AbortController().signal){
    const name='humanoit_'+tool,spec=commands[name]
    return spec.outputSchema.parse(run(ctx,name,spec.inputSchema.parse(input),{signal,progress(){}}))
  }
  return {ctx,call}
}

test('character sliders use current bounds, stable IDs and one undo checkpoint across groups',()=>{
  const {ctx,call}=editor(),start=structuredClone(ctx.s)
  const ids=['body.0','face.width','digits.left.grip','skin.skinBlood']
  const before=call('list_controls',{ids}).controls
  assert.deepEqual(before[0],{id:'body.0',group:'Global',label:'Height',unit:'cm',min:150,max:195,step:.01,value:163.5,readOnly:false})
  const changes=ids.map((id,i)=>({id,value:[166.25,12,11,32][i]}))
  assert.deepEqual(call('set_controls',{changes}),{applied:changes})
  assert.equal(ctx.undo.length,1)
  assert.equal(ctx.options.measure,true)
  assert.deepEqual(call('list_controls',{ids}).controls.map(({id,value})=>({id,value})),changes)
  assert.equal(ctx.s.digits.right.grip,undefined)
  ctx.s=ctx.undo.pop()
  assert.deepEqual(ctx.s,start)
  assert.deepEqual(call('list_controls',{ids}).controls,before)
})

test('unknown, duplicate, rig-locked, cancelled and invalid batches leave every slider untouched',()=>{
  const {ctx,call}=editor()
  const first={id:'face.width',value:12}
  for(const invalid of [first,{id:'body.0',value:149},{id:'teeth.seed',value:2.3},
    {id:'__proto__.x',value:32},{id:'targets.0',value:170}]){
    assert.throws(()=>call('set_controls',{changes:[first,invalid]}),CommandError)
  }
  assert.throws(()=>call('set_controls',{changes:[first]},AbortSignal.abort()),{name:'AbortError'})
  ctx.s.rig={version:1,mode:'joints'}
  assert.throws(()=>call('set_controls',{changes:[first]}),/locked/)
  assert.deepEqual(ctx.s.head.values,{})
  assert.equal(ctx.undo.length,0)
})

test('measurements distinguish pins, fitted and sculpted values, and use millimetres for landmarks',()=>{
  const {ctx,call}=editor()
  ctx.s.engine='momentum'
  delete ctx.body.head
  ctx.s.targets[0]=171
  ctx.model.creatorValues=[170]
  ctx.model.positions=[.1,1.5,-.2,0,1.8,0]
  ctx.body.landmarks={left:{wrist:0},crown:1}
  const report=call('measurements')
  assert.deepEqual(report.measurements[0],{id:'body.0',group:'Global',label:'Height',unit:'cm',
    target:171,fitted:170,value:163.5,min:150,max:195,readOnly:false})
  assert.deepEqual(report.landmarks[0],{id:'body.left.wrist',label:'left wrist',x:100,y:1500,z:-200})
})

test('camera capture validates size and preset, and restores the viewport even on a rendering failure',()=>{
  const {ctx,call}=editor()
  assert.throws(()=>call('capture',{width:8192}))
  assert.throws(()=>call('capture',{focus:'unknown'}))
  const calls=[]
  ctx.dom={}
  ctx.stage={camera:{aspect:2,updateProjectionMatrix(){},updateMatrixWorld(){}},renderer:{
    getSize:v=>v.set(960,480),getPixelRatio:()=>2,setDrawingBufferSize:(...args)=>calls.push(args)
  }}
  ctx.view={save:()=>42,focus(){throw Error('Render failed')},restore:saved=>calls.push(saved)}
  assert.throws(()=>call('capture',{width:400,height:500,focus:'eyes'}),/Render failed/)
  assert.deepEqual(calls,[[400,500,1],[960,480,2],42])
  assert.equal(ctx.stage.camera.aspect,2)
})

test('regional identity reads reuse the measured preset without mutating the live fit',()=>{
  const {ctx,call}=editor()
  const key='local_neck_0'
  let reads=0
  const native={
    identityNames:[key],
    evaluate(prior,preset,options){
      assert.equal(options.inspectOnly,true)
      reads++
      return {raw:[.5]}
    },
    identityControls:(prior,channels)=>[prior[0]+channels[key]]
  }
  Object.assign(ctx.body,{native,rawNames:[key],presets:{sample:{}}})
  Object.assign(ctx.s,{preset:'sample',sourceRaw:[.75]})
  const ids=['identity.'+key]
  assert.equal(call('list_controls',{ids}).controls[0].value,.25)
  call('set_controls',{changes:[{id:ids[0],value:.5}]})
  assert.equal(ctx.options.resetFit,true)
  assert.equal(call('list_controls',{ids}).controls[0].value,.5)
  assert.equal(reads,1)
})

test('stale reads reject the entire batch before any write or undo checkpoint',()=>{
  const {ctx,call}=editor()
  const changes=[{id:'face.width',value:12,expected:0},{id:'body.0',value:167,expected:163.5}]
  ctx.s.targets[0]=165
  assert.throws(()=>call('set_controls',{changes}),/Slider changed: body\.0/)
  assert.deepEqual(ctx.s.head.values,{})
  assert.equal(ctx.undo.length,0)
  changes[1].expected=165
  assert.deepEqual(call('set_controls',{changes}).applied,[{id:'face.width',value:12},{id:'body.0',value:167}])
  assert.equal(ctx.undo.length,1)
})

test('hand and foot surfaces use side-specific defaults, stale checks and a single undoable edit',()=>{
  const {ctx,call}=editor()
  ctx.s.look.shade='wire'
  const ids=['hand.left.veinPattern','hand.right.veinPattern','foot.left.tendon']
  const start=structuredClone(ctx.s)
  const [left,right,foot]=call('list_controls',{ids}).controls
  assert.equal(left.unit,'%')
  assert.equal(left.value,50)
  assert.equal(right.value,36)
  assert.deepEqual(ctx.s,start)
  const changes=[{id:foot.id,value:10,expected:foot.value},{id:right.id,value:55,expected:left.value}]
  assert.throws(()=>call('set_controls',{changes}),/Slider changed: hand.right.veinPattern/)
  assert.deepEqual(ctx.s,start)
  assert.equal(ctx.undo.length,0)
  changes[1].expected=right.value
  call('set_controls',{changes})
  assert.deepEqual(ctx.undo,[start])
  assert.equal(ctx.s.look.shade,'wire')
  assert.equal(ctx.s.look.handDetail.right.veinPattern,55)
  assert.equal(ctx.s.look.handDetail.left,undefined)
  assert.equal(ctx.s.look.footDetail.left.tendon,10)
  assert.equal(ctx.s.look.footDetail.right,undefined)
  assert.deepEqual(call('list_controls',{ids}).controls.map(c=>c.value),[50,55,10])
  ctx.s=ctx.undo.pop()
  assert.deepEqual(ctx.s,start)
})

for(const [toggle,tip,polish,pad] of [
  ['fingerPlates','thumbNailEdge','fingerPlateTint','thumbNailWidth'],
  ['toePlates','bigtoeNailEdge','toePlateTint','bigtoeNailWidth']
])test(toggle+' governs edits on its own side and preserves hidden settings',()=>{
  const {ctx,call}=editor()
  const id='digits.left.'+toggle,edge='digits.left.'+tip
  const enable={id,value:100,expected:0},adjust={id:edge,value:1.2,expected:0}
  const ids=[id,edge,'digits.left.'+polish,'digits.right.'+tip,'digits.left.'+pad]
  const locks=()=>call('list_controls',{ids}).controls.map(c=>c.readOnly)
  assert.deepEqual(locks(),[false,true,true,true,false])
  for(const changes of [[adjust],[{...enable,value:50}],[{...enable,id:'digits.right.'+toggle},adjust],
    [enable,{...adjust,expected:2}]]){
    assert.throws(()=>call('set_controls',{changes}),CommandError)
    assert.equal(ctx.undo.length,0)
  }
  call('set_controls',{changes:[adjust,enable]})
  assert.equal(ctx.undo.length,1)
  assert.deepEqual(locks(),[false,false,false,true,false])
  const disable={id,value:0,expected:100}
  assert.throws(()=>call('set_controls',{changes:[{id:edge,value:2},disable]}),/locked/)
  assert.equal(ctx.undo.length,1)
  call('set_controls',{changes:[disable]})
  assert.deepEqual(ctx.s.digits.left,{[toggle]:0,[tip]:1.2})
  call('set_controls',{changes:[enable,{id:edge,value:1.5,expected:1.2}]})
  assert.deepEqual(ctx.s.digits.left,{[toggle]:100,[tip]:1.5})
})

test('plate switches respect shared values, side overrides and rig locks',()=>{
  const {ctx,call}=editor()
  Object.assign(ctx.s.digits,{fingerPlates:100,toePlates:100,left:{fingerPlates:0},right:{toePlates:0}})
  const ids=['digits.left.thumbNailEdge','digits.right.thumbNailEdge','digits.left.bigtoeNailSeat','digits.right.bigtoeNailSeat']
  const locks=()=>call('list_controls',{ids}).controls.map(c=>c.readOnly)
  assert.deepEqual(locks(),[true,false,false,true])
  assert.throws(()=>call('set_controls',{changes:[{id:ids[3],value:10}]}),/locked/)
  ctx.s.rig={version:1,mode:'joints'}
  assert.deepEqual(locks(),[true,true,true,true])
  assert.throws(()=>call('set_controls',{changes:[{id:'digits.left.fingerPlates',value:100},{id:ids[0],value:1}]}),/locked/)
  assert.equal(ctx.undo.length,0)
})

test('extremity tool reads rest dimensions for either side and omits internal geometry',()=>{
  const {ctx,call}=editor(),{b,m}=extremityFixture()
  ctx.body=b
  ctx.model=m
  m.positions.fill(0)
  const measure=(area,side)=>call('measure_extremity',{area,side})
  const left=measure('hands','left'),right=measure('hands','right')
  assert.equal(left.space,'rest')
  assert.equal(left.unit,'mm')
  assert.equal(left.side,'left')
  assert.equal(left.area,'hands')
  assert.equal(left.overall.find(o=>o.id==='palmWidth').controlId,'digits.left.palmWidth')
  assert.equal(left.overall.find(o=>o.id==='reach').controlId,null)
  assert.equal(left.digits[0].pipToShaft,null)
  const index=left.digits[1]
  assert.equal(index.id,'index')
  assert.deepEqual(index.segmentsMm.map(Math.round),[34,24,20])
  assert.equal(Math.round(index.lengthMm),78)
  assert.equal(Math.round(index.pipWidthMm),18)
  assert.equal(Math.round(index.midShaftWidthMm),15)
  assert.ok(Math.abs(index.pipToShaft-1.2)<1e-8)
  assert.ok(Math.abs(right.digits[1].pipToShaft-1)<1e-8)
  const foot=measure('feet','right')
  assert.equal(foot.overall.find(o=>o.id==='forefootWidth').controlId,'digits.right.forefootWidth')
  assert.equal(foot.overall.find(o=>o.id==='forefootWidth').mm,null)
  assert.equal(foot.digits[0].id,'bigtoe')
  assert.equal(foot.digits[0].pipWidthMm,null)
  assert.equal(foot.digits[0].midShaftWidthMm,null)
  assert.equal(foot.digits[0].pipToShaft,null)
  assert.equal(ctx.undo.length,0)
})

test('extremity measurements require explicit area, side and a loaded MetaHuman rest model',()=>{
  const {ctx,call}=editor()
  const args={area:'hands',side:'left'}
  for(const change of [{area:'head'},{side:'both'},{side:undefined},{extra:'positions'}])
    assert.throws(()=>call('measure_extremity',{...args,...change}),{name:'ZodError'})
  assert.throws(()=>call('measure_extremity',args),CommandError)
  ctx.s.engine='momentum'
  assert.throws(()=>call('measure_extremity',args),CommandError)
})

test('proportions and local contours follow UI units, lock rules and one undo',()=>{
  const {ctx,call}=editor()
  const ids=['contour.bladeRelief','contour.backBlend','proportion.ribZ','proportion.ribDepth']
  const read=()=>call('list_controls',{ids}).controls
  assert.deepEqual(read().map(c=>[c.unit,c.step]),[['mm',.01],['%',1],['mm',1],['%',1]])
  assert.deepEqual(ctx.s.detail,{})
  const changes=ids.map((id,i)=>({id,value:[1.25,40,-3,2][i],expected:0}))
  call('set_controls',{changes})
  assert.deepEqual(ctx.s.detail,{localContours:{bladeRelief:1.25,backBlend:40},proportionVersion:2,proportions:{ribZ:-3,ribDepth:2}})
  assert.equal(ctx.s.custom,false)
  assert.throws(()=>call('set_controls',{changes}),/changed/)
  assert.equal(ctx.undo.length,1)
  ctx.s=ctx.undo.pop()
  assert(read().every(c=>c.value===0))
  ctx.s.rig={version:1,mode:'joints'}
  assert(read().every(c=>c.readOnly))
  assert.throws(()=>call('set_controls',{changes}),/locked/)
  ctx.fixed=true
  assert.throws(read,/Unknown slider/)
})

test('current captures refuse a moving view and restore the live aspect after a failed still',()=>{
  const {ctx,call}=editor(),args={angle:'current',width:512,height:512}
  ctx.dom={}
  const calls=[]
  ctx.stage={camera:{aspect:2,updateProjectionMatrix(){},updateMatrixWorld(){}},renderer:{
    getSize:v=>v.set(960,480),getPixelRatio:()=>2,setDrawingBufferSize:(...args)=>calls.push(args)
  },render(options){
    if(options?.studioOnly)throw Error('Render failed')
    calls.push(this.camera.aspect)
  }}
  ctx.view={spin:true}
  assert.throws(()=>call('capture',args),/Pause/)
  ctx.view.spin=false
  ctx.motion={active:true}
  assert.throws(()=>call('capture',args),/Pause/)
  ctx.motion.active=false
  assert.throws(()=>call('capture',args),/Render failed/)
  assert.deepEqual(calls,[[512,512,1],[960,480,2],2])
})

test('neck seating and regional smoothing share an edit and preserve paint and brush strokes',()=>{
  const {ctx,call}=editor(),h=ctx.s.head
  const ids=['neckFit.length','neckFit.width','smoothing.chin','smoothing.cheeks','smoothing.forehead']
  const before=structuredClone(h)
  const rows=call('list_controls',{ids}).controls
  assert.deepEqual(rows.map(c=>[c.unit,c.min,c.max,c.value]),
    [['mm',-32,20,0],['%',-18,18,0],...Array(3).fill(['%',0,100,0])])
  assert.deepEqual(h,before)
  h.smoothing={paint:{3:12},cheeks:11}
  h.localSmoothing={4:[.1,0,.1]}
  const changes=[{id:ids[0],value:-25},{id:ids[1],value:8},{id:ids[2],value:20}]
  call('set_controls',{changes})
  assert.equal(ctx.undo.length,1)
  assert.deepEqual(h.neckFit,{length:-25,width:8})
  assert.deepEqual(h.smoothing,{paint:{3:12},cheeks:11,chin:20})
  call('set_controls',{changes:changes.map(({id})=>({id,value:0}))})
  assert.equal(Object.hasOwn(h,'neckFit'),false)
  assert.deepEqual(h.smoothing,{paint:{3:12},cheeks:11,chin:0})
  assert.deepEqual(h.localSmoothing,{4:[.1,0,.1]})
  ctx.s.rig={version:1,mode:'joints'}
  assert(call('list_controls',{ids}).controls.every(c=>c.readOnly))
  assert.throws(()=>call('set_controls',{changes}),/locked/)
})

test('preview edits enter Full, preserve both fills and keep the saved rig separate from visibility',()=>{
  const {ctx,call}=editor()
  ctx.stage={figure:{get animeFaceActive(){
    const {shade,renderStyle,animeFace}=ctx.s.look
    return shade==='studio'&&renderStyle==='anime'&&animeFace
  }}}
  ctx.s.look={shade:'wire',drawingFit:true,keyPower:82,pipelineSettings:{wire:{opacity:30},anime:{shadow:45}}}
  const before=structuredClone(ctx.s),expected=call('get_preview')
  assert.equal(expected.renderStyle,'realistic')
  assert.equal(expected.mode,'wire')
  assert.equal(expected.settings.realistic.key,100)
  assert.equal(expected.settings.anime.ink,50)
  const anime=call('set_preview',{renderStyle:'anime',animeFace:true,settings:{ink:42,faceLight:65},expected})
  assert.equal(anime.mode,'studio')
  assert.equal(anime.animeFaceActive,true)
  assert.deepEqual(anime.settings.anime,{...expected.settings.anime,ink:42,faceLight:65})
  assert.deepEqual(call('set_preview',{renderStyle:'anime',expected:anime}),anime)
  assert.equal(ctx.undo.length,1)
  assert.deepEqual(ctx.undo[0],before)
  const real=call('set_preview',{renderStyle:'realistic',settings:{exposure:-.15,key:115},expected:anime})
  assert.equal(real.animeFace,true)
  assert.equal(real.animeFaceActive,false)
  assert.deepEqual(real.settings.anime,anime.settings.anime)
  assert.deepEqual(real.settings.realistic,{...expected.settings.realistic,exposure:-.15,key:115})
  call('set_preview',{renderStyle:'anime',mode:'wire',settings:{ink:50}})
  assert.deepEqual(ctx.s.look.pipelineSettings.anime,{shadow:45,faceLight:65})
  assert.deepEqual(ctx.s.look.pipelineSettings.wire,{opacity:30})
  assert.equal(ctx.s.look.keyPower,82)
  assert.equal(ctx.s.look.drawingFit,true)
  assert.equal(call('get_preview').mode,'wire')
})

test('Realistic preview toggles and diffusion round-trip through MCP as typed settings',()=>{
  const {ctx,call}=editor()
  ctx.stage={figure:{}}
  const expected=call('get_preview')
  const renderStyle='realistic'
  const settings={portrait:true,deepDiffusion:true,matteFloor:true,diffusion:35}
  const result=call('set_preview',{renderStyle,settings,expected})
  assert.deepEqual(result.settings.realistic,{...expected.settings.realistic,...settings})
  assert.deepEqual(call('get_preview'),result)
  assert.throws(()=>call('set_preview',{renderStyle,settings:{portrait:1}}))
  assert.throws(()=>call('set_preview',{renderStyle,settings:{diffusion:true}}))
  assert.throws(()=>call('set_preview',{renderStyle,expected}),/Preview changed/)
  assert.equal(ctx.undo.length,1)
})

test('invalid, stale and unavailable preview settings never partially switch the renderer',()=>{
  const {ctx,call}=editor()
  ctx.stage={figure:{}}
  const expected=call('get_preview')
  ctx.s.look.pipelineSettings={anime:{ink:22}}
  const before=structuredClone(ctx.s)
  const set=args=>call('set_preview',{renderStyle:'anime',...args})
  assert.throws(()=>set({expected}),/Preview changed/)
  for(const args of [{renderStyle:'clay'},{mode:'anime'},{settings:{ink:101}},{settings:{url:1}},
    {settings:{ink:22.5}},{settings:{ink:60,key:10}},{settings:{faceLight:20}},
    {renderStyle:'realistic',settings:{exposure:.03}},{renderStyle:'realistic',animeFace:true}])
    assert.throws(()=>set(args))
  delete ctx.body.head
  assert.equal(call('get_preview').animeFaceAvailable,false)
  assert.throws(()=>set({animeFace:true}),/supported head/)
  assert.deepEqual(ctx.s,before)
  assert.equal(ctx.undo.length,0)
  assert.equal(set({}).renderStyle,'anime')
})

test('head pitch edits use the posture axis, preserve other rotations and respect locks',()=>{
  const {ctx,call}=editor()
  ctx.s.angles={neck_01:[1,2,-6],neck_02:[0,0,-1]}
  const ids=['posture.neck_01','posture.neck_02','posture.head']
  assert.deepEqual(call('list_controls',{ids}).controls.map(c=>c.value),[-6,-1,0])
  const changes=ids.map((id,i)=>({id,value:i===2?1.5:0}))
  call('set_controls',{changes})
  assert.deepEqual(ctx.s.angles,{neck_01:[1,2,0],head:[0,0,1.5]})
  ctx.motion={active:true}
  assert.throws(()=>call('set_controls',{changes}),/locked/)
})

test('arm pose batches keep other axes, respect locks and label manual target edits as pins',()=>{
  const {ctx,call}=editor()
  ctx.s.angles={upperarm_l:[1,2,3]}
  ctx.s.fitTargets={0:163.5}
  const ids=['pose.upperarm_l.y','pose.upperarm_l.z','pose.hand_r.x','body.0']
  const changes=ids.map((id,i)=>({id,value:[-7,4,6,163.5][i]}))
  call('set_controls',{changes})
  assert.deepEqual(ctx.s.angles,{upperarm_l:[1,-7,4],hand_r:[6,0,0]})
  assert.equal(ctx.s.fitTargets,undefined)
  assert.equal(ctx.undo.length,1)
  ctx.motion={dynamic:true}
  assert.throws(()=>call('set_controls',{changes}),/locked/)
  ctx.motion={}
  ctx.s.poseOffsets={}
  assert.throws(()=>call('set_controls',{changes}),/locked/)
  assert.equal(ctx.undo.length,1)
})
