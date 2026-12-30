import test from 'node:test'
import assert from 'node:assert/strict'
import {fitPoseAxes,installPoseResponse} from '../../scripts/character-runtime/pose-response.mjs'
import {motionNetwork} from '../../src/character/isolated.js'
import {readArray} from '../../src/character/arrays.js'
import {predict} from '../../src/character/student.js'
import {twistJoints} from '../../src/character/anatomy.js'

function fixture(){
  const jointNames=['root'],parents=[-1],positions=[0,0,0]
  for(const side of ['_l','_r'])for(const [a,b,c] of [['upperarm','lowerarm','hand'],['thigh','calf','foot']]){
    const start=jointNames.length
    const joint=(name,parent,t)=>{
      jointNames.push(name+side)
      parents.push(parent)
      positions.push(side==='_l'?t:-t,t*.4,t*.6)
    }
    joint(a,0,1);joint(b,start,3);joint(c,start+1,4)
    for(const [i,name] of [a,b].entries()){
      joint(name+'_correctiveRoot',start+i,1+2*i)
      joint(name+'_twist_01',start+i,i?3.7:1.7)
      joint(name+'_twist_02',start+i,i?3.3:2.3)
    }
  }
  const body={jointNames,parents,originJoints:Float32Array.from(positions),
    jointRotation:Float32Array.from({length:4*jointNames.length},(_,i)=>Number(i%4===3))}
  const starts=Uint32Array.from({length:9*jointNames.length+1},(_,i)=>Math.max(0,Math.min(18,i-9)))
  const inputs=Uint16Array.from({length:18},(_,i)=>i+1)
  const blocks=[Buffer.alloc(8,23)]
  let offset=8
  function push(type,a){
    const ref=[type,offset,a.length],extra=(8-a.byteLength%8)%8
    blocks.push(Buffer.from(a.buffer),Buffer.alloc(extra))
    offset+=a.byteLength+extra
    return ref
  }
  const layer={group:'pose',cols:16,rows:18,rank:16,offset:0,float:true,wide:false}
  const spec={rigVariation:{version:1},body:{jointNames},
    pose:{starts:push('u4',starts),inputs:push('u2',inputs),student:[layer]},
    skinning:{starts:push('u4',Uint32Array.of(0,1)),inputs:push('u2',Uint16Array.of(2))},
    definition:push('f4',Float32Array.of(.75))}
  const student=Float32Array.from({length:16*(16+18)},(_,k)=>k<256?Number(k%17===0):Math.sin(k)/100)
  const assets=new Map([['model.json',Buffer.from(JSON.stringify(spec))],
    ['calibration.bin',Buffer.concat(blocks)],['pose.student',Buffer.from(student.buffer)]])
  return {assets,body}
}

function decode({assets}){
  return motionNetwork('pose',JSON.parse(assets.get('model.json')),assets.get('calibration.bin'),assets.get('pose.student'))
}

test('private motion fitting preserves entire routes and fills only missing axes of their own vector',()=>{
  const model=fixture(),before=decode(model),saved=structuredClone(model.body)
  const prior=Buffer.from(model.assets.get('calibration.bin'))
  const stats=installPoseResponse(model),after=decode(model)
  assert.deepEqual(model.body,saved)
  assert.equal(stats.original,18)
  assert.equal(stats.added,36)
  assert.ok(stats.peak>0&&stats.peak<1e-6)
  assert.equal(stats.helpers,24)
  const spec=JSON.parse(model.assets.get('model.json')),bytes=model.assets.get('calibration.bin')
  assert.deepEqual(prior.subarray(0,8),bytes.subarray(0,8))
  assert.deepEqual(readArray(bytes,spec.skinning.starts),Uint32Array.of(0,1))
  assert.deepEqual(readArray(bytes,spec.skinning.inputs),Uint16Array.of(2))
  assert.deepEqual(readArray(bytes,spec.definition),Float32Array.of(.75))
  assert.deepEqual(after.twists,twistJoints(model.body.jointNames,spec.pose.distribution))
  for(const [j,rules] of Object.entries(before.twists))for(const [type,[ids,prior]] of Object.entries(rules)){
    const [joints,actual]=after.twists[j][type]
    assert.deepEqual(joints,ids)
    for(const [i,value] of actual.entries())assert.ok(value!==prior[i]&&Math.abs(value-prior[i])<2e-6)
  }
  const x=Float64Array.from({length:16},(_,i)=>Math.cos(i))
  const old=predict(before.predictor,x,new Float64Array(before.count))
  const current=predict(after.predictor,x,new Float64Array(after.count))
  for(const [j,row] of after.rows.entries()){
    const i=before.columns.indexOf(after.columns[j])
    assert.ok(i>=0)
    assert.equal(Math.floor(row/3),Math.floor(before.rows[i]/3))
    if(row===before.rows[i]){
      for(let c=0;c<16;c++)assert.notEqual(after.basis[16*j+c],before.basis[16*i+c])
      assert.ok(Math.abs(old[i]-current[j])<1e-6)
    }else assert.ok(current[j]&&Math.abs(current[j])<1e-6)
  }
  assert.throws(()=>installPoseResponse(model),/fitted body rig/)
})

test('a rotated local frame changes the fitted axial response deterministically',()=>{
  const model=fixture(),pose=decode(model)
  const a=fitPoseAxes(model.body,pose)
  assert.deepEqual(fitPoseAxes(model.body,pose),a)
  model.body.jointRotation.set([0,0,.6,.8],4)
  const b=fitPoseAxes(model.body,pose)
  assert.deepEqual(a.inputs,b.inputs)
  assert.notDeepEqual(a.weights,b.weights)
})

test('an unpaired shoulder channel cannot gain a new mirror through axis expansion',()=>{
  const model=fixture(),pose=decode(model)
  const arm=model.body.jointNames.indexOf('upperarm_l')
  pose.drivers=[[arm,1,.01,1,0,[0,1,2],[]]]
  const {inputs}=fitPoseAxes(model.body,pose)
  for(const c of [1,2])assert.equal(inputs.filter(v=>v===c).length,1)
  assert.equal(inputs.filter(v=>v===3).length,3)
})

test('incomplete, unknown or unordered helper weights fail closed while legacy profiles still load',()=>{
  const model=fixture(),before=decode(model)
  installPoseResponse(model)
  const {distribution}=JSON.parse(model.assets.get('model.json')).pose
  const names=model.body.jointNames
  assert.deepEqual(twistJoints(names),before.twists)
  for(const mutate of [
    d=>d.version++,d=>delete d.weights.upperarm_twist_01_l,d=>d.weights.unused=.4,
    d=>d.weights.calf_twist_02_r=-1,d=>d.weights.lowerarm_correctiveRoot_r=NaN,
    d=>d.weights.thigh_twist_02_l=d.weights.thigh_twist_01_l
  ]){
    const invalid=structuredClone(distribution)
    mutate(invalid)
    assert.throws(()=>twistJoints(names,invalid),/twist/)
  }
})

test('invalid frames, repeated routes and collapsed limbs leave private bytes untouched',()=>{
  const model=fixture(),pose=decode(model)
  const duplicate=structuredClone(pose)
  duplicate.rows[1]=duplicate.rows[0];duplicate.columns[1]=duplicate.columns[0]
  assert.throws(()=>fitPoseAxes(model.body,duplicate),/Duplicate/)
  model.body.parents[1]=1
  assert.throws(()=>fitPoseAxes(model.body,pose),/parent/)
  model.body.parents[1]=0
  model.body.originJoints.copyWithin(9,6,9)
  const prior=new Map(model.assets)
  assert.throws(()=>installPoseResponse(model),/Collapsed limb/)
  for(const [key,value] of prior)assert.strictEqual(model.assets.get(key),value)
})
