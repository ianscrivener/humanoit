import test from 'node:test'
import assert from 'node:assert/strict'
import {Quaternion,Vector3,VectorKeyframeTrack} from 'three'
import {refineFacialTracks} from '../../src/rig/face-tracks.js'

function fixture(independent=false){
  const rig={count:1,map:Int32Array.of(0,1,2,3),unique:[1,2,3],
    motionField:{parents:Uint16Array.of(0,0,1,independent?2:1),
      fieldOffsets:Uint32Array.of(0,0,0,0,independent?0:1),
      fieldIds:independent?new Uint16Array():Uint16Array.of(2),
      fieldGains:independent?new Float32Array():Float32Array.of(1)}}
  const rows=[]
  for(let i=0;i<4;i++){
    const pivot=i===2,tip=i===3
    const end=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),(pivot?1:tip&&independent?-1:0)*Math.PI/2)
    rows.push({d:3,data:Float32Array.of(tip?.02:0,0,0, 0,tip?(independent?-.02:.02):0,0)},
      {d:4,data:Float32Array.of(0,0,0,1,...end.toArray())},
      {d:3,data:Float32Array.of(1,1,1, 1,1,1)})
  }
  return {rig,rows,times:Float32Array.of(0,1)}
}

test('the motion field keeps the arc between keys without changing authored values',()=>{
  const {rig,rows,times}=fixture()
  const before=structuredClone(rows),extra=refineFacialTracks(rig,rows,times)
  const track=extra.get(rows[9])
  assert.ok(track.times.length>2)
  assert.deepEqual(track.values.slice(0,3),rows[9].data.slice(0,3))
  assert.deepEqual(track.values.slice(-3),rows[9].data.slice(-3))
  assert.deepEqual(rows,before)
  const read=new VectorKeyframeTrack('tip.position',track.times,track.values).createInterpolant()
  const expected=.02/Math.SQRT2
  const [x,y]=read.evaluate(.5)
  assert.ok(Math.abs(x-expected)<1e-8&&Math.abs(y-expected)<1e-8)
  assert.ok(track.times.every((v,i)=>!i||v>track.times[i-1]))
  assert.equal(extra.has(rows[11]),false)
  assert.equal(extra.has(rows[0]),false)
})

test('an independently driven tip stays stationary as its physical parent rotates',()=>{
  const {rig,rows,times}=fixture(true)
  const tip=refineFacialTracks(rig,rows,times).get(rows[9])
  const read=new VectorKeyframeTrack('relative.position',tip.times,tip.values).createInterpolant()
  for(const t of [.125,.25,.5,.77,.85]){
    const turn=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),Math.PI*t/2)
    const world=new Vector3().fromArray(read.evaluate(t)).applyQuaternion(turn)
    assert.ok(world.distanceTo(new Vector3(.02,0,0))<.00001)
  }
})

test('legacy rigs and adjacent representable timestamps retain their original keys',()=>{
  const {rig,rows,times}=fixture()
  assert.equal(refineFacialTracks({...rig,motionField:undefined},rows,times),undefined)
  const adjacent=Float32Array.of(1,1+2**-23)
  assert.equal(refineFacialTracks(rig,rows,adjacent).size,0)
})
