import test from 'node:test'
import assert from 'node:assert/strict'
import {readArray} from '../../src/character/arrays.js'
import {applySkin4} from '../../src/math/mesh.js'
import {fitBodySupport,installBodySupport} from '../../scripts/character-runtime/body-support.mjs'
import {repack} from '../../scripts/character-runtime/procedural-mouth.mjs'

function fixture(hip=false){
  const stem=hip?'thigh':'upperarm'
  const jointNames=['root',stem+'_l',hip?'calf_l':'lowerarm_l',stem+'_in_l',stem+'_out_l',
    hip?'thigh_end_l':'clavicle_l',stem+'_aux_l',stem+'_aux_r',stem+'_diag_l']
  const body={
    vertexCount:4,jointNames,parents:Int16Array.from(jointNames,(_,i)=>i?0:-1),
    jointRotation:Float64Array.from({length:jointNames.length*4},(_,i)=>i%4===3?1:0),
    originJoints:new Float32Array(jointNames.length*3),
    originMesh:Float32Array.of(0,.1,0, 0,.2,0, 0,.2,.1, 0,.1,.1),
    quads:Uint32Array.of(0,1,2,3),offsets:Uint32Array.of(0,5,6,7,8),
    jointIds:Uint16Array.of(1,3,4,5,0,6,8,7),
    weights:Float32Array.of(.375,.25,.1875,.125,.0625,1,1,1),
    baseIndex:Uint32Array.of(0,1,2,3)
  }
  body.originJoints[6]=1
  const parameters={offsets:['u4'],jointIds:['u2'],weights:['f4'],parents:['i2'],jointRotation:['f8']}
  const shape={bodyFrames:{version:1},skinBalance:1,surfaceFit:1,jointNames,headCount:0,vertexCount:4,layerBytes:8,parameters}
  const bytes=repack(shape,Buffer.alloc(0),Buffer.alloc(8,42),body)
  return {body,assets:new Map([['body.student',bytes],['model.json',Buffer.from(JSON.stringify({body:shape}))]])}
}

test('one-ring support transfers an exact float step and preserves render skin and rigid neighbors',()=>{
  for(const hip of [false,true]){
    const {body}=fixture(hip)
    const {result,summary}=fitBodySupport(body,0)
    assert.equal(summary.added,1)
    assert.equal(summary[hip?'hip':'shoulder'],1)
    assert.ok(summary.peak>0&&summary.peak<=1e-8)
    assert.deepEqual(result.offsets,Uint32Array.of(0,6,7,8,9))
    assert.deepEqual(result.jointIds,Uint16Array.of(1,3,4,5,0,6,6,8,7))
    assert.deepEqual(result.weights.subarray(0,4),body.weights.subarray(0,4))
    assert.deepEqual(result.weights.subarray(6),body.weights.subarray(5))
    assert.equal(result.weights[5],summary.peak)
    assert.equal(result.weights[4]+result.weights[5],body.weights[4])
    assert.equal(result.weights.subarray(0,6).reduce((a,b)=>a+b),1)
    assert.deepEqual(applySkin4(body),applySkin4({...body,...result}))
  }
})

test('head, distal limb, tied ranks, opposite side and diagonal-only support are excluded',()=>{
  for(const mutate of [
    ()=>1,b=>{b.originMesh[0]=.7},b=>{b.weights[3]=b.weights[4]=.09375},
    b=>{b.jointIds[5]=7},b=>{b.jointIds[5]=3},b=>{b.originMesh[3]=0;b.originMesh[4]=b.originMesh[1]}
  ]){
    const {body}=fixture()
    const {result,summary}=fitBodySupport(body,mutate(body)??0)
    assert.equal(summary.added,0)
    for(const key of Object.keys(result))assert.deepEqual(result[key],body[key])
  }
})

test('repacking preserves predictor bytes, fitted frames and parent references',()=>{
  const model=fixture(),{body,assets}=model
  const source=structuredClone(body)
  const {result,summary}=fitBodySupport(body,0)
  assert.deepEqual(installBodySupport(model),summary)
  assert.deepEqual(body,source)
  const {body:shape}=JSON.parse(assets.get('model.json')),packed=assets.get('body.student')
  assert.equal(shape.bodySupport,1)
  assert.deepEqual(packed.subarray(0,8),Buffer.alloc(8,42))
  for(const [key,span] of Object.entries(shape.parameters))assert.deepEqual(readArray(packed,span),result[key]??body[key])
  assert.throws(()=>installBodySupport(model),/fitted body/)
})

test('stale or invalid fallback input fails before replacing any assets',()=>{
  for(const mutate of [
    b=>b.parents[3]=1,b=>b.jointRotation[0]=.1,b=>b.weights[0]=0,
    b=>b.offsets[2]=0,b=>b.jointIds[0]=19,b=>b.quads[0]=10,b=>b.originJoints[0]=NaN
  ]){
    const model=fixture(),before=new Map(model.assets)
    mutate(model.body)
    assert.throws(()=>installBodySupport(model),/fallback|dimensions/)
    for(const [name,bytes] of before)assert.strictEqual(model.assets.get(name),bytes)
  }
  for(const mutate of [
    b=>b.weights[0]=.4,b=>b.weights[0]=NaN,b=>b.jointIds[0]=3,
    b=>b.offsets[1]=0,b=>b.jointIds[1]=10,b=>b.weights.reverse()
  ]){
    const {body}=fixture()
    mutate(body)
    assert.throws(()=>fitBodySupport(body,0),/fallback/)
  }
})

test('a four-slot row, full twelve-slot row or unrepresentable tail never expands',()=>{
  for(const count of [4,5,11,12]){
    const {body}=fixture()
    const extra=Math.max(0,count-5)
    for(let i=0;i<extra;i++)body.jointNames.push('custom_'+i)
    const joints=new Float32Array(3*body.jointNames.length)
    joints.set(body.originJoints)
    body.originJoints=joints
    body.offsets=Uint32Array.of(0,count,count+1,count+2,count+3)
    const row=[1,3,4,5,0,...Array.from({length:extra},(_,i)=>9+i)]
    body.jointIds=Uint16Array.of(...row.slice(0,count),6,8,7)
    const w=Array(count).fill(1/16)
    w[0]+=(16-count)/16
    if(count===5)w[4]=2**-149
    else w[count-1]=1/32
    w[0]+=1/16-w[count-1]
    body.weights=Float32Array.of(...w,1,1,1)
    const {summary,result}=fitBodySupport(body,0)
    assert.equal(summary.added,count===11?1:0)
    assert.equal(result.offsets[1],count+summary.added)
    assert.ok(result.offsets[1]<=12)
  }
})
