import assert from 'node:assert/strict'
import test from 'node:test'
import {Matrix3} from 'three'
import {surfaceMirror} from '../../src/character/surface-mirror.js'
import {mappedPortrait} from '../../src/character/quad-mirror.js'
import {installSurfaceMirror} from '../../scripts/character-runtime/sculpt-map.mjs'
import {markerSet} from '../../src/head/landmarks.js'
import {cheekSites,mirrorVertex,motionMirror} from '../../src/head/symmetry.js'
import {relaxStroke} from '../../src/head/relax.js'
import {smoothingStroke} from '../../src/head/smoothing.js'
import {lipSeam} from '../../src/lips/seam.js'

// Two synthetic patches with a small fit residual at one corner. No
// shared seam or matching winding is needed for the surface query.
function patches(){
  const originMesh=Float64Array.of(
    -1,0,0, -1.01,0,0, -1,.01,0, 1.002,.003,0, 1.01,0,0, 1,.01,0)
  const triangles=Uint32Array.of(0,1,2,3,4,5)
  return {originMesh,triangles,headEnd:triangles.length}
}
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-9,x+' vs '+y)

test('reflection keeps reciprocal addresses but projects the brush inside the opposite triangle',()=>{
  const body=patches(),prior=structuredClone(body),s=surfaceMirror(body,6)
  for(let i=0;i<6;i++)assert.equal(s.vertex(i),(i+3)%6)
  assert.equal(s.vertex(-1),undefined)
  assert.equal(s.vertex(6),undefined)
  // Move the receiving triangle out of its original plane. The same
  // barycentric weights (.5,.2,.3) must follow the new position.
  const posed=body.originMesh.slice()
  posed.set([0,0,0,10,0,0,0,10,10])
  const q=s.point(3,posed)
  near(q[0],2);near(q[1],3);near(q[2],3)
  assert.deepEqual(s.point(4,body.originMesh),[-1.01,0,0])
  assert.deepEqual(body,prior)
})

test('a closer disconnected sheet cannot receive a reflected brush',()=>{
  const body=patches()
  const p=body.originMesh
  // The corner projects just above the first triangle. An unrelated
  // triangle cuts through the projected point, but its corners are farther.
  p[11]=.001
  const extra=[-1,-.02,.001,-1.02,.02,.001,-.98,.02,.001]
  body.originMesh=Float64Array.from([...p,...extra,...extra.map((x,i)=>i%3?x:-x)])
  body.triangles=Uint32Array.of(...body.triangles,6,7,8,9,10,11)
  body.headEnd=body.triangles.length
  const s=surfaceMirror(body,12)
  const point=s.point(3,body.originMesh)
  near(point[0],-1.002);near(point[1],.003);near(point[2],0)
})

test('the reflection accepts a shared seam and rejects invalid or ambiguous addresses',()=>{
  const body=patches()
  body.originMesh=Float64Array.from([...body.originMesh,0,0,0])
  body.triangles=Uint32Array.of(...body.triangles,0,2,6,3,5,6)
  body.headEnd=body.triangles.length
  const s=surfaceMirror(body,7)
  assert.equal(s.vertex(6),6)
  assert.deepEqual(s.point(6,body.originMesh),[0,0,0])
  assert.throws(()=>s.point(1,new Float32Array(6)),/brush/)
  assert.throws(()=>surfaceMirror(body,6),/triangle/)
  assert.throws(()=>surfaceMirror({...body,headEnd:4},7),/dimensions/)
  assert.throws(()=>surfaceMirror({...body,headEnd:6},7),/Incomplete/)
  const repeated=body.triangles.slice()
  repeated[0]=repeated[1]
  assert.throws(()=>surfaceMirror({...body,triangles:repeated},7),/triangle/)
  const p=body.originMesh
  p[0]=NaN
  assert.throws(()=>surfaceMirror(body,7),/coordinate/)
  p[0]=-.8
  assert.throws(()=>surfaceMirror(body,7),/reflected bind/)
  p[0]=p[3]
  assert.throws(()=>surfaceMirror(body,7),/reflected bind/)
})

test('upgrading checks saved pairs before replacing the source and keeps old profiles readable',()=>{
  const body=patches(),spec={face:{petiteFrame:{}},portrait:{quadMirror:1},body:{headCount:6}}
  const bytes=Buffer.from(JSON.stringify(spec)),assets=new Map([['model.json',bytes]])
  const head={mirror:Uint16Array.of(0,1,2,3,4,5)}
  assert.throws(()=>installSurfaceMirror({body,assets,head}),/mirrored sculpt/)
  assert.equal(assets.get('model.json'),bytes)
  head.mirror.set([3,4,5,0,1,2])
  assert.deepEqual(installSurfaceMirror({body,assets,head}),{vertices:6,center:0,pairs:3})
  const card=JSON.parse(assets.get('model.json')).portrait
  assert.deepEqual(card,{surfaceMirror:1})
  const current=mappedPortrait(card,body,6)
  assert.ok(!('mirror' in current))
  for(let i=0;i<6;i++)assert.equal(mirrorVertex(current,i),mirrorVertex(head,i))
  assert.throws(()=>installSurfaceMirror({body,assets,head}),/quad mirror/)
  for(const bad of [{...card,mirror:[]},{...card,quadMirror:1},{surfaceMirror:2}]){
    assert.throws(()=>mappedPortrait(bad,body,6),/symmetry source/)
  }
})

test('adding and removing paired landmarks preserves legacy addresses, order and pins',()=>{
  const body=patches(),db={native:body.originMesh,patches:[{id:'nose'}],strongest:new Uint8Array(6),
    identities:new Map(),markers:{landmark_a:0,landmark_b:3}}
  const next={...db,symmetry:surfaceMirror(body,6)}
  const old={...db,mirror:Uint16Array.of(3,4,5,0,1,2)}
  assert.equal(mirrorVertex(next,'3'),mirrorVertex(old,'3'))
  const edit=profile=>{
    const listing=markerSet(profile),h={symmetry:true,pins:['landmark_a','vertex_1','vertex_4']}
    assert.ok(listing.writeLayout(h,1,true))
    const added=listing.markers(JSON.parse(JSON.stringify(h)))
    assert.deepEqual(added.map(m=>m.vertex),[0,3,1,4])
    assert.ok(listing.writeLayout(h,4,false))
    assert.deepEqual(h.pins,['landmark_a'])
    return {added,removed:listing.markers(h),h}
  }
  assert.deepEqual(edit(next),edit(old))
})

test('motion workers receive only the discrete lip and cheek landmarks',()=>{
  const db={symmetry:{vertex:i=>i+2}}
  const copy=structuredClone(motionMirror(db))
  const ids=new Set([...lipSeam.flatMap(row=>row.slice(1)),...cheekSites])
  assert.equal(Object.keys(copy).length,ids.size)
  for(const i of ids)assert.equal(copy[i],i+2)
  assert.equal(motionMirror({mirror:copy}),copy)
})

test('both mirrored brushes honor the projected center, while pins still protect the snapped seed',()=>{
  const body=patches(),s=surfaceMirror(body,6)
  const head={canDetail:i=>i<6,mirrorVertex:s.vertex,mirrorPoint:s.point}
  const anchor=Float64Array.of(-.042,1.56,.1,-.044,1.56,.1,-.042,1.562,.1,
    .042,1.56,.1,.044,1.56,.1,.042,1.562,.1)
  const positions=Float64Array.from(anchor,x=>x*1000)
  const initial={1:[0,0,1]}
  const options={radius:3,strength:100,mirror:true,mode:'Restore'}
  const brush=(h,pins=new Set())=>relaxStroke({head:h,positions,anchor,triangles:body.triangles,
    initial,projection:new Matrix3(),pins},options)
  const snapped={...head,mirrorPoint:undefined}
  assert.ok(brush(head).dab(3).offsets[1][2]<brush(snapped).dab(3).offsets[1][2])
  assert.equal(brush(head,new Set([0])).dab(3),null)
  const paint=h=>smoothingStroke({anchor,head:h},{},{...options,mode:'Paint'})(3)
  assert.ok(paint(head)[1]>paint(snapped)[1])
})
