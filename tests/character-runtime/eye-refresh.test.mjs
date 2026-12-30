import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {refitGlobe} from '../../scripts/character-runtime/eye-surface.mjs'
import {fitPupilResponse,pupilInfluence} from '../../scripts/character-runtime/eye-refresh.mjs'
import {migrateFaceParts,shiftEye} from '../../src/head/eye-migration.js'
import {writeScanFace,importScanFace} from '../../src/state/scan-face.js'
import {EYE,HEAD,JOINTS,TEETH} from '../../src/head/archive.js'

// Tilted synthetic ellipsoid with a tiny high-frequency perturbation.
// Neither the index sequence nor the pole locations are fixed.
function globe(noise=.0001){
  const xyz=new Float32Array(3*EYE),indices=[],axis=new Vector3(1,-1,0).normalize()
  const index=(r,c)=>(17*(r===0?0:r===25?769:1+32*(r-1)+c%32)+12)%EYE
  for(let r=0;r<=25;r++)for(let c=0;c<32;c++){
    const t=Math.PI*r/25,a=Math.PI*c/16
    const radius=Math.sin(t)*(1.2+noise*Math.cos(9*a))
    const id=index(r,c)
    new Vector3(radius*Math.cos(a),radius*Math.sin(a),1.25*Math.cos(t))
      .applyAxisAngle(axis,.06).add(new Vector3(3,140,2)).toArray(xyz,3*id)
    if(r<25){
      if(r>0)indices.push(id,index(r+1,c),index(r,c+1))
      if(r<24)indices.push(index(r,c+1),index(r+1,c),index(r+1,c+1))
    }
  }
  return {xyz,tri:Uint16Array.from(indices)}
}

test('globe fit preserves addresses, centroid, winding and the 0.01 mm limit',()=>{
  const {xyz,tri}=globe(),source=xyz.slice()
  const result=refitGlobe(xyz,tri),{positions,delta,triangles,rings,peak}=result
  assert.deepEqual(result,refitGlobe(xyz,tri))
  assert.deepEqual(xyz,source)
  assert.deepEqual(shiftEye(xyz,delta),positions)
  assert.equal(rings.length,EYE)
  assert.equal(new Set(rings).size,EYE)
  assert.ok(peak>0&&peak<.01)
  assert.notDeepEqual(tri,triangles)
  const center=new Vector3(),p=i=>new Vector3().fromArray(positions,3*i)
  for(let i=0;i<EYE;i++)center.addScaledVector(new Vector3().fromArray(delta,3*i),1/EYE)
  assert.ok(center.length()<1e-6)
  const edges=new Set()
  for(let i=0;i<triangles.length;i+=3){
    const ids=triangles.slice(i,i+3),a=p(ids[0]),b=p(ids[1]),c=p(ids[2])
    const normal=b.sub(a).cross(c.sub(a))
    assert.ok(normal.dot(a.sub(new Vector3(3,140,2)))>0)
    for(let j=0;j<3;j++){
      const key=ids[j]*EYE+ids[(j+1)%3]
      assert.ok(!edges.has(key))
      edges.add(key)
    }
  }
  for(const k of edges)assert.ok(edges.has(k%EYE*EYE+Math.floor(k/EYE)))
  assert.equal(EYE-edges.size/2+triangles.length/3,2)
})

test('reject a damaged or over-tolerance input instead of silently changing the eye',()=>{
  const {xyz,tri}=globe(.005)
  assert.throws(()=>refitGlobe(xyz,tri),/exceeded/)
  assert.throws(()=>refitGlobe(xyz,tri.slice(3)),/calibration/)
  assert.throws(()=>refitGlobe(xyz,tri.slice().fill(0,0,3)),/calibration/)
  assert.throws(()=>shiftEye(xyz,xyz.slice().fill(NaN,0,1)),/coordinates/)
  assert.throws(()=>shiftEye(xyz,xyz.slice(1)),/attachment/)
})

test('pupil falloff is bounded, decreases and ends before the sclera',()=>{
  const values=Array.from({length:26},(_,i)=>pupilInfluence(i))
  assert.ok(values[0]>0&&values[0]<1)
  assert.ok(values.every((w,i)=>w>=0&&(!i||values[i-1]>=w)))
  assert.equal(values.filter(Boolean).length,7)
})

test('fitted pupil control preserves individual dilation within one thousandth',()=>{
  const source=[.85,.71,.61,.32,.21,.085,.013]
  const rings=Array.from({length:EYE},(_,i)=>i)
  const head={skinIds:new Uint16Array(EYE).fill(1),skinOffsets:Uint32Array.from({length:EYE+1},(_,i)=>i),
    skinWeights:Float32Array.from(rings,i=>source[Math.ceil(i/32)]??0)}
  const fitted=fitPupilResponse(head,0,1,rings)
  assert.ok(fitted.every((v,i)=>Math.abs(v-(source[i]??0))<.001))
  assert.notEqual(fitted[2],source[2])
  head.skinWeights[400]=.7
  assert.throws(()=>fitPupilResponse(head,0,1,rings),/calibration/)
})

test('legacy attachments keep their individual edits, newer HFITs skip completed conversions',async()=>{
  const {xyz,tri}=globe(),{delta}=refitGlobe(xyz,tri)
  const eyeLeft=xyz.slice(),eyeRight=xyz.slice()
  eyeLeft[37]+=.05;eyeRight[58]-=.04
  const snapshot={head:new Float32Array(HEAD*3),joints:new Float32Array(JOINTS*3),
    teeth:new Float32Array(TEETH*3),eyeLeft,eyeRight}
  const calls=[]
  let latest
  const head={migrateEye(slot,v){calls.push(slot);return shiftEye(v,delta)},
    migrateLashes(v){calls.push('lashes');return v.slice()},
    migrateDental(v){calls.push('teeth');return v.slice()},
    registerNeutral(id,fit){latest=fit;return id}}
  const legacy=await migrateFaceParts(head,{...snapshot,eyelashes:new Float32Array(6)})
  assert.deepEqual(calls.splice(0),['teeth','eyeLeft','eyeRight','lashes'])
  for(const key of ['eyeLeft','eyeRight'])assert.deepEqual(legacy[key],shiftEye(snapshot[key],delta))
  for(const version of [1,2,3]){
    const bytes=writeScanFace(version===3?legacy:snapshot,version>1,version===3)
    assert.equal(bytes[4],version)
    await importScanFace({head},bytes)
    assert.deepEqual(calls.splice(0),version===1?['teeth','eyeLeft','eyeRight']:version===2?['eyeLeft','eyeRight']:[])
    for(const key of ['eyeLeft','eyeRight'])assert.deepEqual(latest[key],legacy[key])
    if(version===3)await assert.rejects(importScanFace({head:{...head,migrateEye:null}},bytes),/attachment/)
  }
})
