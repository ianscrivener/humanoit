import assert from 'node:assert/strict'
import test from 'node:test'
import {normalStencils} from '../../scripts/character-runtime/normal-stencils.mjs'
import {makeRecord} from '../../src/character/migration-records.js'
import {decodeRecord} from '../../src/character/compatibility.js'
import {transfer} from '../../src/dna/geometry.js'
import {normals} from '../../src/math/mesh.js'
import {stencilNormals} from '../../src/state/normal-stencils.js'

function fixture(){
  const data={version:1,faces:[null]}
  for(let i=1;i<=3;i++){
    data.faces.push(Uint16Array.of(0,2,1,0,1,3,0,3,2,1,2,3))
    data['ids'+i]=Uint16Array.of(0,1,2,0,1,2,0,1,2,3,1,2)
    data['w'+i]=Float32Array.of(1,0,0,0,1,0,0,0,1,.75,.125,.125)
    data['delta'+i]=Float32Array.of(0,0,0,0,0,0,0,0,0,.04*i,-.02,.03)
  }
  return data
}
const body={vertexCount:4}
const bind=Float32Array.of(0,0,0,1,0,0,0,1,0,0,0,1)

test('closed normal rings evaluate direct pins and fitted frames in state order',async()=>{
  const input=fixture(),before=structuredClone(input)
  const {record,summary}=normalStencils(body,input)
  assert.deepEqual(summary,{copies:9,frames:3,rings:12})
  assert.deepEqual(before,input)
  assert.deepEqual(record,normalStencils(body,input).record)
  const decoded=await decodeRecord(makeRecord(record))
  assert.deepEqual(decoded,record)
  assert.equal(record.faces,undefined)
  for(const [i,level] of decoded.levels.entries()){
    assert.deepEqual(level.copies,Uint16Array.of(1,2,3,0))
    assert.equal(level.drivers.length,3)
    for(const p of [bind,bind.with(7,1.4).with(9,.12),bind.map(v=>v+1024)]){
      const reference=normals(transfer(input,i+1,p),input.faces[i+1])
      const result=stencilNormals(level,p,4)
      assert(result.every((v,j)=>Math.abs(v-reference[j])<3e-7))
    }
  }
})

test('normal conversion rejects open, nonmanifold, reversed and malformed input',()=>{
  for(const edit of [
    a=>a.faces.pop(),a=>a.version++,
    a=>a.faces[2]=a.faces[2].slice(3),
    a=>a.faces[1].set([0,1,2]),a=>a.faces[2].set([0,2,1],3),
    a=>a.faces[1][0]=9,a=>a.ids2[1]=0,a=>a.ids3[0]=4,
    a=>a.w1[0]=.5,a=>a.delta2[4]=NaN
  ]){
    const input=fixture()
    edit(input)
    assert.throws(()=>normalStencils(body,input),/normal/i)
  }
})

test('state export rejects invalid pin addresses, frames and cyclic neighbors',()=>{
  for(const edit of [
    a=>a.copies[2]=5,a=>a.copies[3]=2,a=>a.weights[1]=NaN,
    a=>a.drivers[0]=5,a=>a.offsets=new Float32Array(),
    a=>a.sizes[0]=2,a=>a.neighbors[1]=4,a=>a.neighbors[0]=0
  ]){
    const [level]=normalStencils(body,fixture()).record.levels
    edit(level)
    assert.throws(()=>stencilNormals(level,bind,4),/normal/)
  }
})
