import test from 'node:test'
import assert from 'node:assert/strict'
import {completeWeights,installSkinCompletion} from '../../scripts/character-runtime/skin-complete.mjs'
import {readArray} from '../../src/character/arrays.js'

function fixture(rows=[[1],[1],[.75,.25],[.625,.375]]){
  const body={originMesh:Float32Array.of(0,0,0,1,0,0,1,1,0,0,1,0),quads:Uint32Array.of(0,1,2,3)}
  // A separate attachment follows the facial rows.
  const weights=[...rows,[.25,.75]],offsets=[0]
  for(const row of weights)offsets.push(offsets.at(-1)+row.length)
  const head={skinOffsets:Uint32Array.from(offsets),skinWeights:Float32Array.from(weights.flat()),
    skinIds:Uint16Array.from(weights.flatMap(row=>row.map((_,id)=>id))),
    jointNames:['a','b','c','d','e','f'],mask:Float32Array.of(1,1,.5,0)}
  return {head,body}
}

test('rigid islands use unanimous mixed borders, including at collar transitions',()=>{
  const {head,body}=fixture(),prior=structuredClone(head)
  const {summary,skinWeights:w,skinIds}=completeWeights(head,body)
  assert.equal(summary.islands,1)
  assert.equal(summary.rigid,2)
  assert.equal(summary.changed,2)
  assert.equal(summary.unchangedMixed,0)
  assert.ok(summary.peak>0&&summary.peak<1e-6)
  assert.deepEqual(w.slice(0,2),Float32Array.of(1,1))
  assert.deepEqual(skinIds,head.skinIds)
  assert.deepEqual(w.slice(-2),head.skinWeights.slice(-2))
  assert.deepEqual(head,prior)
  assert.deepEqual(completeWeights(head,body).skinWeights,w)
  head.skinIds[0]=1
  assert.throws(()=>completeWeights(head,body),/attachment would change/)
})

test('incompatible or missing rigid borders cannot silently rebind an island',()=>{
  for(const rows of [[[1],[1],[1],[1]],[[1],[1],[.5,.5],[.75,.25]],[[1],[1],[.75,.25],[.25,.75]]]){
    const {head,body}=fixture(rows)
    assert.throws(()=>completeWeights(head,body),/Ambiguous rigid boundary/)
  }
})

test('one-ring distances control transfer direction without changing joint ranking',()=>{
  const {head,body}=fixture([[.625,.375],[.75,.25],[.5,.5],[.5625,.4375]])
  const first=completeWeights(head,body)
  assert.ok(first.skinWeights[0]>.625)
  assert.equal(first.summary.unchangedMixed,1)
  body.originMesh[3]=4
  assert.ok(completeWeights(head,body).skinWeights[0]<.625)
  body.originMesh[3]=0
  assert.throws(()=>completeWeights(head,body),/skin distance/)
})

test('preserve exact sums and all ties across the four-influence cutoff and adjacent floats',()=>{
  const {head,body}=fixture([[.25,.25,.125,.125,.125,.125],[.5+2**-24,.5-2**-24],
    [.25,.75],[.375,.125,.375,.125]])
  const {skinWeights:w,summary}=completeWeights(head,body)
  assert.equal(summary.changed,4)
  const old=head.skinWeights
  for(let v=0;v<4;v++){
    let sum=0
    for(let i=head.skinOffsets[v];i<head.skinOffsets[v+1];i++){
      assert.ok(w[i]>0&&w[i]<=1)
      sum+=w[i]-old[i]
      for(let j=head.skinOffsets[v];j<i;j++)assert.equal(Math.sign(w[i]-w[j]),Math.sign(old[i]-old[j]))
    }
    assert.equal(sum,0)
  }
  old[0]=.375
  assert.throws(()=>completeWeights(head,body),/skin total/)
})

test('a dense mixed row redistributes every influence while keeping tied leaders',()=>{
  const row=[.25,.25,...Array(8).fill(.0546875),.03125,.03125]
  const {head,body}=fixture([row,[.75,.25],[.625,.375],[.75,.25]])
  head.jointNames=Array.from({length:row.length},(_,i)=>'bone'+i)
  const {skinWeights:w}=completeWeights(head,body)
  const result=w.slice(0,row.length)
  assert.ok(result.every((v,i)=>v>0&&v!==row[i]))
  assert.equal(result[0],result[1])
  assert.equal(result[2],result[9])
  assert.equal(result.reduce((a,b)=>a+b),1)
  assert.ok(result.reduce((a,v,i)=>a+Math.max(0,v-row[i]),0)<1e-6)
})

test('install repacks the local face once and preserves the layer prefix',()=>{
  const {head,body}=fixture()
  const face={petiteFrame:{},skinRefresh:{},layerBytes:4,
    parameters:{skinIds:['u2',4,head.skinIds.length],skinWeights:['f4',20,head.skinWeights.length]}}
  const model={face,body:{headCount:4}}
  const prefix=Buffer.from('test')
  const assets=new Map([['model.json',Buffer.from(JSON.stringify(model))],
    ['face.student',Buffer.concat([prefix,Buffer.from(head.skinIds.buffer),Buffer.from(head.skinWeights.buffer)])]])
  assert.equal(installSkinCompletion({head,body,assets}).changed,2)
  const packed=assets.get('face.student'),{parameters}=JSON.parse(assets.get('model.json')).face
  assert.deepEqual(packed.subarray(0,4),prefix)
  assert.deepEqual(readArray(packed,parameters.skinIds),head.skinIds)
  assert.deepEqual(readArray(packed,parameters.skinWeights),completeWeights(head,body).skinWeights)
  assert.throws(()=>installSkinCompletion({head,body,assets}),/without skin completion/)
})
