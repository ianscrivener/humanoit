import test from 'node:test'
import assert from 'node:assert/strict'
import {fitHelpers} from '../../src/character/helper-fit.js'
import {createBind,surfaceCoordinate,updateHelpers} from '../../src/epic/bind.js'
import {installHelperFit} from '../../scripts/character-runtime/helper-fit.mjs'

function fixture(){
  return {vertexCount:3,
    jointNames:['root','limb_l','tip_l','limb_correctiveRoot_l','limb_twist_01_l','support_l','limb_twistCor_01_l'],
    parents:Int16Array.of(-1,0,1,1,1,3,4),
    jointBase:Float32Array.of(0,0,0, 0,100,0, 0,200,0, 0,100,0, 0,135,0, 100.02,100.01,0, 0,135,0),
    originJoints:Float32Array.of(0,0,0, 0,1,0, 0,2,0, 0,1,0, 0,1.352,0, 1,1,0, 0,1.352,0),
    base:Float32Array.of(100,100,0, 101,100,0, 100,101,0),
    triangles:Uint16Array.of(0,1,2)}
}
const profile={version:1,surfaceCount:1,dependentCount:3}
function legacy(){
  return {surface:[[0,5]],dependent:[[3,[[1,1]]],[4,[[1,.65],[2,.35]]],[6,[[1,.65],[2,.35]]]]}
}

test('body helpers are refitted from triangle and segment geometry without legacy rows',()=>{
  const b=fixture(),fit=fitHelpers(b,profile)
  const [[anchor,id]]=fit.surface
  assert.equal(id,5)
  assert.deepEqual(anchor.slice(0,3),[0,1,2])
  assert.ok(anchor[3]>0&&anchor[4]>0&&anchor[3]+anchor[4]<1)
  const p=Float64Array.from(b.base),joints=Float64Array.from(b.originJoints,x=>100*x)
  const ref=joints.slice()
  updateHelpers(legacy(),p,ref)
  updateHelpers(fit,p,joints)
  assert.ok(joints.every((v,i)=>Math.abs(v-ref[i])<.00002))
  assert.ok(joints[10]>ref[10]&&joints[13]>ref[13])
  assert.equal(joints[13],joints[19])
  assert.equal(joints[15],surfaceCoordinate(p,anchor,0))
  assert.equal(surfaceCoordinate(p,0,0),100)
  p[3]+=2
  const next=joints.slice()
  updateHelpers(fit,p,next)
  assert.ok(next[15]>joints[15])
  const bind=createBind({...b,...fit})
  bind(p,next)
  const again=next.slice()
  bind(p,again)
  assert.deepEqual(again,next)
})

test('the body converter drops both old lists, preserves source arrays and validates its compatibility check',()=>{
  const b=fixture(),old=legacy()
  const assets=new Map([['model.json',Buffer.from(JSON.stringify({body:old}))]])
  assert.deepEqual(installHelperFit({body:{...b,...old},assets}),profile)
  assert.deepEqual(JSON.parse(assets.get('model.json')).body,{helperFit:profile})
  assert.deepEqual(old,legacy())
  assert.throws(()=>installHelperFit({body:b,assets}),/legacy/)
  old.surface[0][0]=1
  const stale=Buffer.from(JSON.stringify({body:old}))
  assets.set('model.json',stale)
  assert.throws(()=>installHelperFit({body:b,assets}),/patch/)
  assert.equal(assets.get('model.json'),stale)
})

test('stale, ambiguous or malformed helper inputs fail before binding',()=>{
  const b=fixture()
  assert.throws(()=>fitHelpers({...b,...legacy()},profile),/calibration/)
  assert.throws(()=>fitHelpers(b,{...profile,version:2}),/calibration/)
  assert.throws(()=>fitHelpers(b,{...profile,surfaceCount:2}),/number/)
  assert.throws(()=>fitHelpers({...b,triangles:Uint16Array.of(0,0,2)},profile),/triangle/)
  assert.throws(()=>fitHelpers({...b,parents:b.parents.map((_,i)=>i)},profile),/calibration/)
  const originJoints=b.originJoints.slice()
  originJoints[13]=20
  assert.throws(()=>fitHelpers({...b,originJoints},profile),/projection/)
})
