import test from 'node:test'
import assert from 'node:assert/strict'
import {loadClip} from '../../src/motion/clip.js'
import {captureTake,takeTrack,bakeFaceKeys} from '../../src/motion/take.js'
import {previewDecoder} from '../../src/motion/preview-decode.js'
import {HEAD} from '../../src/head/archive.js'

function character(n,rawControls){
  const jointNames=Array.from({length:n},(_,i)=>'joint'+i)
  jointNames[n-1]='pelvis'
  return {jointNames,head:{rawControls}}
}

function record(root,clip){
  return structuredClone(captureTake({runtime:{root},model:{},dynamics:{enabled:false}},clip))
}

for(const n of [60,342,400])test('a take keeps all '+n+' joints and every named facial sample',async()=>{
  const names=['jawOpen','browRaiseInL','eyeBlinkR']
  if(n===342)while(names.length<263)names.push('channel'+names.length)
  const rig=character(n,n===400?names.reverse():names)
  const clip={...await loadClip('Idle'),length:.16}
  const source=clip.sampler({rig})
  const take=record(rig,clip)
  const sample=(await takeTrack(take)).sampler({rig})
  assert.equal(take.width,7*n)
  assert.equal(take.raw.length,take.count*names.length)
  for(let i=take.count-1;i>=0;i--){
    const t=Math.min(i/take.fps,clip.length)
    const pose=sample(t)
    assert.deepEqual(pose.raw,source(t).raw)
    assert.ok(pose.raw[names.indexOf('jawOpen')]>0)
    if(i%take.stride===0||i===take.count-1){
      assert.deepEqual(pose.rotations,source(t).rotations)
      assert.deepEqual(pose.translations,source(t).translations)
    }
  }
})

test('a different skeleton or channel order cannot silently reuse a take',async()=>{
  const rig=character(60,['jawOpen','eyeBlinkR'])
  const take=record(rig,{...await loadClip('Idle'),length:.1})
  const track=await takeTrack(take)
  const other=character(60,['jawOpen','eyeBlinkR'])
  other.jointNames.reverse()
  for(const target of [other,character(400,rig.head.rawControls),character(60,['eyeBlinkR','jawOpen'])]){
    assert.throws(()=>track.sampler({rig:target}),{status:'incompatible'})
  }
})

test('a clip with too few or too many joints fails before copying its keys',async()=>{
  const idle=await loadClip('Idle')
  for(const [from,to] of [[60,400],[400,60]]){
    const sampler=()=>idle.sampler({rig:character(from,[])})
    assert.throws(()=>record(character(to,[]),{...idle,length:.1,sampler}),{status:'incompatible'})
  }
})

test('unnamed keys cannot be applied to a character',async()=>{
  const ctx={runtime:{root:{}},model:{joints:new Float32Array(180)},dynamics:{enabled:false}}
  const idle=await loadClip('Idle')
  const sampler=()=>idle.sampler({rig:character(60,[])})
  const track=await takeTrack(captureTake(ctx,{...idle,length:.1,sampler}))
  assert.throws(()=>track.sampler({rig:character(400,[])}),{status:'incompatible'})
})

test('external keys bind only to the recorded joint order',async()=>{
  const rig=character(60,[])
  const clip={length:.1,fps:30,body:true,external:true,sampler:()=>()=>({}),bind:()=> (t,d)=>{d[d.length-1]=t}}
  const track=await takeTrack(record(rig,clip))
  const out=new Float32Array(60*9)
  track.bind(rig)(.1,out)
  assert.equal(out.at(-1),Math.fround(.1))
  rig.jointNames.reverse()
  assert.throws(()=>track.bind(rig),{status:'incompatible'})
})

test('missing facial samples cannot spill into another frame',()=>{
  const rig=character(1,['jawOpen','eyeBlinkR'])
  const clip={length:.1,fps:30,face:true,sampler:()=>()=>({raw:Float32Array.of(1)})}
  assert.throws(()=>record(rig,clip),{status:'incompatible'})
})

test('intermediate face keys use the same channels when baking and decoding a later section',()=>{
  const body=character(1,['eyeBlinkR','jawOpen'])
  body.anchor=new Float32Array(3*HEAD)
  body.triangles=new Uint32Array()
  const take=record(body,{length:.2,fps:30,face:true,sampler:()=>t=>({raw:Float32Array.of(t,1-t,0)})})
  const xyz=()=>new Float32Array(3)
  const key=()=>({id:0,positions:[body.anchor,...Array.from({length:5},xyz)],strain:[],loads:[0,0],
    raw:new Float32Array(3),joints:xyz(),rotations:Float32Array.of(0,0,0,1)})
  const a=key(),b=key(),first=take.stride
  const bake=bakeFaceKeys(take,pose=>{pose.positions[0][0]=pose.raw[1]/10})
  bake(a,b,first)
  const decode=previewDecoder(body,[a,b],[{meshes:[]}],take.stride,take,first)
  const frame=decode({index:1})
  const t=(first+1)/take.fps
  assert.deepEqual(frame.raw,Float32Array.of(t,1-t,0))
  assert.ok(Math.abs(frame.positions[0][0]-(1-t)/10)<.00001)
})
