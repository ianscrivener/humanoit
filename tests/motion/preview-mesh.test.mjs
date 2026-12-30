import test from 'node:test'
import assert from 'node:assert/strict'
import {previewInput,setPreviewTake} from '../../src/motion/preview-input.js'
import {previewBodyKey} from '../../src/motion/preview-store.js'
import {topology} from '../../src/math/mesh.js'

function scene(t){
  globalThis.document={baseURI:'http://localhost/'}
  t.after(()=>{delete globalThis.document})
  const vertices=new Float32Array(12),joints=new Float32Array(3),rotations=Float32Array.of(0,0,0,1)
  const triangles=Uint32Array.of(0,1,3,1,2,3)
  const root={engine:'epic',jointNames:['root'],parents:[-1],jointBase:joints,jointRotation:rotations,
    anchor:vertices,triangles,topology:topology(4,triangles),regions:{},chartSource:{triangles:Uint32Array.of(0,1,2,0,2,3)},
    edgeRotations:Uint32Array.of(0,2,1,3),head:{previewState:()=>({}),motionTables:()=>({})}}
  const model={positions:vertices,restPositions:vertices,rotations,restRotations:rotations,
    joints,restJoints:joints,head:{},rest:{}}
  const ctx={runtime:{root},model,s:{look:{},head:{},digits:{}}}
  return ctx
}

test('a sole revision keys the same preview for playback and export',async t=>{
  const ctx=scene(t),root=ctx.runtime.root
  root.soles={left:{revision:'one'},right:{revision:'one'}}
  ctx.s.digits={padResponse:100}
  const input=previewInput(ctx,'standard')
  const check=previewInput(ctx,'standard',true)
  assert.deepEqual(check.state,input.state)
  const key=await previewBodyKey(input,[])
  root.soles.left.revision='two'
  assert.notEqual(await previewBodyKey(previewInput(ctx,'standard'),[]),key)
})

test('digit calibration reaches the motion worker, changes the cache key and excludes the import chart',async t=>{
  const ctx=scene(t),root=ctx.runtime.root,{triangles}=root
  const payload=()=>structuredClone(previewInput(ctx,'standard'))
  const input=payload()
  assert.deepEqual(input.body.triangles,triangles)
  assert.deepEqual(input.body.topology,root.topology)
  assert.deepEqual(input.body.edgeRotations,root.edgeRotations)
  assert(!('chartSource' in input.body))
  const key=await previewBodyKey(input,[])
  assert.equal(await previewBodyKey(payload(),[]),key)
  delete root.edgeRotations
  assert(!('edgeRotations' in payload().body))
  assert.notEqual(await previewBodyKey(payload(),[]),key)
})

test('a static Take carries existing leg loads and toe locks, not a moving track',t=>{
  const ctx=scene(t),{model}=ctx,vertices=model.positions
  ctx.s.digits.left={calfResponse:60,calfStiffness:25}
  ctx.s.digits.right={toeSpring:100}
  model.springPose={right:{ringtoeIp:12}}
  model.seated=true
  model.kneeFold=[Float32Array.of(3,0,.002,0)]
  model.footPressure=Float32Array.of(0,.8,0,0)
  model.plantarRest=[{indices:Uint32Array.of(3),samples:Float32Array.of(0,.003,0)}]
  const take=options=>{
    const input=previewInput(ctx,'Take')
    setPreviewTake(input,model,{physics:true,...options})
    return structuredClone(input).model
  }
  const still=take()
  for(const k of ['seated','kneeFold','footPressure','plantarRest','springPose']){
    assert.deepEqual(still[k],model[k])
    assert.equal(take({motion:vertices})[k],undefined)
  }
  assert.deepEqual(still.digits.left,ctx.s.digits.left)
  assert.equal(take({physics:false}).kneeFold,undefined)
  assert.equal(take({voice:true}).footPressure,undefined)
  assert.equal(take({bytes:vertices}).plantarRest,undefined)
  model.poseEuler=Float64Array.of(0,0,.3)
  assert.equal(take({}).poseEuler,undefined)
  ctx.s.digits.left.relax={enabled:true}
  assert.deepEqual(take({}).poseEuler,model.poseEuler)
  assert.equal(take({motion:vertices}).poseEuler,undefined)
  assert.equal(take({physics:false}).poseEuler,undefined)
})
