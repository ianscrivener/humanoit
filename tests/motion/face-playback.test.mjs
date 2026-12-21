import test from 'node:test'
import assert from 'node:assert/strict'
import {Matrix4} from 'three'
import {HEAD} from '../../src/head/archive.js'
import {normals} from '../../src/math/mesh.js'
import {animateIdentity} from '../../src/motion/frame.js'

// A moving triangle, its welded neighbour and a disconnected body triangle.
// The topology is shared across actors with different body normals.
const h=HEAD
const triangles=Uint32Array.of(0,1,h,1,h+1,h,h,h+1,h+2,h+3,h+4,h+5)
function actor(height){
  const positions=new Float32Array(3*(h+6))
  positions.set([0,1,0,1,1,0])
  positions.set([0,0,0,1,0,0,0,-1,.3, 0,0,0,1,0,0,0,1,height],3*h)
  const empty=new Float32Array()
  const head={raw:Float32Array.of(0),anchor:positions.slice(0,3*h),teeth:empty,eyeLeft:empty,eyeRight:empty,lashes:empty}
  const model={positions,head,rest:{headProjection:new Matrix4().elements}}
  const body={jointNames:[],triangles,head:{previewPose:()=> (raw,out=head.anchor.slice())=>{
    out[2]=raw[0]
    return out
  }}}
  const state={head:{},look:{faceFidelity:true}}
  const clip={body:true,face:true,sampler:()=>time=>time<0?{}:{raw:Float32Array.of(time)}}
  const player=animateIdentity(body,model,state,clip,{bodyTrack:false})
  return {model,body,state,player}
}

test('face playback preserves exact normals at the seam and across actors and seeks',()=>{
  const actors=[actor(.75),actor(-.5)]
  for(const time of [0,.7,1,.1,-1,.3,0])for(const {player,model,body} of actors){
    const frame=player.pose(time,true)
    if(time<0){assert.equal(frame,model);continue}
    assert.equal(frame.facePlayback,true)
    assert.equal(frame.positions[2],Math.fround(time))
    assert.deepEqual(frame.normals,normals(frame.positions,body.triangles))
    assert.equal(model.positions[2],0)
    assert.equal(model.normals,undefined)
  }
})

test('a topology replacement refreshes static normals and legacy playback remains unmarked',()=>{
  const {player,body,state}=actor(.4)
  player.pose(0)
  player.pose(.8)
  body.triangles=triangles.slice(0,-3)
  for(const enabled of [true,true,false,true,true]){
    state.look.faceFidelity=enabled
    const frame=player.pose(.25)
    assert.equal(frame.facePlayback,enabled?true:undefined)
    assert.deepEqual(frame.normals,normals(frame.positions,body.triangles))
  }
})
