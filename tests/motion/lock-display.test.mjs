import test from 'node:test'
import assert from 'node:assert/strict'
import {openPreview,previewIndex,dynamicPose} from '../../src/motion/preview-cache.js'
import {previewDecoder} from '../../src/motion/preview-decode.js'

const vector=x=>Float32Array.of(x,0,0)
const triangle=x=>Float32Array.of(x,0,0,x,1,0,x,0,1)
const body={anchor:triangle(0),triangles:Uint32Array.of(0,1,2)}
const layouts=[{meshes:[{id:1,index:body.triangles,count:3,regions:[],groups:[],
  attributes:{strain:{array:vector(0),itemSize:1}}}]}]
const info=Object.freeze({hairKey:'locks',fps:30,count:30,length:1,layouts})
function key(i){
  const x=i*6
  return {id:0,positions:[triangle(x),...Array.from({length:5},()=>vector(x)),triangle(x)],
    strain:[vector(x)],motion:Float32Array.of(x,0,0,0),support:Uint8Array.of(i),
    raw:vector(x),joints:vector(x),rotations:Float32Array.of(0,0,Math.sin(i*.1),Math.cos(i*.1)),
    loads:[x,0],pupil:x}
}
function play(t,{start=0,clock=info,sample=key}={}){
  const model={positions:body.anchor,joints:vector(0),values:vector(0),rotations:key(0).rotations,
    head:{anchor:vector(0),teeth:vector(0),eyeLeft:vector(0),eyeRight:vector(0),lashes:vector(0),raw:vector(0)}}
  const decode=previewDecoder(body,Array.from({length:10},(_,i)=>sample(i)),layouts,3)
  let pending
  const client={postMessage(request,transfer){
    assert.equal(pending,undefined)
    pending=structuredClone(request,{transfer})
  },release(){}}
  const first=decode({index:previewIndex(clock,start)})
  const player=openPreview(body,model,[{id:1}],client,clock,first)
  t.after(()=>player.dispose())
  return {player,reply(index){
    assert.equal(pending.index,index)
    const data=decode(pending)
    assert.equal(data.buffer,pending.buffer)
    pending=undefined
    client.onmessage({data})
  }}
}

test('fan interpolates in the transfer buffer through half frames, wrapping and page boundaries',t=>{
  const sample=i=>({...key(i),fan:Uint8Array.of(i%2?255:0)})
  const decode=previewDecoder(body,[sample(0),sample(1)],layouts,3)
  const frame=decode({index:.5})
  assert.equal(frame.fan.buffer,frame.buffer)
  assert.equal(frame.fan.byteOffset,frame.supportB.byteOffset+frame.supportB.byteLength)
  assert.equal(frame.fan[0],43)
  const loop=decode({index:4,buffer:frame.buffer})
  assert.equal(loop.buffer,frame.buffer)
  assert.equal(loop.fan[0],170)
  const boundary={...sample(2),fan:Uint8Array.of(60)}
  assert.equal(decode({index:2,boundary}).fan[0],40)
  for(const fan of [undefined,null,new Uint8Array(2),new Int8Array(1)])
    assert.throws(()=>decode({index:2,boundary:{...boundary,fan}}),/fan/)
  const {player,reply}=play(t,{sample})
  const shown=player.pose(0).preview.fan
  assert.equal(shown[0],0)
  reply(.5)
  assert.equal(player.pose(1/60).preview.fan,shown)
  assert.equal(shown[0],43)
})

test('standard locks display 60 full poses from ten keys without changing the 30 Hz source',t=>{
  const {player,reply}=play(t)
  assert.equal(player.fps,60)
  assert.equal(player.length,1)
  for(let i=0;i<=60;i++){
    if(i)reply(i%60/2)
    const frame=player.pose(i/60)
    const x=i>54?(60-i)*9:i
    const mesh=frame.preview.group.children[0].geometry.attributes
    assert.equal(player.index,i%60)
    for(const value of [frame.positions[0],frame.joints[0],frame.head.anchor[0],frame.head.raw[0],
      frame.dynamics.loads[0],frame.preview.pupil,mesh.position.array[0],mesh.strain.array[0],
      frame.preview.motion[0]])assert.ok(Math.abs(value-x)<.00001)
    assert.ok(Math.abs(frame.rotations[2]-Math.sin(x/60))<.00001)
    assert.equal(frame.preview.supportA[0],Math.floor(i/6)%10)
    assert.equal(frame.preview.supportB[0],(Math.floor(i/6)+1)%10)
    assert.equal(frame.preview.supportMix,(i%6)/6)
    assert.equal(player.pose(i/60),null)
  }
  assert.equal(info.fps,30)
  assert.equal(info.count,30)
})

test('exact seeks and reverse discard stale prefetches and wrap half frames',t=>{
  const {player,reply}=play(t,{start:1/60})
  assert.equal(player.pose(1/60).positions[0],1)
  reply(1)
  assert.equal(player.pose(0,true,0),null)
  assert.equal(player.index,1)
  reply(0)
  assert.equal(player.pose(0,true,0).positions[0],0)
  reply(.5)
  assert.equal(previewIndex(info,-1/60),29.5)
  assert.equal(player.pose(-1/60,false,-1),null)
  reply(29.5)
  assert.equal(player.pose(59/60,false,-1).positions[0],9)
  reply(29)
  assert.equal(player.pose(58/60,false,-1).positions[0],18)
})

test('a stalled display drops obsolete work and a slow decoder keeps advancing',t=>{
  const {player,reply}=play(t)
  player.pose(0)
  for(let i=1;i<12;i++)assert.equal(player.pose(i/60),null)
  reply(.5)
  assert.equal(player.pose(12/60),null)
  assert.equal(player.index,0)
  reply(6)
  assert.equal(player.pose(17/60).positions[0],12)
  assert.equal(player.index,12)
  reply(9)
  assert.equal(player.pose(18/60).positions[0],18)
})

test('integer contact, hairless, seated and streamed players retain their clocks',t=>{
  for(const variant of [{hairKey:'strands'},{hairKey:null},{seated:true},{streamed:true},{fps:24}]){
    const clock={...info,...variant}
    const {player,reply}=play(t,{clock})
    assert.equal(player.fps,clock.fps)
    assert.equal(previewIndex(clock,.5/clock.fps),1)
    player.pose(0)
    reply(1)
    assert.equal(player.pose(1/clock.fps).positions[0],2)
  }
})

test('an integer-frame scrub waits for the requested frame instead of displaying a prefetch',t=>{
  const {player,reply}=play(t,{clock:{...info,hairKey:null}})
  player.pose(0)
  const scrub=()=>dynamicPose(player,.5,0,false)
  assert.equal(scrub(),null)
  assert.equal(player.buffering,true)
  reply(1)
  assert.equal(scrub(),null)
  assert.equal(player.index,0)
  reply(15)
  assert.equal(scrub().positions[0],30)
  assert.equal(player.index,15)
  assert.equal(player.buffering,false)
})

test('integer-frame previews prefetch backwards when playing in reverse',t=>{
  const clock={...info,hairKey:'strands'}
  assert.equal(previewIndex(clock,-1/30),29)
  const {player,reply}=play(t,{clock})
  player.pose(0,false,-1)
  reply(29)
  assert.equal(player.pose(29/30,false,-1).positions[0],18)
  reply(28)
})

test('a first paused seek does not substitute the initial frame',t=>{
  const {player,reply}=play(t,{clock:{...info,hairKey:null}})
  assert.equal(player.pose(.5,true,0),null)
  assert.equal(player.buffering,true)
  reply(15)
  assert.equal(player.pose(.5,true,0).positions[0],30)
})

test('negative exact seeks use the same index as the initial stream request',t=>{
  const {player}=play(t,{clock:{...info,streamed:true},start:-1/30})
  assert.equal(player.pose(-1/30,true,0).positions[0],18)
  assert.equal(player.index,29)
})

test('a playing redraw restores the actor while a lagging decoder catches up',t=>{
  const {player,reply}=play(t)
  const first=player.pose(0)
  assert.equal(dynamicPose(player,1/60,1,true),first)
  reply(.5)
  assert.equal(dynamicPose(player,2/60,1,false).positions[0],1)
  for(let i=3;i<45;i+=2){
    reply(i/2)
    const frame=dynamicPose(player,(i+1)/60,1,false)
    assert.equal(frame.preview.motion[0],i)
  }
})

test('a paused scrub retries until the requested lock pose is ready',t=>{
  const {player,reply}=play(t)
  player.pose(0)
  const scrub=()=>dynamicPose(player,.5,0,false)
  assert.equal(scrub(),null)
  assert.equal(player.buffering,true)
  reply(.5)
  assert.equal(scrub(),null)
  assert.equal(player.buffering,true)
  reply(15)
  assert.equal(scrub().preview.motion[0],30)
  assert.equal(player.buffering,false)
})

test('dense motion keeps the displayed sample attached and recovers hidden normals on demand',t=>{
  const count=48000,positions=new Float32Array(count*3)
  positions.set(triangle(1))
  const keys=[key(0),key(1),key(2)]
  for(const frame of keys)frame.positions[6]=positions.slice()
  const dense=[{meshes:[{...layouts[0].meshes[0],count,attributes:{}}]}]
  for(const frame of keys)frame.strain=[null]
  const decode=previewDecoder(body,keys,dense,1)
  const first=decode({index:0})
  const model={positions:body.anchor,joints:vector(0),values:vector(0),rotations:key(0).rotations,
    head:{anchor:vector(0),teeth:vector(0),eyeLeft:vector(0),eyeRight:vector(0),lashes:vector(0),raw:vector(0)}}
  let request
  const client={postMessage(message,transfer){request=structuredClone(message,{transfer})},release(){}}
  const player=openPreview(body,model,[{id:1}],client,{fps:1,count:3,layouts:dense},first)
  t.after(()=>player.dispose())
  const mesh=player.pose(0).preview.group.children[0]
  const {position,normal}=mesh.geometry.attributes
  assert.equal(position.array.buffer,first.buffer)
  assert.ok(mesh.frustumCulled)
  assert.equal(position.array[0],1)
  mesh.userData.outOfView=true
  client.onmessage({data:decode(request)})
  player.pose(1)
  assert.equal(first.buffer.byteLength,0)
  assert.deepEqual(request.hidden,[1])
  const deferred=decode(request)
  assert.deepEqual(deferred.deferred,[0])
  deferred.shading[0].fill(-7)
  client.onmessage({data:deferred})
  player.pose(2)
  assert.equal(deferred.shading[0][0],-7)
  assert.equal(position.array[0],1)
  assert.equal(normal.array[0],1)
  assert.equal(deferred.shading[0][0],1)
  assert.equal(mesh.geometry.attributes.normal,normal)
})

test('garment review decodes exact source frames with and without hair subdivisions',t=>{
  for(const hairKey of ['locks','strands',undefined]){
    const {player,reply}=play(t,{clock:{...info,hairKey}})
    assert.equal(player.reviewFrame(0).positions[0],0)
    assert.equal(player.reviewFrame(.4),null)
    reply(12)
    assert.equal(player.reviewFrame(.4).positions[0],24)
    assert.equal(player.reviewFrame(.8),null)
    reply(24)
    assert.equal(player.reviewFrame(.8).positions[0],48)
  }
})
