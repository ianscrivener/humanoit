import assert from 'node:assert/strict'
import test from 'node:test'
import {fitNormalSupport} from '../../scripts/character-runtime/normal-support.mjs'
import {makeRecord} from '../../src/character/migration-records.js'
import {decodeRecord} from '../../src/character/compatibility.js'
import {transfer} from '../../src/dna/geometry.js'
import {normals} from '../../src/math/mesh.js'

// Three synthetic transfers driven by one scalene triangle. Include pins,
// exact boundary coordinates, and a barycentric roundoff just below zero.
function sheet(){
  const body={vertexCount:3,base:Float32Array.of(0,0,0,1.2,0,.1,.2,1.5,0)}
  const input={faces:[null]}
  for(let lod=1;lod<=3;lod++){
    input.faces.push(Uint16Array.of(0,1,2,0,2,3))
    input['ids'+lod]=Uint16Array.from({length:12},(_,i)=>i%3)
    input['w'+lod]=Float32Array.of(1,0,0,.1,.9,0,.1,.3,.6,.3,-(2**-25),.7)
    input['delta'+lod]=Float32Array.of(0,0,0,.02,-.01,.03,.02,0,.004*lod,0,.03,-.02)
  }
  return {body,input}
}

test('face-state normal conversion preserves slots, pins and local frames through packing',async()=>{
  const {body,input}=sheet(),before=structuredClone(input)
  const {record,summary}=fitNormalSupport(body,input)
  assert.deepEqual(input,before)
  assert.deepEqual(fitNormalSupport(body,input).record,record)
  assert.deepEqual(await decodeRecord(makeRecord(record)),record)
  assert.deepEqual(record.faces,input.faces)
  assert.equal(summary.points,12)
  assert.equal(summary.weights,24)
  assert.equal(summary.offsets,21)
  assert(summary.peakWeight<=2**-23&&summary.peakOffset<1e-6)
  for(let lod=1;lod<=3;lod++){
    assert.deepEqual(record['ids'+lod],input['ids'+lod])
    for(const key of ['w'+lod,'delta'+lod]){
      const a=input[key],b=record[key]
      assert.equal(a.length,b.length)
      for(const [i,v] of a.entries()){
        if(v===0||v===1)assert.equal(b[i],v)
        else assert.notEqual(b[i],v)
      }
    }
    const w=record['w'+lod]
    assert(w.every(x=>x>=0&&x<=1))
    for(let i=0;i<w.length;i+=3)assert(Math.abs(1-w[i]-w[i+1]-w[i+2])<1e-7)
    const posed=body.base.map((v,i)=>v*(.9+.2*(i%3))+.03*i)
    for(const points of [body.base,posed]){
      const a=transfer(input,lod,points),b=transfer(record,lod,points)
      assert(a.every((x,i)=>Math.abs(x-b[i])<1e-6))
      const u=normals(a,input.faces[lod]),v=normals(b,record.faces[lod])
      assert(u.every((x,i)=>Math.abs(x-v[i])<1e-6))
    }
  }
  const changed=fitNormalSupport({...body,base:body.base.with(3,2)},input)
  assert.notDeepEqual(changed.record.delta1,record.delta1)
  assert.throws(()=>fitNormalSupport(body,record),/normal support/)
})

test('invalid driver triangles and damaged optional records fail before use',()=>{
  for(const corrupt of [
    ({body})=>body.base.fill(0),
    ({input})=>{input.ids1[0]=3},
    ({input})=>{input.faces[2][0]=4},
    ({input})=>{input.w3[0]=.5},
    ({input})=>{input.delta1[2]=NaN},
    ({input})=>{input.w1=input.w1.subarray(0,6)}
  ]){
    const model=sheet()
    corrupt(model)
    const before=structuredClone(model.input)
    assert.throws(()=>fitNormalSupport(model.body,model.input),/normal support/)
    assert.deepEqual(model.input,before)
  }
})
