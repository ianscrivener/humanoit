import test from 'node:test'
import assert from 'node:assert/strict'
import {installScanFit,scanResolution} from '../../scripts/character-runtime/scan-fit.mjs'

function fixture(scale=2){
  // Two triangles connected by a pair of mixed faces.
  const base=Float32Array.of(0,1,0, 1,1,0, 1,2,0, 0,0,0, 1,0,0, 1,-1,0)
  const triangles=Uint32Array.of(0,1,2, 1,0,3, 3,4,1, 3,5,4)
  const body={vertexCount:6,base,triangles,originMesh:Float32Array.from(base,v=>v*scale/100),
    regionNames:['hand'],masks:Uint8Array.of(0,0,0,0,255,255)}
  const pipelines={combined:[
    {kind:2,slot:2,mask:-1},
    {kind:0,name:'finger_foot',mask:4,settings:{iterations:4,icp:33,icpEnd:33,icpCurve:2,normalCompat:.75,regPose:3,regLocal:1}},
    {kind:1,settings:{iterations:5,modelRegularization:12,lmDamping:.125,landmark2D:.25}},
    {kind:3,seamIterations:4,seamRings:7,seamLockSide:2,seamLaplacian:1.25},
    {kind:4,settings:{iterations:2,keypoint:0,vertexWeight:1,icpTol:4.5,laplacian:.75,bending:0}}
  ]}
  const spec={body:{headCount:3},scan:{pipelines}}
  return {body,assets:new Map([['model.json',Buffer.from(JSON.stringify(spec))]]),stages:pipelines.combined}
}
const stages=model=>JSON.parse(model.assets.get('model.json')).scan.pipelines.combined

test('automatic schedules follow fitted edge spacing at worker precision with fixed endpoints and iterations',()=>{
  const model=fixture()
  const {combined,neck,face,handsFeet}=scanResolution(model.body,3)
  for(const ratio of [combined,neck,face,handsFeet])assert.ok(Math.abs(ratio-2)<1e-6)
  const report=installScanFit(model)
  assert.equal(report.settings,3)
  assert.equal(report.seams,1)
  assert.equal(report.changed,10)
  assert.ok(report.peakRelative<=2**-23)
  const [align,hand,head,seam,refine]=stages(model)
  assert.deepEqual(align,model.stages[0])
  assert.equal(hand.mask,4)
  assert.equal(hand.settings.iterations,4)
  assert.equal(hand.settings.icpCurve,2)
  assert.equal(hand.settings.icp,hand.settings.icpEnd)
  assert.equal(hand.settings.regLocal,1)
  assert.ok(Math.fround(hand.settings.icp)<33&&hand.settings.normalCompat<.75&&hand.settings.regPose>3)
  assert.ok(head.settings.modelRegularization>12&&head.settings.lmDamping>.125&&head.settings.landmark2D<.25)
  assert.ok(seam.seamLaplacian>1.25)
  assert.deepEqual({...seam,seamLaplacian:1.25},model.stages[3])
  assert.equal(refine.settings.bending,0)
  assert.equal(refine.settings.vertexWeight,1)
  assert.equal(refine.settings.keypoint,0)
  assert.ok(refine.settings.icpTol>4.5)
  assert.throws(()=>installScanFit(model),/uncalibrated/)
  const smaller=fixture(.8)
  installScanFit(smaller)
  assert.ok(stages(smaller)[1].settings.icp>33)
  assert.ok(stages(smaller)[3].seamLaplacian<1.25)
})

test('invalid scan geometry fails before rewriting any private schedule',()=>{
  const model=fixture(),original=model.assets.get('model.json')
  model.body.triangles[0]=100
  assert.throws(()=>installScanFit(model),/Invalid scan edge/)
  assert.equal(model.assets.get('model.json'),original)
  model.body.triangles[0]=0
  model.body.originMesh.fill(0)
  assert.throws(()=>installScanFit(model),/schedule support/)
  assert.equal(model.assets.get('model.json'),original)
})
