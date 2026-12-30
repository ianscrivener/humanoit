import test from 'node:test'
import assert from 'node:assert/strict'
import {refitExpression,installExpressionRefit} from '../../scripts/character-runtime/expression-refit.mjs'
import {evaluateChannels} from '../../src/head/rig.js'
import {readArray} from '../../src/character/arrays.js'

// Fictional asymmetric pair with a shared hinge. The last control
// cancels the pair's x motion when both raw controls are active.
function fixture(){
  const offsets=new Uint32Array(809)
  offsets.fill(6,1,2)
  offsets.fill(7,2,264)
  offsets.fill(9,264)
  return {
    jointNames:['hinge','FACIAL_L_Tip','FACIAL_R_Tip'],
    parents:new Uint16Array([0,0,0]),
    bindOrigin:new Float32Array([0,0,0,-1,0,0,1,0,0]),
    native:new Float32Array([-2,0,0,3,0,0]),
    skinOffsets:new Uint32Array([0,1,2]),skinIds:new Uint16Array([1,2]),skinWeights:new Float32Array([1,1]),
    jointControlOffsets:offsets,
    jointChannels:new Uint16Array([9,18,12,21,15,16,3,9,18]),
    jointValues:new Float32Array([.125,-.125,40,-40,.25,0,20,-.125,.125]),
    psdRows:[263,263],psdCols:[0,1],psdValues:[1,1]
  }
}

test('expression gains preserve symmetry, zero, sign, neutral and corrective cancellation',()=>{
  const head=fixture(),copy=structuredClone(head)
  const result=refitExpression(head),{values,summary}=result
  assert.deepEqual(result,refitExpression(head))
  assert.deepEqual(head,copy)
  assert.equal(summary.changed,8)
  assert.equal(summary.groups,2)
  assert.ok(summary.maxRelative>0&&summary.maxRelative<=4.1e-6)
  assert.equal(values[5],0)
  assert.equal(values[0],-values[1])
  assert.equal(values[2],-values[3])
  for(const [i,x] of values.entries())assert.equal(Math.sign(x),Math.sign(head.jointValues[i]))
  const db={...head,jointValues:values},raw=new Float32Array(263)
  assert.ok(evaluateChannels(db,raw).every(x=>x===0))
  raw[0]=1
  assert.equal(evaluateChannels(db,raw)[9],values[0])
  raw[1]=1
  const closed=evaluateChannels(db,raw)
  assert.equal(closed[9],0)
  assert.equal(closed[18],0)
})

test('longer fitted levers reduce damping on the pair and its unskinned parent',()=>{
  const head=fixture(),before=refitExpression(head).values
  head.native[3]=20
  const {values}=refitExpression(head)
  for(const i of [0,1,2,3,4,6])assert.ok(Math.abs(values[i])>Math.abs(before[i]))
})

test('private pack replaces only the response span and prevents repeated application',()=>{
  const head=fixture(),layer=Buffer.from([1,2,3,4]),extra=Buffer.from([9,8,7,6])
  const source=Buffer.concat([layer,Buffer.from(head.jointValues.buffer),extra])
  const face={petiteFrame:{},layerBytes:4,parameters:{jointValues:['f4',4,9],extra:['u1',40,4]}}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify({face}))],['face.student',source]])
  const {values,summary}=refitExpression(head)
  assert.deepEqual(installExpressionRefit({head,assets}),summary)
  const bytes=assets.get('face.student'),{parameters}=JSON.parse(assets.get('model.json')).face
  assert.equal(bytes.length,source.length)
  assert.deepEqual(bytes.subarray(0,4),layer)
  assert.deepEqual(bytes.subarray(40),extra)
  assert.deepEqual(readArray(bytes,parameters.jointValues),values)
  assert.deepEqual(readArray(source,parameters.jointValues),head.jointValues)
  assert.throws(()=>installExpressionRefit({head,assets}),/without an expression refit/)
})

test('reject malformed responses, invalid skin addresses and cyclic parents',()=>{
  const head=fixture()
  assert.throws(()=>refitExpression({...head,jointValues:head.jointValues.slice().fill(NaN)}),/responses/)
  assert.throws(()=>refitExpression({...head,jointChannels:head.jointChannels.slice().fill(27)}),/responses/)
  assert.throws(()=>refitExpression({...head,skinIds:[0,3]}),/influence/)
  assert.throws(()=>refitExpression({...head,parents:[0,2,1]}),/bind frame/)
})
