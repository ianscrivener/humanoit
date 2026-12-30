import {test} from 'node:test'
import assert from 'node:assert/strict'
import {captureTake,takeTrack} from '../../src/motion/take.js'
import {previewInput} from '../../src/motion/preview-input.js'
import {previewBodyKey} from '../../src/motion/preview-store.js'
import {encodePreview} from '../../src/motion/preview-encode.js'
import {previewDecoder,joinSections} from '../../src/motion/preview-decode.js'
import {openPreview} from '../../src/motion/preview-cache.js'

const vector=()=>new Float32Array(3)
function actor(){
  const head={anchor:vector(),teeth:vector(),eyeLeft:vector(),eyeRight:vector(),lashes:vector(),raw:vector()}
  const positions=new Float32Array(9)
  const model={positions,head,rest:{},values:vector(),joints:vector(),rotations:Float32Array.of(0,0,0,1),restPositions:positions}
  const root={regions:{},parents:[],triangles:new Uint32Array(),anchor:positions,head:{previewState(){},motionTables(){}}}
  for(const key of ['jointBase','jointRotation','offsets','jointIds','weights'])root[key]=vector()
  const digits={left:{indextoeDip:0,padResponse:68,heelSoftness:86},right:{toeGather:12}}
  return {model,runtime:{root},dynamics:{enabled:true},s:{look:{},digits}}
}

for(const length of [5,17])test(length+' s standing capture preserves its 24 Hz clock, loads, spring inputs and closing key in a worker',async()=>{
  const period=length*24
  const support={left:Float32Array.of(.7),right:Float32Array.of(.9)}
  const clip={footsie:true,body:true,planted:true,fps:24,length,support,revision:'synthetic',sampler(){
    const feet={left:new Float32Array(100),right:new Float32Array(100)}
    return t=>{
      const frame=Math.round((t%length)*24)
      feet.left[0]=frame
      feet.right[99]=-frame
      return {feet,previousLoad:{left:frame/512,right:1-frame/512},rotations:Float32Array.of(frame),translations:Float32Array.of(-frame)}
    }
  }}
  const data=captureTake(actor(),clip)
  assert.equal(data.count,period+1)
  assert.equal(data.stride,1)
  assert.equal(data.fps,24)
  assert.equal(data.physics,false)
  assert.equal(data.revision,clip.revision)
  const track=await takeTrack(structuredClone(data))
  assert.ok(track.footsie&&track.body&&track.planted)
  const sample=track.sampler({})
  for(const i of [period-1,0,1,62,76,30,15,119,120,period]){
    const pose=sample(i/24),frame=i%period
    assert.equal(pose.time,i/24)
    assert.equal(pose.feet.left[0],frame)
    assert.equal(pose.feet.right[99],-frame)
    assert.equal(pose.rotations[0],frame)
    assert.equal(pose.translations[0],-frame)
    assert.deepEqual(pose.previousLoad,{left:frame/512,right:1-frame/512})
    assert.deepEqual(pose.support,support)
  }
  assert.deepEqual(sample(0).feet,sample(length).feet)
})

test('the live body and motion worker key only the nail beds used by the foot solver',async t=>{
  globalThis.document={baseURI:'http://localhost/'}
  t.after(()=>{delete globalThis.document})
  const ctx=actor(),body=ctx.runtime.root
  const toes=[{side:'left',id:'bigtoe',jointName:'tip',bed:[9,25,0,7,4,4]}]
  body.nailBeds={toes,fingers:[]}
  for(const template of ['standard','Sitting','Footsie']){
    const input=structuredClone(previewInput(ctx,template))
    const key=await previewBodyKey(input)
    assert.equal(await previewBodyKey({...input,body}),key,template)
    if(template==='standard')continue
    assert.deepEqual(input.body.nailBeds,{toes})
    input.body.nailBeds.toes[0].bed[1]++
    assert.notEqual(await previewBodyKey(input),key)
  }
})

test('fitted Footsie worker receives DNA axes, explicit zero locks and dynamics without keying on skin colour',async t=>{
  globalThis.document={baseURI:'http://localhost/'}
  t.after(()=>{delete globalThis.document})
  const ctx=actor()
  const input=()=>structuredClone(previewInput(ctx,'Footsie'))
  const first=input()
  assert.deepEqual(first.state.digits,ctx.s.digits)
  assert.equal(first.state.digits,first.model.digits)
  for(const id of ['offsets','jointIds','weights','jointBase','jointRotation'])assert.ok(first.body[id] instanceof Float32Array)
  const key=await previewBodyKey(first)
  ctx.s.look.footDetail={left:{warmth:90}}
  assert.equal(await previewBodyKey(input()),key)
  delete ctx.s.digits.left.indextoeDip
  assert.notEqual(await previewBodyKey(input()),key)
  const standard=previewInput(ctx,'standard')
  assert.equal(standard.state.digits.left.heelSoftness,86)
  assert.equal(standard.state.digits.right.toeGather,undefined)
  assert.equal(standard.body.weights,undefined)
  Object.assign(ctx.model.rest,{calfOffsets:[{medial:-.04,lateral:0,soleus:.02},null],
    calfPadding:[.3,0],calfCore:Float32Array.of(.1,.2,.3)})
  Object.assign(ctx.s.digits.left,{calfResponse:80,calfStiffness:70})
  const baked=structuredClone(previewInput(ctx,'standard'))
  for(const field of ['calfOffsets','calfPadding','calfCore'])
    assert.deepEqual(baked.model.rest[field],ctx.model.rest[field])
  assert.equal(baked.state.digits.left.calfStiffness,70)
  ctx.s.digits.left.calfStiffness=-45
  assert.notEqual(await previewBodyKey(baked),await previewBodyKey(previewInput(ctx,'standard')))
})

test('decoded pressure, pose and load follow the contact patch through reverse seeks without retaining a previous footprint',t=>{
  const ctx=actor(),body=ctx.runtime.root
  const encode=encodePreview(),pressure=Float32Array.of(0,.25,1)
  const sample=id=>encode({...ctx.model,footsie:true,footPressure:pressure,digits:{left:{indextoeIp:id}},dynamics:{loads:[id,2-id]}},[])
  const first=sample(0)
  pressure.set([.4,0,0])
  const {samples,layouts}=joinSections([{samples:[first,sample(1)]}],0)
  const decode=previewDecoder(body,structuredClone(samples),layouts,1,{count:2})
  const client={postMessage(){},release(){}}
  const player=openPreview(body,ctx.model,[],client,{count:2,length:1,fps:1,streamed:true,layouts},decode({index:0}))
  t.after(()=>player.dispose())
  const zero=player.pose(0,true,0)
  assert.deepEqual(zero.footPressure,Float32Array.of(0,.25,1))
  assert.equal(zero.footPressure,zero.dynamics.pressure)
  assert.equal(zero.digits.left.indextoeIp,0)
  client.onmessage({data:decode({index:1})})
  const one=player.pose(1,true,0)
  assert.deepEqual(one.footPressure,pressure)
  assert.deepEqual(one.footLoads,[1,1])
  assert.equal(one.digits.left.indextoeIp,1)
  client.onmessage({data:decode({index:0})})
  assert.deepEqual(player.pose(0,true,0).footPressure,Float32Array.of(0,.25,1))
  assert.equal(ctx.model.footPressure,undefined)
})

test('kept standing pose restores editable pressure and recovery only with its preserved root',async()=>{
  const {normalizeProject}=await import('../../src/app/storage.js')
  const {project}=await import('../../src/app/models.js')
  const {neutralState}=await import('../../src/rig/schema.js')
  const s=project('asian')
  s.startClip='Footsie'
  s.keepRootHeight=true
  s.poseOffsets={root:[0,.01,0,0,0,0]}
  s.digits.left.padCompression=92
  s.footContact={compression:{left:.003,right:.001},previousLoad:{left:.87,right:.13}}
  const loaded=normalizeProject(structuredClone(s))
  assert.equal(loaded.startClip,'Footsie')
  assert.equal(loaded.digits.left.padCompression,92)
  assert.deepEqual(loaded.footContact,s.footContact)
  assert.equal(neutralState(loaded).footContact,undefined)
  assert.equal(normalizeProject({...s,keepRootHeight:false}).footContact,undefined)
  s.footContact.compression.right=.1
  assert.throws(()=>normalizeProject(s),/foot contact/)
})

for(const length of [5,17])test(length+' s playback skips the duplicate endpoint but paused seeks can select it',t=>{
  const period=length*24
  const ctx=actor(),body=ctx.runtime.root
  const sample=index=>({index,id:0,positions:[ctx.model.positions,...Array.from({length:5},vector)],normal:ctx.model.positions,
    raw:vector(),joints:vector(),rotations:ctx.model.rotations,loads:[1,1],strain:[],buffer:new ArrayBuffer(0)})
  const requests=[]
  const client={postMessage({index}){requests.push(index)},release(){}}
  const player=openPreview(body,ctx.model,[],client,{count:period+1,length,fps:24,streamed:true,footsie:true,layouts:[{meshes:[]}]},sample(period-1))
  t.after(()=>player.dispose())
  player.pose((period-1)/24,false,1)
  assert.equal(requests.at(-1),0)
  client.onmessage({data:sample(0)})
  player.pose(length,false,-1)
  assert.equal(requests.at(-1),period-1)
  player.pose(length,true,0)
  assert.equal(requests.at(-1),period)
  client.onmessage({data:sample(period)})
  assert.ok(player.pose(length,true,0))
  assert.equal(player.index,period)
})

test('changing polish reuses the Footsie solve while retaining the latest plate appearance',async()=>{
  const {footMotionInputs,displayFootFrame}=await import('../../src/motion/foot-material.js')
  const digits={toePlateTint:67,left:{toePlateRed:140,indextoeNailPolish:5,indextoeIp:0},right:{toeSpring:89}}
  const sample=footMotionInputs(digits)
  assert.deepEqual(sample,{left:{indextoeIp:0},right:{toeSpring:89}})
  digits.left.toePlateRed=160
  delete digits.toePlateTint
  assert.deepEqual(footMotionInputs(digits),sample)
  sample.right.bigtoeIp=13
  const shown=displayFootFrame({footsie:true,digits:sample},digits)
  assert.equal(shown.digits.left.toePlateRed,160)
  assert.equal(shown.digits.right.bigtoeIp,13)
  assert.equal(shown.digits.toePlateTint,undefined)
  assert.equal(digits.right.bigtoeIp,undefined)
})
