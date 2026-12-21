import test from 'node:test'
import assert from 'node:assert/strict'
import {expressionMap,evaluateChannels} from '../../src/head/rig.js'
import {facialActions,performanceSettings,performanceControls,faceSample} from '../../src/head/performance.js'
import {cheekCorrective} from '../../src/head/smile.js'
import {shapeDifference} from '../../src/rig/pose-review.js'

const raw=['jawOpen','mouthCornerPullL','mouthCornerPullR','eyeCheekRaiseL','eyeCheekRaiseR',
  'eyeBlinkL','eyeBlinkR','mouthDimpleL','mouthDimpleR','browRaiseInL','browRaiseOuterL',
  'eyeLookLeftL','eyeLookLeftR','mouthLipsPurseUL','mouthLipsPurseUR']
const map=expressionMap({raw})
const read=(expression,rawExpression={})=>facialActions(raw,map({faceFidelity:true,expression,rawExpression}),expression.seal)

test('editing one side composes with bilateral values, preserves raw pins and leaves old projects unchanged',()=>{
  const head={expression:{smileL:.5,cheekLiftR:.45,browLiftL:1,seal:.43,dimpleR:.8}}
  assert.equal(map(head).some(Boolean),false)
  assert.equal(performanceSettings({head,look:{}}),head)
  assert.equal(performanceSettings({head:null,look:{faceFidelity:true}}),null)
  const settings=performanceSettings({head,look:{faceFidelity:true}})
  assert.equal(settings.faceFidelity,true)
  assert.equal('faceFidelity' in head,false)
  const actions=read(head.expression)
  assert.equal(actions.smileL,.5)
  assert.equal(actions.smileR,0)
  assert.equal(actions.browL,1)
  assert.equal(actions.browR,0)
  assert.equal(actions.seal,.43)
  assert.ok(actions.cheekR>.4)
  assert.ok(map(settings)[raw.indexOf('mouthDimpleR')]>.7)
  const pose=read({...head.expression,smile:.75,jawOpen:.25,blinkR:.5,purse:.25},{mouthCornerPullR:0})
  assert.equal(pose.smileL,1)
  assert.equal(pose.smileR,0)
  assert.equal(pose.blinkR,.5)
  assert.equal(pose.jawOpen,.25)
  assert.equal(pose.purse,.25)
  assert.ok(performanceControls.every(c=>c.id&&c.label&&c.group&&c.min===0&&c.max===1&&c.step>0))
})

test('joint-only calibration can omit pose-space rows. Half poses multiply only available controls',()=>{
  const offsets=new Uint16Array(809)
  offsets.fill(1,1);offsets.fill(2,264)
  const joints={raw,jointControlOffsets:offsets,jointChannels:[0,1],jointValues:[2,3]}
  const pose=map({expression:{jawOpen:.5,smile:.5}})
  const simple=evaluateChannels(joints,pose)
  assert.equal(simple[0],1)
  assert.equal(simple[1],0)
  const full={...joints,psdRows:[263,263],psdCols:[0,1],psdValues:[1,1]}
  const both=evaluateChannels(full,pose)
  assert.equal(both[0],1)
  assert.equal(both[1],.75)
  evaluateChannels(full,map({expression:{}}),both)
  assert.equal(both.some(Boolean),false)
})

test('missing or corrupt samples preserve authored pose. A complete zero sample means neutral',()=>{
  const original=Float32Array.of(.3,.6,.2)
  for(const sample of [undefined,null,new Float32Array(),Float32Array.of(1,NaN,1)]){
    assert.equal(faceSample(sample,original),null)
  }
  const neutral=new Float32Array(3)
  assert.equal(faceSample(neutral,original),neutral)
  assert.deepEqual(faceSample(Float32Array.of(1),original),Float32Array.of(1,.6,.2))
  assert.deepEqual(original,Float32Array.of(.3,.6,.2))
})

test('saved shape measurement distinguishes curved half poses from exact endpoints',()=>{
  const neutral=Float32Array.of(.1,0,0,0,0,0)
  const delta=Float32Array.of(.006,0,0,0,0,0)
  const mid=shapeDifference(neutral,Float32Array.of(.104,0,0,0,0,0),delta,.5)
  assert.ok(Math.abs(mid.peakMm-1)<1e-4)
  assert.ok(Math.abs(mid.rmsMm-Math.sqrt(.5))<1e-4)
  assert.equal(mid.vertex,0)
  assert.ok(shapeDifference(neutral,Float32Array.of(.106,0,0,0,0,0),delta,1).peakMm<1e-4)
})

test('cheek compression follows fitted proportions without moving the seam, eyes or opposite side',()=>{
  for(const width of [.021,.03]){
    const base=new Float32Array(3*13000)
    const mirror=new Uint16Array(13000)
    const set=(id,x,y,z)=>base.set([x,y,z],3*id)
    set(6135,width,1.53,.116)
    set(11424,.015,1.56,.119)
    set(5111,.032,1.58,.107)
    set(1,width+.008,1.55,.112)
    set(2,-width-.008,1.55,.112)
    set(3,width,1.6,.112)
    set(4,width,1.55,.041)
    const correct=cheekCorrective(base,mirror)
    const solve=expression=>correct(base.slice(),read(expression))
    assert.deepEqual(solve({}),base)
    const mid=solve({smileL:.5}),peak=solve({smileL:1}),combo=solve({smileL:1,cheekLiftL:.6})
    assert.ok(mid[4]>base[4]&&mid[4]<peak[4]&&peak[4]<combo[4])
    assert.ok(combo[4]-base[4]<.002)
    assert.deepEqual(combo.subarray(6),base.subarray(6))
    assert.deepEqual(solve({smileL:.5}),mid)
    assert.deepEqual(solve({}),base)
  }
})

test('diagnostics combine overlapping controls and compare against saved data, never a regenerated target',async()=>{
  const {compareRigPoses,combinedChannels}=await import('../../src/rig/pose-review.js')
  const head={
    rawControls:['smile','lift'],
    previewPose:()=>raw=>Float32Array.of(.01*raw[0]**2,.01*raw[1],0),
    previewJoints:()=>raw=>Float32Array.of(.01*raw[0],.01*raw[1],0)
  }
  const entries=[{name:'left',channels:{smile:1,lift:.4}},{name:'up',channels:{lift:.8}}]
  const saved=[{name:'left',delta:Float32Array.of(.01,.004,0)},{name:'up',delta:Float32Array.of(0,.008,0)}]
  assert.deepEqual(combinedChannels(entries),{smile:1,lift:1})
  const [half,full]=compareRigPoses(head,{},entries,saved)
  assert.ok(Math.abs(half.joints.peakMm-2.5)<1e-4)
  assert.ok(full.joints.peakMm<1e-4)
  assert.ok(Math.abs(full.shapes.peakMm-2)<1e-4)
  assert.equal(compareRigPoses(head,{},entries)[0].shapes,undefined)
  assert.throws(()=>compareRigPoses(head,{},entries,saved.slice(0,1)))
  assert.equal(entries[0].channels.lift,.4)
})
