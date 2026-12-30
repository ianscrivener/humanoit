import assert from 'node:assert/strict'
import test from 'node:test'
import {normalStencils} from '../../scripts/character-runtime/normal-stencils.mjs'
import {fitNormalSupport} from '../../scripts/character-runtime/normal-support.mjs'
import {rebuildNormals} from '../../scripts/character-runtime/normal-rebuild.mjs'
import {decodeRecord} from '../../src/character/compatibility.js'
import {makeRecord} from '../../src/character/migration-records.js'
import {fitNormalResponse} from '../../src/state/normals.js'
import {stencilNormals} from '../../src/state/normal-stencils.js'

// Synthetic, irregular tetrahedron. Two samples track the surface exactly.
// Two are offset from an edge and a triangle with different local frames.
function fixture(){
  const base=Float32Array.of(.1,.2,.1,1.1,.2,.1,0,1.7,.2,.2,.08,1.25,-.7,-.1,.03)
  const body={vertexCount:5,base,originMesh:base.map(v=>v*.01)}
  const input={faces:[null]}
  for(let i=1;i<4;i++){
    input.faces.push(Uint16Array.of(0,2,1,0,1,3,0,3,2,1,2,3))
    input['ids'+i]=Uint16Array.of(0,1,2,0,1,2,2,0,4,0,3,1)
    input['w'+i]=Float32Array.of(1,0,0,0,1,0,.875,.125,0,.125,.75,.125)
    input['delta'+i]=Float32Array.of(0,0,0,0,0,0,.01,-.02,.01*i,-.02,.03,.01)
  }
  const fitted=fitNormalSupport(body,input).record
  const previous=normalStencils(body,fitted).record
  return {body,input,fitted,previous}
}
const counts=[4,4,4]

test('the optional writer fits position and area observations without loading old faces or bindings',async()=>{
  const {body,input,fitted,previous}=fixture(),copy=structuredClone(previous)
  const {record,summary}=rebuildNormals(body,previous)
  assert.equal(record.version,3)
  assert.deepEqual(previous,copy)
  assert.deepEqual(summary.counts,counts)
  assert(summary.peak<1e-6)
  assert.deepEqual(record,rebuildNormals(body,input).record)
  assert.deepEqual(record,rebuildNormals(body,fitted).record)
  for(const level of record.levels){
    assert.deepEqual(Object.keys(level).sort(),['loads','rest','strain','stretch','tests'])
    assert.equal(level.rest.length,12)
    assert.equal(level.loads.length,24)
  }
  const recovered=await decodeRecord(makeRecord(record))
  assert.deepEqual(recovered,record)
  const solve=fitNormalResponse(body,recovered,counts)
  for(const p of [body.base,body.base.with(7,1.3).with(11,.73),body.base.map((v,i)=>v*(1+i%3)+500)]){
    for(const [i,predict] of solve.entries()){
      const expected=stencilNormals(previous.levels[i],p,4),result=predict(p)
      assert(result.every((x,j)=>Math.abs(x-expected[j])<2e-7))
    }
  }
})

test('normal observations reject a mismatched bind, invalid load cases, and inconsistent responses',()=>{
  const {body,previous}=fixture()
  const {record}=rebuildNormals(body,previous)
  for(const edit of [
    p=>p.rest[1]=NaN,p=>p.rest=p.rest.slice(3),p=>p.stretch.fill(Infinity),
    p=>p.loads.fill(0),p=>p.loads=p.loads.slice(12),p=>p.tests[0]=0,
    p=>p.strain=p.strain.slice(1),p=>p.strain.fill(0),p=>p.strain[2]=NaN
  ]){
    const copy=structuredClone(record)
    edit(copy.levels[1])
    assert.throws(()=>fitNormalResponse(body,copy,counts),/normal/i)
  }
  assert.throws(()=>fitNormalResponse({...body,originMesh:body.originMesh.with(0,9)},record,counts),/normal/i)
  assert.throws(()=>fitNormalResponse(body,record,[4,4,5]),/normal/i)
  assert.throws(()=>rebuildNormals(body,{version:2,levels:[]}),/normal/i)
})

test('a folded surface recovers contributors outside the nearest group',()=>{
  // Disconnected tetrahedra with closely interleaved bases and distant tips.
  // A nearest-only estimator would select the wrong tip.
  const p=[],faces=[]
  for(let i=0;i<7;i++){
    const x=i*.02,start=p.length/3
    p.push(x,0,0, x+.3,.01,0, x,.28,.04, x,.02,2+i*.1)
    for(const v of [0,2,1,0,1,3,0,3,2,1,2,3])faces.push(start+v)
  }
  const n=p.length/3
  const body={vertexCount:n,originMesh:Float32Array.from(p,x=>x*.01)}
  const shell={faces:[null],version:1}
  for(let i=1;i<=3;i++){
    shell.faces.push(Uint16Array.from(faces))
    shell['ids'+i]=new Uint16Array(3*n)
    for(let v=0;v<n;v++){
      const start=4*Math.floor(v/4)
      shell['ids'+i].set([v,start+(v+1)%4,start+(v+2)%4],3*v)
    }
    shell['w'+i]=Float32Array.from({length:3*n},(_,k)=>+(k%3===0))
    shell['delta'+i]=new Float32Array(3*n)
  }
  const previous=normalStencils(body,shell).record
  const {record,summary}=rebuildNormals(body,previous)
  assert(summary.extended.every(k=>k>0))
  const shape=Float32Array.from(p,(x,i)=>x+.01*Math.sin(i))
  const solve=fitNormalResponse(body,record,[n,n,n])
  for(const [i,predict] of solve.entries()){
    const expected=stencilNormals(previous.levels[i],shape,n),actual=predict(shape)
    assert(actual.every((v,j)=>Math.abs(v-expected[j])<1e-7))
  }
})
