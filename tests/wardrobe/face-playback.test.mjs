import test from 'node:test'
import assert from 'node:assert/strict'
import {createTailored} from '../../src/wardrobe/tailor.js'
import {contactLimit} from '../../src/wardrobe/ease.js'

test('face playback reuses only unchanged contact pairs and carries current neck pressure across the seam',()=>{
  // Alternating anchor heights put the two sides of the seam in opposite
  // partitions. Pose and normal buffers are deliberately mutated in place.
  const anchor=new Float32Array([
    0,1.41,0, .005,1.32,0, .01,1.42,0, .017,1.36,0, .03,1.38,0
  ])
  const topology={offsets:[0,0,2,2,2,2],neighbors:[4,0]}
  const body={anchor,vertexCount:5,topology}
  const positions=new Float32Array([
    0,1.36,0, .005,1.36,0, .01,1.36,0, .017,1.36,0, .03,1.36,0
  ])
  const normals=new Float32Array([1,0,0,-1,0,0,-1,0,0,1,0,0,-1,0,0])
  const cached=contactLimit(body),full=contactLimit(body)
  function limits(solve,facePlayback){
    const limit=solve({positions,normals,facePlayback})
    return [0,1,2,3,4].map(i=>limit({a:i,b:i,t:0},0,0,0,0,0,0,1))
  }
  function check(){
    const result=limits(cached,true)
    assert.deepEqual(result,limits(full,false))
    return result
  }
  const start=check()
  assert.ok(start[0]<.002&&start[3]<.005)
  assert.deepEqual(check(),start)
  positions[0]=-.1
  const apart=check()
  assert.ok(apart[0]>.05&&apart[1]>.05)
  positions[9]=.026
  const closer=check()
  assert.ok(closer[3]<apart[3])
  normals[9]=-1
  assert.ok(check()[3]>.05)
  positions[0]=0
  limits(cached,false)
  check()
  normals[9]=1
  positions[9]=.017
  assert.deepEqual(check(),start)
})


test('an unchanged face-only fit still repaints, and reused model buffers invalidate the fit',()=>{
  const anchor=new Float32Array([.075,1.21,0,.115,1.21,0,.075,1.25,0,.115,1.25,0])
  const body={anchor,jointNames:[],triangles:[0,1,2,2,1,3],
    offsets:[0,1,2,3,4],jointIds:[0,0,0,0],weights:[1,1,1,1]}
  const piece=createTailored(body,true)
  const positions=anchor.slice(),normals=new Float32Array([0,0,1,0,0,1,0,0,1,0,0,1])
  const frame={positions,normals,values:[0,0,0,0,0,0,0,100],stature:174,facePlayback:true}
  const look={top:'#123456'}
  let gap=.01
  const draw=()=>piece.update(frame,look,()=>gap)
  const {position,normal,color}=draw().geometry.attributes
  const version=position.version,base=color.array.slice()
  look.top='#abcdef'
  draw()
  assert.equal(position.version,version)
  assert.notDeepEqual(color.array,base)
  for(const change of [
    ()=>{gap=.002},
    ()=>{positions[2]+=.015},
    ()=>{normals[3]=.5},
    ()=>{frame.facePlayback=false}
  ]){
    const old=position.version
    change()
    draw()
    assert.ok(position.version>old)
    const reference=createTailored(body,true)
    const attrs=reference.update({...frame,facePlayback:false},look,()=>gap).geometry.attributes
    assert.deepEqual(position.array,attrs.position.array)
    assert.deepEqual(normal.array,attrs.normal.array)
    reference.dispose()
  }
  piece.dispose()
})
