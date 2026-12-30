import test from 'node:test'
import assert from 'node:assert/strict'
import {precisionNear} from '../../src/studio/optics.js'
test('distant perspective near plane keeps subject visible and separates layered depth',()=>{
 const old=.012,far=80,levels=2**24-1
 const encode=(near,z)=>Math.round(far/(far-near)*(1-near/z)*levels)
 for(const z of [5.8,10,15,20,30]){
  const nearest=z-2.0,near=precisionNear(old,far,nearest)
  assert.ok(near>=old&&near<nearest)
  // The actual garment shells have sub-mm separations at grazing angles.
  assert.ok(encode(near,z+.0005)>encode(near,z))
 }
 const z=20
 assert.equal(encode(old,z),encode(old,z+.0005))
})
test('close, explicit crop, unavailable bounds and authored near are preserved',()=>{
 assert.equal(precisionNear(.012,80,1),.012)
 assert.equal(precisionNear(.012,80,20,false),.012)
 assert.equal(precisionNear(.012,80,Infinity),.012)
 assert.ok(Math.abs(precisionNear(.5,80,3)-.6)<1e-12)
 assert.equal(precisionNear(1,80,3),1)
})
