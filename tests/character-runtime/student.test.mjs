import {composeFaceBind} from '../../src/character/bind.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import {bindStudent,jacobianRow,predict,predictSurface} from '../../src/character/student.js'
import {readArray} from '../../src/character/arrays.js'
import {skinForShape} from '../../src/posing/skin.js'

const floats=values=>new Uint8Array(Float32Array.from(values).buffer)
test('the student predicts a held-out mix through shared hidden features',()=>{
  const layer={cols:3,rank:2,rows:3,encoder:[2,1,1,-1,1,0],decoder:[2,3,-1,1,-2,4]}
  const y=new Float64Array(3).fill(4)
  assert.deepEqual([...predict(layer,[1,2,-1],y)],[5,11,-7])
  assert.throws(()=>predict(layer,[1],y),/dimensions/)
})
test('one latent projection can serve both patch projection and solver derivatives',()=>{
  const header=[{group:'face0',cols:2,rows:3,rank:1,float:true,offset:0}]
  const bytes=floats([2,-1,3,-1,4])
  for(const id of ['face','fitting']){
    const model={patches:[{id:'p',modes:2}],pIds:[0]}
    bindStudent(id,model,bytes,header,readArray)
    const [patch]=model.patches
    assert.equal(model.pPca,undefined)
    assert.equal(typeof Object.getOwnPropertyDescriptor(patch,'pca').get,'function')
    assert.deepEqual([...jacobianRow(patch.student,1,new Float32Array(2))],[-2,1])
    patch.pca=model.pPca
    assert.deepEqual([...patch.pca],[6,-2,8,-3,1,-4])
    assert.equal(Object.getOwnPropertyDescriptor(patch,'pca').get,undefined)
    assert.equal({...patch}.pca,patch.pca)
    assert.deepEqual([...predict(model.patches[0].student,[1,2],new Float64Array(3))],[0,0,0])
    if(id==='face')assert.deepEqual([...model.pPcaScale],[1,1])
  }
})
test('an invalid or truncated student cannot fall back to other parameters',()=>{
  const spec=[{group:'pose',cols:16,rows:1,rank:1,float:true,offset:0}]
  const load=bytes=>bindStudent('pose',{count:1},bytes,spec,readArray)
  assert.throws(()=>load(floats([0])),/Truncated/)
  assert.throws(()=>load(floats(Array(17).fill(NaN))),/weights/)
  assert.throws(()=>load(floats(Array(18).fill(1))),/size/)
  spec[0].offset=4
  assert.throws(()=>load(floats(Array(18).fill(1))),/layer/)
})
test('learned motion preserves fixed vertices and follows sparse control order',()=>{
  const student=[{vertices:[1],cols:2,rank:1,rows:3,encoder:[1,2],decoder:[1,2,-2],
    x:new Float64Array(2),y:new Float64Array(3)}]
  const body={student,base:[1,2,3,4,5,6],basisIds:[2,0],basisOffsets:[0,0,2]}
  const out=new Float32Array(6)
  assert.deepEqual([...predictSurface(body,[3,0,2],out)],[1,2,3,12,21,-10])
  assert.deepEqual([...predictSurface(body,[0,0,0],out)],body.base)
})
test('learned skinning participates in influence sorting and normalization',()=>{
  const predictor={rows:2,cols:16,rank:2,encoder:new Float32Array(32),decoder:[.25,.75,1,-1]}
  predictor.encoder[0]=predictor.encoder[3]=1
  const poseSkin={predictor,offsets:[0,2],jointIds:[5,9]}
  const skin=skinForShape({poseSkin})
  const globals=new Float32Array(15)
  assert.deepEqual([...skin(globals).jointIds],[9,5])
  globals[0]=.5
  const changed=skin(globals)
  assert.deepEqual([...changed.jointIds],[5,9])
  assert.deepEqual([...changed.weights],[.75,.25])
})

test('absolute prediction includes the fitted intercept once and excludes it from derivatives',()=>{
  const spec=[
    {group:'surface0',cols:1,rows:3,rank:1,float:true,position:true,offset:0},
    {group:'joints',cols:1,rows:3,rank:1,float:true,position:true,offset:28},
    {group:'globals',cols:1,rows:1,rank:1,float:true,offset:56}]
  const bytes=floats([10,20,30,1,2,3,4, 5,6,7,1,1,0,0, 1,1])
  const model={vertexCount:1,basisOffsets:Uint32Array.of(0,1),basisIds:Uint16Array.of(0),
    rawNames:['x'],shapeCount:0,globalCount:1,jointNames:['root']}
  const load=m=>bindStudent('body',m,bytes,spec,readArray)
  assert.throws(()=>load({...model,base:new Float32Array(3)}),/Conflicting/)
  load(model)
  assert.deepEqual([...model.base],[10,20,30])
  assert.deepEqual([...model.basis],[2,3,4])
  assert.deepEqual([...model.jointBasis],[1,0,0])
  model.base.fill(NaN)
  model.jointBase.fill(NaN)
  const out=new Float64Array(3)
  assert.deepEqual([...predictSurface(model,[2],out)],[14,26,38])
  assert.deepEqual([...predictSurface(model,[0],out)],[10,20,30])
  assert.deepEqual([...predict(model.jointPredictor,[2],out)],[7,6,7])
})

test('local bind channels rotate a child origin and reject cycles',()=>{
  const data={parents:[0,0],bindLocal:Float32Array.of(1,2,3,0,0,90,1,1,1, 2,0,0,0,0,0,1,1,1)}
  composeFaceBind(data)
  assert.deepEqual([...data.bindOrigin],[1,2,3,1,4,3])
  assert.ok(Math.abs(data.bindRot[9])<1e-6)
  assert.equal(data.bindRot[12],1)
  data.parents[1]=1
  assert.throws(()=>composeFaceBind(data),/Unordered/)
})
