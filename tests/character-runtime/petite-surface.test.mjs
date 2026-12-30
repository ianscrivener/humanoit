import test from 'node:test'
import assert from 'node:assert/strict'
import {petiteSurface} from '../../src/character/petite-surface.js'
import {isolatedModel,legacyProfile} from '../../src/character/isolated.js'
import {auditMesh} from '../../src/character/audit-mesh.js'
import {bodyCorrespondence} from '../../src/dna/import-layout.js'
import {Writer} from '../../src/dna/format.js'
import {removeSurfacePrefix} from '../../scripts/character-runtime/petite-surface.mjs'
import {subdivide} from '../../src/character/subdivision.js'

function tetrahedron(){
  const a=[0,0,0],b=[6,0,0],c=[0,6,0],d=[0,0,6]
  const avg=(...points)=>a.map((_,k)=>points.reduce((s,p)=>s+p[k],0)/points.length)
  const points=[a,b,c,avg(a,b),avg(b,c),avg(c,a),avg(a,b,c),
    d,avg(b,d),avg(d,a),avg(c,d),avg(a,b,d),avg(b,c,d),avg(c,a,d)]
  const originMesh=Float32Array.from(points.flat())
  return {originMesh,vertexCount:points.length,base:originMesh.map(v=>v*100)}
}

test('Petite recovers a closed subdivision with only fitted samples and block lengths',()=>{
  const model=tetrahedron(),blocks=[3,3,1,1,3,3]
  const {quads,triangles,headEnd}=petiteSurface(model,blocks,7)
  assert.deepEqual(auditMesh(14,quads),{vertices:14,edges:24,faces:12,euler:2})
  assert.equal(headEnd,18)
  assert.deepEqual([...quads.slice(0,12)],[0,5,6,3, 2,4,6,5, 1,3,6,4])
  assert.equal(triangles.length,72)
  model.base[0]=2
  assert.deepEqual(petiteSurface(model,blocks,7).quads,quads)
  assert.throws(()=>petiteSurface(model,blocks,6),/dimensions/)
  model.originMesh[0]=NaN
  assert.throws(()=>petiteSurface(model,blocks,7),/blocks/)
})

test('the browser refuses a second surface source or a legacy calibration prefix',()=>{
  const geometry={blocks:[3,3,1,1,3,3],bind:['f4',0,42]}
  for(const extra of [{triangles:[]},{traversal:[]},{quads:[]},{bind:['f4',24,42]}]){
    assert.throws(()=>isolatedModel({face:{petiteFrame:[]},geometry:{...geometry,...extra}}),/point-only/)
  }
})

test('only the original hosted revision may use its matching face and triangle chart',()=>{
  const revision='72b4b9adf080895dcb8b07009205c661cd8893851a5a854e90a6ea7fc4b6527f'
  const geometry={triangles:['u4',0,6],bind:['f4',24,12]}
  const face={parameters:{native:['f4',4,12],mean:['f4',52,15]}}
  const spec={geometry,face,body:{}}
  assert.equal(legacyProfile(spec,revision),true)
  for(const other of [undefined,'0'.repeat(64)])assert.throws(()=>legacyProfile(spec,other),/facial calibration/)
  for(const extra of [{blocks:[]},{bind:['f4',0,12]},{triangles:['u4',4,6]}])
    assert.throws(()=>legacyProfile({...spec,geometry:{...geometry,...extra}},revision),/facial calibration/)
  assert.throws(()=>legacyProfile({...spec,body:{surfaceFit:1}},revision),/facial calibration/)
  assert.throws(()=>legacyProfile({...spec,face:{petiteFrame:[]}},revision),/point-only/)
  assert.equal(legacyProfile({geometry:{blocks:[3,3,1,1,3,3],bind:['f4',0,42]},face:{petiteFrame:[]}}),false)
})

test('conversion removes every prefix byte and relocates only calibration spans',()=>{
  const range=n=>['f4',24+4*n,1]
  const spec={
    geometry:{triangles:['u4',0,6],bind:range(0),bindJoints:range(1),identity:range(2)},
    body:{unfitMesh:range(3),unfitJoints:range(4),parameters:{parents:['u4',88,1]}},
    face:{patches:[{points:range(5),gain:range(6)}]},
    pose:{starts:range(7),inputs:range(8)},skinning:{starts:range(9),inputs:range(10)},
    athletic:{raw:range(11),v:range(12),j:range(13)},definition:range(14)
  }
  const tail=Buffer.from(Float32Array.from({length:15},(_,i)=>i).buffer)
  const convert=(s,val)=>removeSurfacePrefix(s,Buffer.concat([Buffer.alloc(24,val),tail]))
  for(const val of [0,255]){
    const s=structuredClone(spec)
    assert.deepEqual(convert(s,val),tail)
    assert.equal(s.geometry.triangles,undefined)
    assert.equal(s.geometry.bind[1],0)
    assert.equal(s.face.patches[0].gain[1],24)
    assert.equal(s.skinning.inputs[1],40)
    assert.equal(s.athletic.j[1],52)
    assert.equal(s.definition[1],56)
    assert.deepEqual(s.body.parameters,spec.body.parameters)
  }
  spec.pose.inputs[1]=4
  assert.throws(()=>convert(spec,0),/offset/)
})

test('body imports match rotated neighboring rings without changing the welded surface',()=>{
  // A square sharing one edge with a triangle, with an open outer seam.
  const rings=[{center:11,corners:[0,1,2,3],mids:[5,6,7,8]},
    {center:12,corners:[2,1,4],mids:[6,9,10]}]
  const target=subdivide(rings),source=subdivide(rings,[2,1])
  const w=new Writer()
  for(let i=0;i<3;i++){
    w.u32(13)
    for(let j=0;j<13;j++)w.u32(12-j)
  }
  w.u32(source.length/4)
  for(let i=0;i<source.length;i+=4){
    w.u32(4)
    for(let j=0;j<4;j++)w.u32(source[i+(j+1)%4])
  }
  const before=target.slice()
  assert.deepEqual(bodyCorrespondence(target,w.result(),13,true),Uint16Array.from({length:13},(_,i)=>12-i))
  assert.deepEqual(target,before)
  target[1]=30
  assert.throws(()=>bodyCorrespondence(target,w.result(),13,true),/subdivision/)
})
