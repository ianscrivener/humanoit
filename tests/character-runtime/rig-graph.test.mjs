import test from 'node:test'
import assert from 'node:assert/strict'
import {Euler,Matrix4,Quaternion,Vector3} from 'three'
import {fitRigGraph} from '../../scripts/character-runtime/rig-graph.mjs'
import {composeFaceBind} from '../../src/character/bind.js'
import {checkMotionField,motionField,writeRotation} from '../../src/head/rig-field.js'
import {faceTranslations} from '../../src/dna/face-bind.js'

const rad=Math.PI/180
function fixture(){
  const body={jointNames:['base']}
  const head={jointNames:['base','mount','pull','raise','tip','detail'],
    parents:Uint16Array.of(0,0,1,1,2,3),
    bindLocal:Float32Array.of(
      0,0,0, 0,0,0, 1,1,1,
      1,5,3, 10,0,40, 1,1,1,
      3,1,0, 20,0,-15, 1,1,1,
      2,1,0, -10,4,0, 1,1,1,
      1,0,0, 0,2,20, 1,1,1,
      1,0,0, 0,1,0, 1,1,1),
    jointControlOffsets:Uint32Array.of(0,4,8),
    jointChannels:Uint16Array.of(18,22,27,31,36,41,46,51),
    jointValues:Float32Array.of(.23,18,.5,-17,.7,3,-.2,.05),
    skinOffsets:Uint32Array.of(0,1,2,3),skinIds:Uint16Array.of(2,4,5),skinWeights:Float32Array.of(1,1,1),
    native:Float32Array.of(1,2,3,4,5,6,7,8,9)}
  composeFaceBind(head)
  head.fitJoints=head.bindOrigin.slice()
  const {result,summary}=fitRigGraph(head,body)
  composeFaceBind(result)
  return {head,body,result,summary}
}
function activate(db,amount){
  const out=new Float64Array(db.bindLocal.length)
  for(let i=0;i<amount.length;i++)
    for(let k=db.jointControlOffsets[i];k<db.jointControlOffsets[i+1];k++)out[db.jointChannels[k]]+=db.jointValues[k]*amount[i]
  return out
}
function world({bindLocal:b,parents},d){
  const matrices=[]
  const q=(v,i)=>new Quaternion().setFromEuler(new Euler(v[i+3]*rad,v[i+4]*rad,v[i+5]*rad,'ZYX'))
  for(let i=0;i<parents.length;i++){
    const j=i*9
    const v=new Vector3().fromArray(b,j).add(new Vector3().fromArray(d,j))
    const m=new Matrix4().compose(v,q(b,j).multiply(q(d,j)),new Vector3().fromArray(d,j+6).addScalar(1))
    matrices.push(i?m.premultiply(matrices[parents[i]]):m)
  }
  return matrices
}

test('motion follows a fitted driver despite a different physical parent',()=>{
  const {head,body,result,summary}=fixture()
  assert.deepEqual(head.parents,Uint16Array.of(0,0,1,1,2,3))
  assert.notEqual(result.parents[4],head.parents[4])
  assert.ok(summary.changed>0&&summary.peak<.00025)
  for(const [k,v] of Object.entries(fitRigGraph(head,body).result))assert.deepEqual(v,result[k])
  assert.equal(motionField(head),undefined)
  const solve=motionField(result),delta=new Float32Array(head.bindOrigin.length)
  for(const weights of [[1,0],[0,1],[.5,.25],[1,1],[0,0]]){
    const expected=world(head,activate(head,weights))
    const input=activate(result,weights),out=solve(delta,input).slice()
    const angles=input.map((x,i)=>i%9>=3&&i%9<6?x*rad:x)
    assert.deepEqual(solve(delta,angles,undefined,true),out)
    assert.deepEqual(solve(delta,input,input),out)
    if(!weights.some(Boolean))assert.ok(out.every(x=>x===0))
    for(const [i,m] of world(result,out).entries())
      for(let k=0;k<16;k++)assert.ok(Math.abs(m.elements[k]-expected[i].elements[k])<.00001)
  }
})

test('motion fields refuse invalid spans, influences and inheriting a scaled parent',()=>{
  const {result}=fixture()
  for(const [key,bad] of [['fieldOffsets',new Uint32Array(2)],['fieldIds',new Uint16Array(1)],
      ['fieldGains',result.fieldGains.map(()=>NaN)],['fieldIds',result.fieldIds.map(()=>100)]]){
    assert.throws(()=>checkMotionField({...result,[key]:bad}),/motion/)
  }
  const channels=Uint16Array.of(9*result.parents[4]+6)
  assert.throws(()=>checkMotionField({...result,jointChannels:channels}),/scaled/)
})

test('near-singular ZYX bind angles survive the local quaternion conversion',()=>{
  for(const y of [-90,-89.9999,89.9999,90]){
    const q=new Quaternion().setFromEuler(new Euler(.27,y*rad,.6,'ZYX')),out=[]
    writeRotation(out,0,q)
    const copy=new Quaternion().setFromEuler(new Euler(...out.map(v=>v*rad),'ZYX'))
    assert.ok(q.angleTo(copy)<1e-7)
  }
})

test('DNA neutral pivots use the template axes and reject mismatched rotations or locations',()=>{
  const {head,result}=fixture()
  const t={parents:head.parents,rotation:head.bindLocal.filter((_,i)=>i%9>=3&&i%9<6)}
  assert.deepEqual(faceTranslations(t,head),head.bindLocal.filter((_,i)=>i%9<3))
  assert.throws(()=>faceTranslations(t,result),/hierarchy|rotation/)
  const fit={...result,joints:result.bindOrigin,rigGraph:1}
  const projected=faceTranslations(t,fit),copy={parents:head.parents,bindLocal:head.bindLocal.slice()}
  for(let i=0;i<t.parents.length;i++)copy.bindLocal.set(projected.subarray(i*3,i*3+3),i*9)
  composeFaceBind(copy)
  assert.ok(copy.bindOrigin.every((x,i)=>Math.abs(x-fit.joints[i])<.00001))
  assert.throws(()=>faceTranslations(t,{...fit,rigGraph:2}),/Unknown/)
  assert.throws(()=>faceTranslations(t,{...fit,joints:fit.joints.map(v=>v+1)}),/pivot/)
  assert.throws(()=>faceTranslations({...t,rotation:t.rotation.map(v=>v+1)},fit),/rotation/)
  assert.throws(()=>faceTranslations(t,{...fit,parents:fit.parents.map((_,i)=>i)}),/parent/)
})
