import test from 'node:test'
import assert from 'node:assert/strict'
import {createAccents} from '../../src/portrait/accents.js'
import {browStyle} from '../../src/portrait/brows.js'
import {lashTop} from '../../src/portrait/pigment.js'
import {applyFace,faceDocument,lookDefaults} from '../../src/precision/document.js'

// A flat synthetic lid. The upper lash line runs outward at eye height.
// Unused vertices rest at the origin, behind every cosmetic mask.
test('the liner wing leaves the outer corner as a rising line on both sides',()=>{
  const anchor=new Float32Array(24049*3)
  const put=(i,x,y)=>anchor.set([x*.001,1.6+y*.001,.095],3*i)
  lashTop.forEach((id,k)=>put(id,14+32*k/(lashTop.length-1),10))
  // On the wing, beside it, past its tip, and the same point on the other eye.
  const [on,beside,past,other]=[0,1,2,3]
  put(on,50,10.57+.5*4);put(beside,50,10.57+.5*4+6);put(past,59,10.57+.5*13);put(other,-50,10.57+.5*4)
  const accents=createAccents(anchor,{tint:new Float32Array(anchor.length).fill(1)})
  // No brow hair: its pigment would reach the same skin.
  const red=look=>{
    const options={faceFidelity:true,browDensity:0,...look}
    accents.update(options,false,browStyle(options,.5))
    return i=>accents.tint[3*i]
  }
  let at=red({})
  for(const i of [on,beside,past,other])assert.equal(at(i),1)
  // The liner itself stops at the corner.
  at=red({liner:100})
  assert.ok(at(on)>.95)
  at=red({linerWing:100})
  assert.ok(at(on)<.05)
  assert.equal(at(other),at(on))
  assert.ok(at(beside)>.99)
  assert.equal(at(past),1)
  at=red({linerWing:40})
  assert.ok(at(on)>.05&&at(on)<.25)
})

function syntheticLid(points=[],corner=46){
  const anchor=new Float32Array(24049*3)
  const put=(i,x,y,z=95)=>anchor.set([x*.001,1.6+y*.001,z*.001],3*i)
  lashTop.forEach((id,k)=>put(id,14+(corner-14)*k/(lashTop.length-1),10))
  for(const [i,x,y,z] of points)put(i,x,y,z)
  const pigment={tint:Float32Array.from(anchor,(_,i)=>.55+(i%11)*.037)}
  const accents=createAccents(anchor,pigment)
  const update=(look={},dirty=false)=>{
    const options={faceFidelity:true,browDensity:0,...look}
    return accents.update(options,dirty,browStyle(options,.5))
  }
  return {anchor,pigment,accents,update}
}

test('liner wing updates preserve source arrays and restore every pigment channel exactly',()=>{
  const {anchor,pigment,accents,update}=syntheticLid([[0,46,10.57],[1,50,12.57]])
  const originalAnchor=anchor.slice(),originalPigment=pigment.tint.slice(),tint=accents.tint

  assert.equal(update({linerWing:100}),true)
  const wingTint=tint.slice()
  assert.equal(accents.tint,tint)
  assert.notDeepEqual(wingTint,originalPigment)
  assert.deepEqual(anchor,originalAnchor)
  assert.deepEqual(pigment.tint,originalPigment)

  assert.equal(update({linerWing:100}),false)
  assert.deepEqual(tint,wingTint)
  assert.equal(update({linerWing:100},true),true)
  assert.deepEqual(tint,wingTint)
  assert.equal(update({linerWing:0}),true)
  assert.deepEqual(tint,originalPigment)
  assert.deepEqual(anchor,originalAnchor)
  assert.deepEqual(pigment.tint,originalPigment)

  // A deliberate upstream pigment edit must refresh this same tint buffer,
  // applying the wing to the new source rather than the previous dyed result.
  update({linerWing:100})
  pigment.tint[0]=.73
  const refreshedPigment=pigment.tint.slice()
  assert.equal(update({linerWing:100},true),true)
  assert.ok(Math.abs(tint[0]/refreshedPigment[0]-wingTint[0]/originalPigment[0])<1e-6)
  assert.deepEqual(tint.subarray(1),wingTint.subarray(1))
  assert.equal(update({linerWing:0}),true)
  assert.deepEqual(tint,refreshedPigment)
  assert.deepEqual(pigment.tint,refreshedPigment)
  assert.deepEqual(anchor,originalAnchor)
})

test('upper liner and wing compose independently at the outer corner',()=>{
  const {accents,update}=syntheticLid([[0,46,10.57]])
  const tint=accents.tint,point=()=>Array.from(tint.subarray(0,3)),base=point()
  update()
  const neutral=point()
  update({liner:70})
  const liner=point()
  update({linerWing:70})
  const wing=point()
  update({liner:70,linerWing:70})
  const combined=point()

  assert.deepEqual(neutral,base)
  for(let channel=0;channel<3;channel++){
    assert.ok(liner[channel]<neutral[channel])
    assert.ok(wing[channel]<neutral[channel])
    assert.ok(Math.abs(combined[channel]/neutral[channel]-(liner[channel]/neutral[channel])*(wing[channel]/neutral[channel]))<1e-6)
  }
})

test('wing tint is symmetric and leaves points rejected by the depth guard unchanged',()=>{
  const [right,left,lowDepth]=[0,1,2]
  const {accents,update}=syntheticLid([
    [right,50,12.57,95],[left,-50,12.57,95],
    [lowDepth,50,12.57,75]
  ])
  const tint=accents.tint,base=tint.slice()

  update({linerWing:100})
  assert.ok(tint[3*right]<base[3*right])
  for(let channel=0;channel<3;channel++){
    const leftScale=tint[3*left+channel]/base[3*left+channel]
    const rightScale=tint[3*right+channel]/base[3*right+channel]
    assert.ok(Math.abs(leftScale-rightScale)<1e-6)
  }
  assert.deepEqual(tint.subarray(3*lowDepth,3*lowDepth+3),base.subarray(3*lowDepth,3*lowDepth+3))
})

test('the outer surface guard rejects a point inside the projected stroke beyond x=63',()=>{
  // An intentionally wide synthetic outer corner ensures x=64 is still
  // inside the stroke's 12.5 mm support, not merely beyond its tip.
  const {accents,update}=syntheticLid([[0,62,13.57],[1,64,14.57]],56)
  const base=accents.tint.slice()
  update({linerWing:100})
  assert.ok(accents.tint[0]<base[0])
  assert.deepEqual(accents.tint.subarray(3,6),base.subarray(3,6))
})

test('face look serialization and application preserve head identity and default older looks to no wing',()=>{
  const head={anatomy:{left:{jawFlare:30}}},original=structuredClone(head)
  const old=faceDocument(head,{}),look=faceDocument(head,{linerWing:70})
  assert.equal(lookDefaults.linerWing,0)
  assert.equal(old.look.linerWing,0)
  assert.equal(look.look.linerWing,70)
  assert.deepEqual(old.head,look.head)
  const state={head:{},look:{}}
  applyFace(state,JSON.parse(JSON.stringify(look)))
  assert.equal(state.look.linerWing,70)
  const priorHead=structuredClone(state.head)
  delete old.look.linerWing // a look saved before the new control existed
  applyFace(state,JSON.parse(JSON.stringify(old)))
  assert.equal(state.look.linerWing,0)
  assert.deepEqual(state.head,priorHead)
  assert.deepEqual(head,original)
})
