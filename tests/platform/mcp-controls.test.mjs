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
  assert.equal(expected.settings.realistic.dermisSplit,false)
  const settings={portrait:true,deepDiffusion:true,dermisSplit:true,matteFloor:true,diffusion:35}
  const result=call('set_preview',{renderStyle,settings,expected})
  assert.deepEqual(result.settings.realistic,{...expected.settings.realistic,...settings})
  assert.deepEqual(call('get_preview'),result)
  assert.throws(()=>call('set_preview',{renderStyle,settings:{portrait:1}}))
  assert.throws(()=>call('set_preview',{renderStyle,settings:{diffusion:true}}))
  assert.throws(()=>call('set_preview',{renderStyle,settings:{dermisSplit:1}}))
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

test('leg pose batches keep other axes and respect playback locks',()=>{
  const {ctx,call}=editor()
  ctx.s.angles={thigh_l:[1,2,3]}
  const ids=['pose.thigh_l.y','pose.thigh_r.y','pose.calf_l.z','pose.foot_r.x']
  const changes=ids.map((id,i)=>({id,value:[-4,4,2,1][i]}))
  assert.ok(call('list_controls',{ids}).controls.every(c=>c.group.startsWith('Leg pose')))
  call('set_controls',{changes})
  assert.deepEqual(ctx.s.angles,{thigh_l:[1,-4,3],thigh_r:[0,4,0],calf_l:[0,0,2],foot_r:[1,0,0]})
  assert.equal(ctx.undo.length,1)
  ctx.motion={active:true}
  assert.throws(()=>call('set_controls',{changes}),/locked/)
})

test('T stance control sets the base pose at full strength and keeps joint edits',()=>{
  const {ctx,call}=editor()
  Object.assign(ctx.s,{pose:'asianFitted',amount:60,angles:{upperarm_l:[0,3,0]}})
  assert.equal(call('list_controls',{ids:['pose.t']}).controls[0].value,0)
  call('set_controls',{changes:[{id:'pose.t',value:1},{id:'pose.upperarm_r.y',value:-3}]})
  assert.equal(ctx.s.pose,'t')
  assert.equal(ctx.s.amount,100)
  assert.deepEqual(ctx.s.angles,{upperarm_l:[0,3,0],upperarm_r:[0,-3,0]})
  assert.equal(call('list_controls',{ids:['pose.t']}).controls[0].value,1)
  ctx.motion={active:true}
  assert.throws(()=>call('set_controls',{changes:[{id:'pose.t',value:0}]}),/locked/)
})

test('face map strength follows any primary channel while skin detail stays on base color or normals',()=>{
  const {ctx,call}=editor()
  const strength='appearance.mapFaceStrength',detail='appearance.mapFaceDetail'
  const read=ids=>call('list_controls',{ids}).controls
  assert.throws(()=>call('list_controls',{ids:[strength]}),/Unknown slider/)
  assert.throws(()=>call('list_controls',{ids:[detail]}),/Unknown slider/)

  for(const channel of ['Specular','Roughness']){
    ctx.s.look.mapFaceStrength=100
    ctx.s.attachments={['mapFace'+channel]:{id:channel}}
    assert.deepEqual(read([strength])[0],{
      id:strength,label:'Face map strength',group:'Face maps',unit:'%',min:0,max:100,step:1,value:100,readOnly:false
    })
    assert.throws(()=>call('list_controls',{ids:[detail]}),/Unknown slider/)
    const before=structuredClone(ctx.s),undo=ctx.undo.length
    assert.throws(()=>call('set_controls',{changes:[
      {id:strength,value:65,expected:100},{id:detail,value:30}
    ]}),/Unknown slider/)
    assert.deepEqual(ctx.s,before)
    assert.equal(ctx.undo.length,undo)
    assert.throws(()=>call('set_controls',{changes:[{id:strength,value:65,expected:99}]}),/Slider changed/)
    assert.throws(()=>call('set_controls',{changes:[{id:strength,value:101,expected:100}]}),/outside slider range/)
    call('set_controls',{changes:[{id:strength,value:65,expected:100}]})
    assert.equal(ctx.s.look.mapFaceStrength,65)
  }

  for(const channel of ['BaseColor','Normal']){
    ctx.s.attachments={['mapFace'+channel]:{id:channel}}
    assert.equal(read([detail])[0].value,ctx.s.look.mapFaceDetail??0)
    call('set_controls',{changes:[{id:detail,value:60,expected:ctx.s.look.mapFaceDetail??0}]})
    assert.equal(ctx.s.look.mapFaceDetail,60)
  }
})
test('independent face chroma is discoverable while attached and cannot enable inactive overrides',()=>{
  const {ctx,call}=editor()
  const ids=['appearance.mapFaceChromaStrength']
  const controls=()=>call('list_controls',{ids}).controls
  assert.throws(controls)
  ctx.s.attachments={mapFaceChroma:{id:'a'}}
  Object.assign(ctx.s.look,{textureOverrides:false,mapFaceStrength:43,mapFaceDetail:74,mapFaceScatter:12})
  const original={...ctx.s.look}
  assert.equal(controls()[0].value,100)
  for(const value of [0,61,100]){
    call('set_controls',{changes:[{id:ids[0],value}]})
    assert.equal(controls()[0].value,value)
    assert.deepEqual(ctx.s.look,{...original,mapFaceChromaStrength:value})
  }
  assert.throws(()=>call('set_controls',{changes:[{id:ids[0],value:101}]}))
  delete ctx.s.attachments.mapFaceChroma
  assert.throws(controls)
})

test('each face map attachment exposes only the sliders that affect it',()=>{
  const {ctx,call}=editor()
  const listed=(...slots)=>{
    ctx.s.attachments=Object.fromEntries(slots.map(k=>['mapFace'+k,{id:k}]))
    return call('list_controls',{query:'mapFace'}).controls.map(c=>c.id.replace('appearance.mapFace','')).sort()
  }
  assert.deepEqual(listed('Roughness'),['Strength'])
  assert.deepEqual(listed('Chroma'),['ChromaStrength'])
  assert.deepEqual(listed('Roughness','Chroma'),['ChromaStrength','Strength'])
  assert.deepEqual(listed('BaseColor'),['Detail','Strength'])
  assert.deepEqual(listed('Normal'),['Detail','Scatter','Strength'])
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

test('adult age preserves the solved fit and follows identity locks and undo',()=>{
  const {ctx,call}=editor(),id='body.age'
  Object.assign(ctx.s,{solved:[1,2],targets:{0:170},layers:[{}]})
  const read=()=>call('list_controls',{ids:[id]}).controls[0]
  const write=value=>call('set_controls',{changes:[{id,value}]})
  assert.deepEqual(read(),{id,label:'Age',group:'Adult shape',min:20,max:80,step:1,unit:'yr',value:30,readOnly:false})
  for(const invalid of [19,50.5,81])assert.throws(()=>write(invalid),CommandError)
  write(70)
  assert.equal(read().value,70)
  assert.equal(ctx.options.measure,false)
  assert.equal(ctx.options.resetFit,false)
  assert.deepEqual(ctx.s,{...ctx.undo[0],detail:{age:70}})
  ctx.s=ctx.undo.pop()
  assert.equal(read().value,30)
  call('set_controls',{changes:[{id,value:60},{id:'body.0',value:166}]})
  assert.equal(ctx.options.measure,true)
  ctx.s.rig={version:1,mode:'joints'}
  assert.equal(read().readOnly,true)
  assert.throws(()=>write(20),/locked/)
  ctx.fixed=true
  assert.throws(()=>write(20),/Unknown slider/)
})

test('arm sliders keep side overrides, shared edits, undo and rig locks consistent',()=>{
  const {ctx,call}=editor()
  const ids=['proportion.arm','proportion.left.arm','proportion.right.arm',
    'contour.left.forearmLength','contour.right.forearmLength','contour.right.Armdepth8']
  const read=()=>call('list_controls',{ids}).controls.map(c=>c.value)
  const set=(...changes)=>call('set_controls',{changes:changes.map(([id,value])=>({id,value}))})
  set([ids[0],12])
  assert.deepEqual(read(),[12,12,12,0,0,0])
  set([ids[1],0],[ids[3],4],[ids[4],-3.5],[ids[5],1.25])
  assert.equal(ctx.s.detail.proportionVersion,2)
  assert.deepEqual(read(),[6,0,12,4,-3.5,1.25])
  for(const batch of [[[ids[1],5],[ids[0],2]],[[ids[0],2],[ids[2],5]],[[ids[1],7],['contour.left.rise',3]]])
    assert.throws(()=>set(...batch),CommandError)
  assert.equal(ctx.undo.length,2)
  set([ids[0],8],['contour.forearmLength',0])
  assert.deepEqual(read(),[8,8,8,0,0,1.25])
  assert.deepEqual(ctx.s.detail.proportions,{arm:8})
  ctx.s=ctx.undo.pop()
  assert.deepEqual(read(),[6,0,12,4,-3.5,1.25])
  ctx.s.rig={version:1,mode:'joints'}
  assert.throws(()=>set([ids[1],4]),/locked/)
})

test('crossing zero during a shared arm edit keeps a legacy fit on its original mapping',()=>{
  const {ctx,call}=editor()
  ctx.s.detail.proportions={arm:5}
  for(const value of [0,-3])call('set_controls',{changes:[{id:'proportion.arm',value}]})
  assert.equal(ctx.s.detail.proportionVersion,undefined)
  assert.deepEqual(ctx.s.detail.proportions,{arm:-3})
})

test('a shared mean cannot guard an asymmetric edit or bypass the integer step',()=>{
  const {ctx,call}=editor()
  const [both,left,right]=['proportion.arm','proportion.left.arm','proportion.right.arm']
  const read=()=>call('list_controls',{ids:[both,left,right]}).controls.map(c=>c.value)
  const set=(...changes)=>call('set_controls',{changes})
  set({id:both,value:0,expected:0})
  set({id:left,value:10},{id:right,value:-10})
  assert.deepEqual(read(),[0,10,-10])
  const before=ctx.undo.length
  assert.throws(()=>set({id:'body.age',value:70},{id:both,value:3,expected:0}),/left and right IDs/)
  assert.throws(()=>set({id:left,value:0,expected:10},{id:right,value:0,expected:0}),/Slider changed/)
  assert.equal(ctx.undo.length,before)
  assert.deepEqual(read(),[0,10,-10])
  set({id:left,value:13,expected:10},{id:right,value:0,expected:-10})
  assert.deepEqual(read(),[6.5,13,0])
  assert.throws(()=>set({id:both,value:6.5,expected:6.5}),/left and right IDs/)
  assert.throws(()=>set({id:both,value:6.5}),/whole number/)
  set({id:both,value:7})
  assert.deepEqual(read(),[7,7,7])
  set({id:'contour.right.forearmLength',value:3.5})
  assert.throws(()=>set({id:'contour.forearmLength',value:0,expected:1.75}),/left and right IDs/)
})
