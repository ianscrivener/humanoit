import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {createHash} from 'node:crypto'
import {createPadContact,patches} from '../../src/dynamics/pad-contact.js'
import {attachSoles,fittedSoles} from '../../src/epic/soles.js'
import {createFootContact,soleSamples,bindSole,footContactSupport,requireFootContact} from '../../src/extremities/foot-contact.js'
import {encodePreview} from '../../src/motion/preview-encode.js'

// The preview imports material tables even with no wardrobe.
registerHooks({resolve(spec,ctx,next){
  if(spec==='virtual:dynamic-version')return {shortCircuit:true,url:'data:text/javascript,export default "test"'}
  return next(spec,ctx)
},load(url,context,next){
  if(url.endsWith('.css')||url.endsWith('/src/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default {}'}
  if(url.endsWith('/src/posing/solver-data.js'))return {format:'module',shortCircuit:true,source:'export const drivers=[],twists={},count=0,rows=[],columns=[],basis=[],packed=null,predictor=null'}
  return next(url,context)
}})
const {previewDecoder,joinSections}=await import('../../src/motion/preview-decode.js')
const {openPreview}=await import('../../src/motion/preview-cache.js')

const sides=['left','right'],toes=['bigtoe','indextoe','middletoe','ringtoe','littletoe']
function fixture(dense=false,size=1){
  const anchor=[],triangles=[],jointIds=[],offsets=[],pads=[]
  const jointNames=dense?['root',...toes.toReversed(),'ankle']:['foot',...toes]
  function pad(side,name,x,z,r,h){
    const sign=side==='left'?1:-1
    const start=jointIds.length,n=dense?8:4
    pads.push({side,name,start,n})
    for(let i=0;i<=n;i++){
      const a=2*Math.PI*(i-1)/n
      anchor.push(size*sign*(x+(i?r*Math.cos(a):0)),i?h:0,size*(z+(i?r*Math.sin(a):0))+(dense?.06:0))
      offsets.push(jointIds.length)
      jointIds.push(jointNames.indexOf(toes.includes(name)?name:dense?'ankle':'foot'))
      if(i)triangles.push(start,...(sign>0?[start+i,start+i%n+1]:[start+i%n+1,start+i]))
    }
  }
  for(const side of dense?sides.toReversed():sides){
    pad(side,'heel',.15,-.025,.030,.014)
    for(const [i,toe] of toes.entries()){
      pad(side,'ball',.11+i*.02,.118,.008,.008)
      pad(side,toe,.11+i*.02,.170,.006,.005)
    }
  }
  const body={anchor:Float32Array.from(anchor),triangles:Uint32Array.from(triangles),jointNames,jointIds,offsets,pads}
  if(dense){
    body.engine='radial'
    body.soles={right:alternate(body,'right'),left:alternate(body,'left')}
  }else attachSoles(body)
  return body
}

test('Humanoit classic, blended and enhanced soles match their pinned skin and overlay',()=>{
  const body=fixture(),contact=createFootContact(body)
  // Classic stays byte-identical to 36021fa. Enhanced pads spread from
  // yielding chambers only, which moves the rim without changing pressure.
  const expected=[
    [0,'3b8d45fa0244db947df26683412e73965cda11f08eb82e18d4d304a05dcc006a'],
    [60,'fb8f898557b18d182429f18323b6990b1a46de3125d28fddd79dbb7181f8ba11'],
    [100,'b6e2a4dd1730b11853b69e18996bf59a2c236e30a596772bd9694491b92b87bb']
  ]
  for(const [padResponse,hash] of expected){
    const p=body.anchor.slice()
    contact.apply(p,{left:.8,right:.2,previousLoad:{left:.4,right:.6},digits:{left:{padResponse},right:{padResponse}}})
    assert.equal(createHash('sha256').update(p).update(contact.pressure).digest('hex'),hash)
  }
})

// The second skin has eight rim samples, right first, and a root followed
// by the reversed digit joints. Its ankle carries both heel and ball.
function alternate(body,side){
  const offsets=Object.fromEntries(patches.map(name=>[name,[]]))
  for(const pad of body.pads)if(pad.side===side){
    for(let i=pad.start;i<=pad.start+pad.n;i++){
      const joint=body.jointNames[body.jointIds[i]]
      const name=joint==='ankle'?(body.anchor[3*i+2]<.08?'heel':'ball'):joint
      offsets[name].push(i*3)
    }
  }
  return soleSamples(body,side,'radial-1',offsets,new Float32Array(body.jointIds.length).fill(1))
}

test('a new engine can send its soles to a worker without sending a rig',()=>{
  const {engine,anchor,triangles,soles}=fixture(true)
  const body=structuredClone({engine,anchor,triangles,soles})
  assert.equal(footContactSupport(body,engine,{motion:true}).status,'unsupported')
  assert.equal(footContactSupport(body,engine).status,'available')
  Object.defineProperty(body,'engine',{get(){throw Error('Solver read the engine name')}})
  const contact=createFootContact(body)
  contact.apply(anchor.slice(),{left:.5,right:0,digits:{left:{padResponse:100}}})
  assert.equal(contact.pressure[soles.left.indices[0]/3],1)
  assert.equal(contact.pressure[soles.right.indices[0]/3],0)
})

test('posed normals, rest area and bindings belong to a particular sole',()=>{
  const body=fixture(true),left=bindSole(body,'left'),right=bindSole(body,'right')
  const p=body.anchor.slice(),pressure=new Float32Array(body.jointIds.length)
  const solve=createPadContact(left.surface)
  assert.throws(()=>solve(right.sample(body,p,pressure),{padResponse:100},{share:.5}),/different surface/)
  assert.throws(()=>left.sample(fixture(true),p,pressure),/different skin/)
  const frame=left.sample(body,p,pressure)
  const k=frame.surface.regions.heel[0]
  assert.ok(frame.surface.restAreas[k/3]>0)
  assert.equal(frame.normals[k+1],-1)
  const heel=body.pads.find(p=>p.side==='left')
  p[3*(heel.start+1)+1]+=.01
  assert.notEqual(left.sample(body,p,pressure).normals[k],0)
  assert.deepEqual(pressure,new Float32Array(pressure.length))
})

function runner(body,side,dense){
  const solve=createFootContact(body),pressure=solve.pressure
  const settings={padResponse:100,padRecovery:20}
  return ([zone,load,previous])=>{
    const p=body.anchor.slice()
    for(const pad of body.pads){
      const loaded=pad.side===side&&(zone==='all'||pad.name===zone)
      for(let i=pad.start;i<=pad.start+pad.n;i++){
        if(dense)p[i*3+2]-=.06
        p[i*3+1]+=loaded?0:.04
      }
    }
    const before=p.slice()
    const options={load:0,[side]:load,previousLoad:{[side]:previous},digits:{[side]:settings}}
    solve.apply(p,options)
    let x=0,z=0,sum=0
    const peaks=[],walls=[]
    for(const pad of body.pads){
      const {start,n}=pad
      const peak=Math.max(...pressure.subarray(start,start+n+1))
      if(pad.side!==side||!load||zone!=='all'&&zone!==pad.name)assert.equal(peak,0)
      else assert.ok(peak>0)
      if(pad.side!==side)continue
      peaks.push(peak)
      x+=peak*p[start*3];z+=peak*p[start*3+2];sum+=peak
      const k=3*(start+1)
      walls.push(before[k+1]-p[k+1],Math.abs(before[k]-p[k]))
      for(let i=start;i<=start+n;i++)assert.ok(p[i*3+1]>=-.00001)
    }
    return {positions:p,footPressure:pressure.slice(),digits:options.digits,peaks,walls,x:x/(sum||1),z:z/(sum||1)}
  }
}

const steps=[['air',0,0],['heel',.45,0],['ball',.65,.45],...toes.map(t=>[t,.35,.65]),
  ['ball',.3,.35],['all',.85,.3],['all',.85,.85],['all',.25,.85],['all',.25,.25],
  ['air',0,.25],['heel',.45,0]]

for(const side of sides)for(const size of [.9,1.1])test(side+' stance and recovery at scale '+size,()=>{
  const reference=runner(fixture(false,size),side,false),second=runner(fixture(true,size),side,true)
  const frames=steps.map(step=>{
    const a=reference(step),b=second(step)
    assert.ok(Math.hypot(a.x-b.x,a.z-b.z)<=.001)
    a.peaks.forEach((v,i)=>assert.ok(Math.abs(v-b.peaks[i])<=.01))
    a.walls.forEach((v,i)=>assert.ok(Math.abs(v-b.walls[i])<=.0001))
    return b
  })
  const [held,releasing,recovered,air,again]=frames.slice(-5)
  assert.ok(held.walls[0]>releasing.walls[0]&&releasing.walls[0]>recovered.walls[0])
  assert.ok(air.walls.every(v=>v===0))
  assert.deepEqual(again,frames[1])
  for(let i=steps.length-1;i>=0;i--)assert.deepEqual(second(steps[i]),frames[i])
})

test('fitted skin can change a toe seam without replacing the pose binding',()=>{
  const body=fixture(),skin={jointIds:body.jointIds.slice(),offsets:body.offsets}
  const toe=body.pads.find(p=>p.name==='bigtoe')
  skin.jointIds[toe.start]=0
  const fitted=fittedSoles(body,skin)
  const invalid=fittedSoles(body,{...skin,jointIds:skin.jointIds.map(()=>0)})
  assert.equal(footContactSupport(body,undefined,{dynamics:invalid}).status,'incompatible')
  const copy=structuredClone({body,fitted})
  assert.equal(footContactSupport(copy.body,undefined,{dynamics:copy.fitted}).status,'available')
  assert.equal(fitted.left.regions.bigtoe.length,body.soles.left.regions.bigtoe.length-1)
  assert.equal(fitted.left.regions.ball.length,body.soles.left.regions.ball.length+1)
  assert.equal(footContactSupport(copy.body,undefined,{dynamics:fitted}).status,'incompatible')
})

test('a worker reopening a pinned surface checks both revision and skin order',()=>{
  const open=()=>{
    const body=fixture(true)
    body.soles.left.topologyRevision='radial-v1'
    return body
  }
  const source=open(),body=open()
  const rest=createFootContact(source).rest(source.anchor,{left:{padResponse:100},right:{}})
  const check=()=>footContactSupport(body,body.engine,{rest}).status
  assert.equal(check(),'available')
  body.soles.left.indices.reverse()
  assert.equal(check(),'incompatible')
  body.soles.left.indices.reverse()
  body.soles.left.topologyRevision='radial-v2'
  assert.equal(check(),'incompatible')
})

test('project, worker and bound skin must agree before contact',()=>{
  const body={...fixture(),engine:'epic'}
  const rest=createFootContact(body).rest(body.anchor,{left:{padResponse:100},right:{}})
  const display={triangles:body.triangles.toReversed()},solver={...body}
  attachSoles(solver,display)
  const legacy=createFootContact(solver).rest(body.anchor,{left:{padResponse:100},right:{}})
  const split=structuredClone({body:{...body,...display},rest:legacy})
  assert.equal(footContactSupport(split.body,'epic',{rest:split.rest}).status,'available')
  const copy=structuredClone({body,rest})
  assert.equal(footContactSupport(copy.body,'epic',{rest:copy.rest}).status,'available')
  for(const [root,engine,binding,status] of [
    [null,'epic',null,'requires-package'],
    [{engine:'momentum'},'momentum',null,'unsupported'],
    [body,'momentum',null,'incompatible'],
    [{...body,soles:undefined},'epic',null,'unsupported'],
    [{...body,soles:{left:body.soles.left}},'epic',null,'unsupported'],
    [copy.body,'epic',rest,'incompatible'],
    [{...body,soles:{...body.soles,left:body.soles.right}},'epic',null,'incompatible'],
    [{...body,soles:{...body.soles,left:copy.body.soles.left}},'epic',null,'incompatible'],
    [body,'epic',[{...rest[0],side:'right'}],'incompatible'],
    [body,'epic',[{...rest[0],indices:rest[0].indices.toReversed()}],'incompatible'],
    [body,'epic',[{...rest[0],samples:rest[0].samples.slice(3)}],'incompatible'],
    [{...body,triangles:body.triangles.toReversed()},'epic',rest,'incompatible']
  ]){
    const answer=footContactSupport(root,engine,{rest:binding})
    assert.equal(answer.status,status)
    assert.ok(answer.reason)
    assert.throws(()=>requireFootContact(root,engine,{rest:binding}),{message:answer.reason})
  }
})

// Decode a real sparse overlay after crossing the worker boundary. A swapped
// pressure array has the correct length and peak, but fails the skin check.
for(const dense of [false,true])test('reload and reverse a baked step on '+(dense?'radial':'Humanoit')+' soles',t=>{
  const body=fixture(dense),encode=encodePreview()
  const vector=()=>new Float32Array(3)
  const head={anchor:vector(),teeth:vector(),eyeLeft:vector(),eyeRight:vector(),lashes:vector(),raw:vector()}
  const model={head,values:[],joints:vector(),rotations:Float32Array.of(0,0,0,1),positions:body.anchor}
  const frames=sides.flatMap(side=>{
    const step=runner(body,side,dense)
    return steps.map(key=>({...model,...step(key),footsie:true,dynamics:{loads:sides.map(s=>s===side?key[1]:0)}}))
  })
  const count=frames.length
  const {samples,layouts}=structuredClone(joinSections([{samples:frames.map(frame=>encode(frame,[]))}],0))
  const decode=previewDecoder(body,samples,layouts,1,{count})
  const client={postMessage(){},release(){}}
  const player=openPreview(body,model,[],client,{count,length:count-1,fps:1,streamed:true,layouts},decode({index:0}))
  t.after(()=>player.dispose())
  for(const index of [...frames.keys(),...Array.from(frames.keys()).reverse()]){
    client.onmessage({data:decode({index})})
    const frame=player.pose(index,true,0)
    assert.deepEqual(frame.positions,frames[index].positions)
    assert.deepEqual(frame.footPressure,frames[index].footPressure)
    assert.deepEqual(frame.footLoads,frames[index].dynamics.loads)
  }
})

test('motion commands, evaluation and the preview worker reject contact before changing the project',async t=>{
  const {motionPlayback}=await import('../../src/app/motion.js')
  const {calculate}=await import('../../src/app/models.js')
  const {createDynamics}=await import('../../src/dynamics/engine.js')
  const errors=[]
  globalThis.document={addEventListener(){}}
  globalThis.self={postMessage:result=>errors.push(result.error)}
  t.after(()=>{delete globalThis.self;delete globalThis.document})
  const state={engine:'epic',digits:{padResponse:100}}
  const ctx={runtime:{root:null},s:state,error:e=>errors.push(e.message)}
  const {reason}=footContactSupport(null,state.engine)
  const motion=motionPlayback(ctx)
  motion.selectClip('Footsie')
  assert.equal(ctx.side,undefined)
  await motion.start('FootRaise')
  assert.equal(motion.id,'Idle')
  motion.projectClip('Footsie')
  await motion.play()
  assert.equal(motion.active,false)
  assert.throws(()=>calculate(null,state),{message:reason})
  const wrapper={contactBody:{...fixture(),engine:'epic'},evaluate:()=>({posed:true})}
  assert.ok(calculate(wrapper,{...state,angles:{}}).posed)
  const radial=fixture(true)
  radial.evaluate=(_,pose,options)=>options
  const footContact={previousLoad:{left:.5}}
  const result=calculate(radial,{...state,engine:radial.engine,angles:{},footContact})
  assert.equal(result.digits,state.digits)
  assert.equal(result.footContact,footContact)
  const other={engine:'momentum'}
  assert.ok(calculate({...other,evaluate:()=>({posed:true})},{...state,...other,angles:{}}).posed)
  assert.throws(()=>createDynamics(other,{digits:state.digits}),{message:footContactSupport(other).reason})
  await import('../../src/motion/preview-worker.js')
  await self.onmessage({data:{projectEngine:state.engine,body:null,model:{digits:state.digits}}})
  assert.deepEqual(errors,[reason,reason,reason,reason])
})

test('a backward seek discards dynamic pad history',async()=>{
  const {mannequin}=await import('../fixtures/mannequin.mjs')
  const {createDynamics}=await import('../../src/dynamics/engine.js')
  const {body,rest,skin}=mannequin()
  const model={...rest,rest,skin,restJoints:rest.joints,restPositions:rest.positions,restRotations:rest.rotations,
    normals:new Float32Array(rest.positions.length),digits:{padResponse:100}}
  const sim=createDynamics(body,model)
  const initial=sim.step(model,{},{},0).positions.slice()
  sim.step(model,{lateral:80},{},60)
  const replay=sim.step(model,{},{},0)
  assert.deepEqual(replay.positions,initial)
  assert.ok(replay.footPressure.every(Number.isFinite))
})
