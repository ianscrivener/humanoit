import test from 'node:test'
import assert from 'node:assert/strict'
import {installSkinBalance,transferSkin} from '../../scripts/character-runtime/face-balance.mjs'
import {readArray} from '../../src/character/arrays.js'
import {HEAD,LEFT,RIGHT,LIDS,LASH} from '../../src/head/archive.js'

test('a skin transfer preserves exact sums, slot ranks and ties, including a near tie',()=>{
  for(const [weights,a,b] of [
    [[.5,.1875,.1875,.125],[1,2],[0]],
    [[.5+2**-24,.5-2**-24],[1],[0]],
    [[.5,.25,.125,.0625,.0625],[2],[3,4]]
  ]){
    const input=Float32Array.from(weights),out=input.slice(),row=weights.map((_,i)=>i)
    const delta=transferSkin(row,input,out,a,b,1)
    assert.ok(delta>0&&delta<1e-6)
    assert.equal(out.reduce((s,x)=>s+x,0),1)
    for(const [k,x] of out.entries()){
      assert.equal(x!==input[k],a.includes(k)||b.includes(k))
      if(k)assert.equal(Math.sign(x-out[k-1]),Math.sign(input[k]-input[k-1]))
    }
  }
  const tied=Float32Array.of(.5,.5),copy=tied.slice()
  assert.throws(()=>transferSkin([0,1],tied,copy,[0],[1],1),/rank-preserving/)
  assert.deepEqual(copy,tied)
})

function fixture(){
  const n=LIDS+LASH
  const offsets=[0],ids=[],weights=[]
  for(let i=0;i<n;i++){
    const row=i<HEAD?[.75,.25]:i>=LIDS?[.5,.375,.125]:
      i===LEFT||i===RIGHT?[.125,.875]:i===LEFT+1||i===RIGHT+1?[.25,.75]:[1]
    weights.push(...row)
    row.forEach((_,j)=>ids.push(j))
    offsets.push(ids.length)
  }
  const head={skinOffsets:Uint32Array.from(offsets),skinIds:Uint16Array.from(ids),
    skinWeights:Float32Array.from(weights),jointNames:['a','b','c'],parents:[0,0,0],
    mean:[0,0,0,1,0,0,2,0,0],native:new Float32Array(3*n),mirror:Uint16Array.from({length:HEAD},(_,i)=>i),
    eyeRings:[[0,1],[0,1]],mask:new Float32Array(HEAD),rootIds:[],raw:[]}
  const body={originMesh:new Float32Array(3*HEAD),quads:[0,1,2,3]}
  body.originMesh.set([0,0,0,1,0,0,1,1,0,0,1,0])
  const face={skinCompletion:{},pupilRefit:{},parameters:{},layerBytes:4}
  const parts=[Buffer.alloc(4)]
  let offset=4
  for(const [key,type] of [['skinOffsets','u4'],['skinWeights','f4'],['skinIds','u2']]){
    const arr=head[key]
    face.parameters[key]=[type,offset,arr.length]
    parts.push(Buffer.from(arr.buffer))
    offset+=arr.byteLength
  }
  const spec={face,portrait:{layout:{lashSurface:1}}}
  const assets=new Map([['face.student',Buffer.concat(parts)],['model.json',Buffer.from(JSON.stringify(spec))]])
  return {head,body,assets,spec}
}

test('offline conversion edits only eligible skin slots and rejects stale inputs before writing',()=>{
  const model=fixture(),{head,assets,spec}=model
  const bytes=assets.get('face.student'),k=head.skinOffsets[LIDS]
  head.skinWeights[k]=.6
  assert.throws(()=>installSkinBalance(model),/Stale facial skin/)
  assert.strictEqual(assets.get('face.student'),bytes)
  head.skinWeights[k]=.5
  const {poles,lashes,peak}=installSkinBalance(model)
  assert.equal(poles,2)
  assert.equal(lashes,LASH)
  assert.ok(peak>0&&peak<1e-6)
  const read=key=>readArray(assets.get('face.student'),spec.face.parameters[key])
  assert.deepEqual(read('skinOffsets'),head.skinOffsets)
  assert.deepEqual(read('skinIds'),head.skinIds)
  const w=read('skinWeights')
  for(let v=0;v<LIDS+LASH;v++){
    const first=head.skinOffsets[v],last=head.skinOffsets[v+1]
    if(v<LIDS&&v!==LEFT&&v!==RIGHT){
      for(let i=first;i<last;i++)assert.equal(w[i],head.skinWeights[i])
    }else{
      assert.notEqual(w[last-1],head.skinWeights[last-1])
      assert.equal(w.subarray(first,last).reduce((s,x)=>s+x,0),1)
    }
  }
  assert.throws(()=>installSkinBalance(model),/Expected a fitted/)
})
