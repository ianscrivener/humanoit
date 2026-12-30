import {test} from 'node:test'
import assert from 'node:assert/strict'
import {balanceBind,installBodySkin} from '../../scripts/character-runtime/body-skin.mjs'
import {skinForShape} from '../../src/posing/skin.js'

function sample(){
  return {
    vertexCount:4,
    originMesh:Float32Array.of(0,0,0, 1,0,0, 2,0,0, 3,0,0),
    originJoints:Float32Array.of(0,0,0, 3,0,0, 3,0,1),
    offsets:Uint32Array.of(0,1,3,6,8),
    jointIds:Uint16Array.of(0, 0,1, 0,1,2, 1,2),
    weights:Float32Array.of(1, .75,.25, .5,.25,.25, .5,.5),
  }
}

test('fitted bind moves mixed shares toward the closer pivot without changing ties, sums or rest points',()=>{
  const body=sample(),before=structuredClone(body)
  const {fitted,summary}=balanceBind(body)
  assert.deepEqual(body,before)
  assert.equal(summary.rigid,1)
  assert.equal(summary.changed,2)
  assert.deepEqual(fitted,balanceBind(body).fitted)
  assert.equal(fitted[0],1)
  assert.ok(fitted[1]>.75&&fitted[3]<.5)
  assert.equal(fitted[4],fitted[5])
  assert.equal(fitted[6],.5)
  assert.equal(fitted[7],.5)
  for(let i=0;i<body.vertexCount;i++){
    const row=fitted.slice(body.offsets[i],body.offsets[i+1])
    assert.equal(row.reduce((s,w)=>s+w,0),1)
  }
  for(const [i,w] of fitted.entries())assert.ok(Math.abs(w-before.weights[i])<1e-6)
})

test('calibrate the animated skin once per shape and leave existing profiles unchanged',()=>{
  const b=sample(),coefficients=new Float32Array(b.weights.length*16)
  b.weights.forEach((w,i)=>coefficients[16*i]=w)
  b.poseSkin={offsets:b.offsets,jointIds:b.jointIds,coefficients}
  assert.deepEqual(skinForShape(b)().weights,b.weights)
  const fit=balanceBind(b)
  const skin=skinForShape({...b,skinBalance:true,weights:fit.fitted})
  const first=skin()
  assert.deepEqual(first.weights,fit.fitted)
  assert.strictEqual(skin(),first)
  assert.deepEqual(skin(null,false).weights,fit.fitted)
  const next=new Float32Array(15).fill(.5)
  assert.deepEqual(skin(next).weights,fit.fitted)
  assert.deepEqual(skin().weights,fit.fitted)
})

test('reject broken binding, stale input, or re-running the conversion on an upgraded file',()=>{
  const body=sample(),bytes=Buffer.from(body.weights.buffer)
  const spec={rigVariation:{version:1},body:{parameters:{weights:['f4',4,body.weights.length]},layerBytes:4}}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify(spec))],
    ['body.student',Buffer.concat([Buffer.alloc(4),bytes])]])
  const bad=sample()
  bad.jointIds[2]=42
  assert.throws(()=>balanceBind(bad),/influence/)
  bad.jointIds[2]=1
  bad.weights[2]=.125
  assert.throws(()=>balanceBind(bad),/Unnormalized/)
  assert.throws(()=>installBodySkin({body:bad,assets}),/Stale/)
  installBodySkin({body,assets})
  assert.deepEqual(assets.get('body.student').subarray(4),Buffer.from(balanceBind(body).fitted.buffer))
  assert.throws(()=>installBodySkin({body,assets}),/fitted body/)
})
