import test from 'node:test'
import assert from 'node:assert/strict'
import {measureRelief,reliefCLI} from '../../scripts/precision/normal-detail/relief.mjs'
import {MeshBVH} from 'three-mesh-bvh'
import {meshOf} from '../../src/precision/solve/head-parts.js'
import {classifyScan} from '../../src/precision/solve/wrap-target.js'

// Two elongated, opposite relief features in a flat sheet. A second
// layer .45 mm behind the first simulates an ambiguous visible surface.
function sheet({factor=1,cut=false,extra=false}={}){
  const p=[],t=[],regions=[],mask=[],count=65
  for(const d of extra?[0,-.45]:[0])for(let y=0;y<count;y++)for(let x=0;x<count;x++){
    const u=(x-32)*.5,v=(y-32)*.5,i=p.length/3
    const z=Math.exp(-((u+6)**2)/3.61)-Math.exp(-((u-6)**2)/3.61)
    p.push(u,v,d+factor*1.5*z)
    mask.push(cut&&u>0?0:1)
    if(x&&y){
      t.push(i-count-1,i-count,i,i-count-1,i,i-1)
      regions.push(u<0?'Left':'Right',u<0?'Left':'Right')
    }
  }
  const positions=Float32Array.from(p),outer=Uint32Array.from(t)
  const parts={outer,regions,hidden:new Uint8Array(regions.length)}
  return {positions,parts,mask:Float32Array.from(mask)}
}
function target(extra=false){
  const {positions,parts}=sheet({extra})
  return new MeshBVH(meshOf(positions,parts.outer))
}

const original=sheet(),bvh=target(),scan=classifyScan(bvh)
const compare=(factor,params={})=>measureRelief({...sheet({factor}),bvh,scan,baselinePositions:original.positions,...params})

test('identical surfaces preserve registered concave and convex relief',()=>{
  const report=compare(1)
  assert.ok(report.views.length>2)
  assert.ok(report.ridges.matched>2&&report.hollows.matched>2)
  assert.equal(report.overall.retained,1)
  assert.equal(report.overall.missing,0)
  assert.equal(report.overall.meanProfileRmsMm,0)
  assert.equal(report.overall.meanAngleDeg,0)
  assert.equal(report.overall.common.samples,report.overall.matched)
  assert.equal(report.eligible,report.overall.samples+report.rejected+report.duplicates)
  assert.equal(report.worst.length,0)
})

test('paired shape measurements distinguish attenuation, loss, overshoot and sign reversal',()=>{
  const half=compare(.5)
  assert.ok(Math.abs(half.overall.retained-.5)<.08)
  assert.deepEqual(half,compare(.5))
  assert.equal(half.overall.common.before,1)
  const flat=compare(0),opposite=compare(-1)
  assert.equal(half.overall.samples,flat.overall.samples)
  assert.equal(flat.overall.samples,opposite.overall.samples)
  assert.equal(flat.overall.retained,0)
  assert.equal(flat.overall.lost,flat.overall.matched)
  assert.equal(flat.overall.reversed,0)
  assert.ok(opposite.overall.reversed>0)
  assert.equal(opposite.overall.reversed,opposite.overall.matched)
  assert.equal(opposite.overall.retained,0)
  assert.ok(compare(1.45).overall.overshot>0)
  const [worst]=opposite.worst
  assert.equal(worst.kind,'reversed')
  assert.ok(worst.measuredMm*worst.expectedMm<0)
  assert.ok(worst.pointMm.every(Number.isFinite))
  assert.ok(worst.triangle.every(Number.isInteger))
  for(const [i,a] of opposite.worst.entries())for(const b of opposite.worst.slice(i+1)){
    assert.ok(a.reviewGapMm>=b.reviewGapMm)
    assert.ok(Math.hypot(...a.pointMm.map((x,k)=>x-b.pointMm[k]))>=opposite.spacingMm-.001)
  }
})

test('protected skin, layered scans and missing coverage never become successful matches',()=>{
  const clipped=measureRelief({...sheet({cut:true}),bvh})
  assert.deepEqual(Object.keys(clipped.regions),['Left'])
  assert.equal(clipped.overall.retained,1)
  const ambiguous=measureRelief({...original,bvh:target(true)})
  assert.ok(ambiguous.rejected>0)
  assert.equal(ambiguous.overall.samples,0)
  assert.equal(ambiguous.overall.retained,null)
  const missing=compare(1,{positions:original.positions.map((v,i)=>i%3===0?v+150:v)})
  assert.ok(missing.overall.samples>0)
  assert.equal(missing.overall.samples,missing.overall.missing)
  assert.equal(missing.overall.retained,0)
  assert.equal(missing.overall.matchedRetention,null)
  assert.equal(missing.overall.common.samples,0)
  assert.equal(missing.worst[0].kind,'missing')
  assert.equal(missing.worst[0].errorMm,null)
  assert.ok(missing.worst[0].reviewGapMm>0)
})

test('invalid registration arguments, mismatched classifications and bad geometry fail early',async()=>{
  assert.throws(()=>compare(1,{positions:[NaN]}),/positions/)
  assert.throws(()=>compare(1,{parts:{}}),/topology/)
  assert.throws(()=>compare(1,{bvh:target()}),/classification/)
  await assert.rejects(reliefCLI(['project.humanoit','scan.glb','--out','somewhere']),/registration/)
})
