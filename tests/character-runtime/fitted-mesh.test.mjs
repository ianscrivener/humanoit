import test from 'node:test'
import assert from 'node:assert/strict'
import {fittedMaterials,fittedMesh} from '../../src/character/fitted-mesh.js'
import {triangulate} from '../../src/character/surface.js'
import {surfaceNormals} from '../../src/character/surface-flow.js'
import {normals} from '../../src/math/mesh.js'
import {landmarkSupports} from '../../src/head/landmark-support.js'
import {installFittedMesh} from '../../scripts/character-runtime/surface-flow.mjs'

// A millimetre square whose sheared atlas favors the other diagonal.
// Pack it exactly as the local material reader would, without any customer
// or reference data. The solver bind is in cm and the fitted bind in m.
function square(z=0){
  const originMesh=Float32Array.of(0,0,z,.001,0,z,.001,.001,z,0,.001,z)
  const quads=Uint32Array.of(0,1,2,3),diagonal=Uint8Array.of(0)
  const triangles=triangulate(quads,diagonal)
  const uv=Float32Array.of(.25,.5,.26,.5,.2625,.52,.2525,.52)
  const bytes=new Uint8Array(triangles.byteLength+quads.byteLength+uv.byteLength)
  new Uint32Array(bytes.buffer).set([...triangles,...quads])
  new Float32Array(bytes.buffer,triangles.byteLength+quads.byteLength).set(uv)
  return {originMesh,base:originMesh.map(x=>100*x),quads,triangles,diagonal,baseIndex:quads.slice(),
    headEnd:6,vertexCount:4,surfaceFit:true,surfaceFlow:2,...fittedMaterials(bytes,new Uint8Array())}
}

test('a fitted profile resolves its own triangles without mutating the import chart',()=>{
  const input=square(),before=structuredClone(input)
  const live=fittedMesh(input)
  assert.deepEqual(input,before)
  assert.deepEqual([...live.edgeRotations],[0,2,1,3])
  assert.deepEqual(live.triangles,triangulate(input.quads,Uint8Array.of(1)))
  assert.deepEqual(live.indices.map(i=>live.baseIndex[i]),live.triangles)
  assert.deepEqual(live.chartSource.triangles,input.triangles)
  assert.deepEqual(fittedMesh(input),live)
  assert.throws(()=>fittedMesh({...input,surfaceFlow:1}),/fitted mesh/)
  assert.throws(()=>fittedMesh({...input,liningFaces:undefined}),/lining/)
  assert.throws(()=>fittedMaterials(input.layoutBytes,new Uint8Array(3)),/range/)
  const lining=new Uint32Array([99,1,99])
  const bytes=new Uint8Array(lining.buffer,4,4)
  const lined=fittedMesh({...input,...fittedMaterials(input.layoutBytes,bytes)})
  assert.deepEqual(lined.triangles,input.triangles)
  assert(lined.lining.some(Boolean))
})

test('facial contact and brush areas keep their incident triangles in the solver frame',()=>{
  const face=square(.11)
  assert.deepEqual(fittedMesh(face).triangles,face.triangles)
  assert.equal(fittedMesh({...face,headEnd:0}).edgeRotations.length,4)
  assert.equal(fittedMesh(square(.01)).edgeRotations.length,4)
})

test('eye and morph shading keep independent results while fitting on a different diagonal',()=>{
  const body=square(),live=fittedMesh(body)
  const field=surfaceNormals({...body,...live})
  const a=field(body.originMesh),copy=a.slice(),posed=body.originMesh.with(5,.0007)
  const b=new Float32Array(a.length)
  assert.equal(field(posed,b),b)
  assert.notDeepEqual(normals(posed,live.triangles),b)
  assert.deepEqual(b,normals(posed,body.triangles))
  assert.deepEqual(a,copy)
})

test('sculpt supports use the fitted quad while leaving the detail filter intact',()=>{
  const {originMesh:native,quads}=square()
  const db={native,markers:{a:0,b:0},mirror:quads,reliefRow:[0,2],reliefIndex:[1,2]}
  const ids=data=>landmarkSupports(data).get(0).map(x=>x.vertex)
  assert.deepEqual(ids({...db,landmarkQuads:quads}),[1,3])
  assert.deepEqual(ids(db),[1,2])
})

test('mesh upgrade requires fitted scan supports and adds no connectivity tables',()=>{
  const body={...square(),surfaceFlow:1}
  const profile={body:{surfaceFit:1,surfaceFlow:1},scan:{anchorFit:1}}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify(profile))]])
  assert.deepEqual(installFittedMesh({assets,body}),{version:2,vertices:4,quads:1})
  profile.body.surfaceFlow=2
  assert.deepEqual(JSON.parse(assets.get('model.json')),profile)
  assert.equal(assets.size,1)
  assert.throws(()=>installFittedMesh({assets,body}),/structure/)
  profile.body.surfaceFlow=1
  delete profile.scan.anchorFit
  assets.set('model.json',Buffer.from(JSON.stringify(profile)))
  assert.throws(()=>installFittedMesh({assets,body}),/structure/)
})
