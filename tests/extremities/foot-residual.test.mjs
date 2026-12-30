import test from 'node:test'
import assert from 'node:assert/strict'
import {applyFootResidual,footResidualRevision,installFootResidual} from '../../src/extremities/foot-residual.js'
import {encodeResidual} from '../../scripts/fit-foot-residual.mjs'

// Synthetic strips on the shin and foot, facing +Z with a 100 mm ankle to
// ball span. None of the fixtures or expected values come from the study.
function fixture(){
  const body={
    anchor:new Float32Array([.1,.02,.1, .1,.16,.05, .1,.23,0, -.1,.03,.1, -.1,.16,.05, -.1,.23,0]),
    triangles:new Uint16Array([0,1,2,3,4,5]),
    jointNames:['foot_l','ball_l','foot_r','ball_r']
  }
  const positions=body.anchor.slice(),joints=new Float32Array([.1,.07,0, .1,.01,.1, -.1,.07,0, -.1,.01,.1])
  const targets={
    left:new Map([[0,[.103,.021,.102]],[1,[.103,.161,.052]],[2,[.103,.231,.002]]]),
    right:new Map([[3,[-.103,.032,.104]],[4,[-.103,.161,.052]],[5,[-.103,.231,.002]]])
  }
  const bytes=encodeResidual(body,{positions,joints},targets)
  return {body,positions,joints,bytes}
}
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-7,actual+' vs '+expected)
test.afterEach(()=>installFootResidual(null))

test('a local fit is opt-in, isolated and fades smoothly to an unchanged shin',()=>{
  const {body,positions,joints,bytes}=fixture()
  applyFootResidual(body,1,100,positions,joints)
  assert.deepEqual(positions,body.anchor)
  const rev=footResidualRevision
  installFootResidual(bytes)
  assert.notEqual(footResidualRevision,rev)
  applyFootResidual(body,1,0,positions,joints)
  assert.deepEqual(positions,body.anchor)
  applyFootResidual(body,1,100,positions,joints)
  near(positions[0],.103)
  near(positions[1],.021)
  near(positions[2],.102)
  assert.ok(positions[3]>.1&&positions[3]<.103)
  assert.deepEqual(positions.slice(6),body.anchor.slice(6))
  applyFootResidual(body,-1,50,positions,joints)
  near(positions[9],-.1015)
  near(positions[10],.031)
  near(positions[11],.102)
})

test('on a larger rotated character, offsets follow the new span and axis without erasing edits',()=>{
  const {body,positions,joints,bytes}=fixture()
  installFootResidual(bytes)
  joints[3]=.3;joints[5]=0
  positions[0]+=.005
  applyFootResidual(body,1,100,positions,joints)
  near(positions[0],.105+2*.002)
  near(positions[1],.020+2*.001)
  near(positions[2],.100-2*.003)
})

test('reject invalid streams atomically and skip incompatible geometry',()=>{
  const {body,positions,joints,bytes}=fixture()
  installFootResidual(bytes)
  const rev=footResidualRevision
  assert.throws(()=>installFootResidual(bytes.slice(0,-1)),/Invalid/)
  const broken=bytes.slice()
  new DataView(broken).setFloat32(20,NaN,true)
  assert.throws(()=>installFootResidual(broken),/Invalid/)
  assert.equal(footResidualRevision,rev)
  applyFootResidual({...body,triangles:body.triangles.slice().reverse()},1,100,positions,joints)
  assert.deepEqual(positions,body.anchor)
  const outOfRange=bytes.slice()
  new DataView(outOfRange).setUint32(32,200,true)
  installFootResidual(outOfRange)
  applyFootResidual(body,1,100,positions,joints)
  assert.deepEqual(positions,body.anchor)
})

test('an alternate rest shape keeps its ankle, length and edited toe while the ball registers to the fitted span',()=>{
  const {body,positions,joints}=fixture()
  body.anchor[4]=.05
  positions.set(body.anchor)
  body.jointBase=Float32Array.from(joints,x=>x*100)
  const targets={
    left:new Map([[0,[.1,.02,.1]],[1,[.1,.05,.05]]]),
    right:new Map([[3,[-.1,.03,.1]]])
  }
  installFootResidual(encodeResidual(body,{positions,joints},targets))
  const rest={positions:positions.slice(),joints:joints.slice()}
  // Move the ankle by 1 cm. The target is 20% longer, with a wider toe.
  rest.joints[0]=.11
  rest.joints[3]=.11
  rest.joints[5]=.11
  rest.positions[0]=.115
  rest.positions[2]=.11
  positions.set(rest.positions)
  positions[2]+=.002
  joints.set(rest.joints)
  assert.ok(applyFootResidual(body,1,100,positions,joints,rest))
  near(positions[0],.11)
  near(positions[2],.112)
  near(positions[5],.05)
  near(joints[5],.11)
  assert.deepEqual(joints.slice(0,3),rest.joints.slice(0,3))
})

test('a fitted surface keeps welded residuals through chart migration and rejects stale welds',()=>{
  const {body,positions,joints,bytes}=fixture()
  const triangles=Uint16Array.of(3,4,5,0,1,2)
  const chartSource={indices:body.triangles,triangles:body.triangles}
  const fitted={...body,surfaceFlow:2,triangles,indices:triangles,baseIndex:Uint16Array.of(0,1,2,3,4,5),chartSource}
  installFootResidual(bytes)
  const stale={...fitted,baseIndex:Uint16Array.of(1,0,2,3,4,5)}
  assert.equal(applyFootResidual(stale,1,100,positions,joints),undefined)
  assert.deepEqual(positions,body.anchor)
  assert.equal(applyFootResidual(fitted,1,100,positions,joints),true)
  near(positions[0],.103)
  assert.deepEqual(positions.slice(9),body.anchor.slice(9))
})
