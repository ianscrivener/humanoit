import test from 'node:test'
import assert from 'node:assert/strict'
import {readArray} from '../../src/character/arrays.js'
import {checkRig} from '../../src/character/bind.js'
import {evaluateChannels} from '../../src/head/rig.js'
import {fitActiveExpression,installActiveExpression} from '../../scripts/character-runtime/active-expression.mjs'

// A two-sided hinge. Input 1 only participates in products. The first
// product bends one tip and translates the other. The second clips early.
function fixture(){
  const offsets=new Uint32Array(809)
  offsets.fill(1,1,3)
  offsets[3]=2
  offsets.fill(3,4,264)
  offsets[264]=5
  offsets.fill(6,265)
  const head={
    raw:['base','pinch','left','right'],jointNames:['hinge','l','r'],
    parents:Uint16Array.of(0,0,0),bindLocal:new Float32Array(27),
    bindOrigin:Float32Array.of(0,0,0,-1,0,0,1,0,0),
    native:Float32Array.of(-4,0,0,2,0,0),mean:new Float32Array(6),
    skinOffsets:Uint32Array.of(0,1,2),skinIds:Uint16Array.of(1,2),skinWeights:Float32Array.of(1,1),
    jointControlOffsets:offsets,jointChannels:Uint16Array.of(0,11,20,12,18,19),
    jointValues:Float32Array.of(1,1,1,30,1,1),
    psdRows:Uint16Array.of(263,263,264,264,264),psdCols:Uint16Array.of(0,1,0,1,2),
    psdValues:Float32Array.of(1,1,4,1,1),tail:Uint16Array.of(8,9)
  }
  const face={petiteFrame:{},expressionTrim:{version:1},layerBytes:4,parameters:{}}
  const blocks=[Buffer.of(1,2,3,4)]
  let cursor=4
  for(const [key,data] of Object.entries(head)){
    if(!ArrayBuffer.isView(data))continue
    const type=data instanceof Uint16Array?'u2':data instanceof Uint32Array?'u4':'f4'
    face.parameters[key]=[type,cursor,data.length]
    blocks.push(Buffer.from(data.buffer),Buffer.alloc((4-data.byteLength%4)%4))
    cursor+=Math.ceil(data.byteLength/4)*4
  }
  const assets=new Map([['model.json',Buffer.from(JSON.stringify({face}))],['face.student',Buffer.concat(blocks)]])
  return {head,assets}
}

function pack(){
  const model=fixture(),{head,assets}=model
  const source=assets.get('face.student')
  const summary=installActiveExpression(model)
  const bytes=assets.get('face.student'),{face}=JSON.parse(assets.get('model.json'))
  const data=Object.fromEntries(Object.entries(face.parameters).map(([key,ref])=>[key,readArray(bytes,ref)]))
  const current={...head,...data},info={id:'face',...face}
  checkRig(info,current)
  return {model,source,bytes,head,current,summary,info}
}

test('the strongest neighboring action depends on the fitted hinge geometry',()=>{
  const {head}=fixture(),copy=structuredClone(head)
  const result=fitActiveExpression(head)
  assert.deepEqual(head,copy)
  assert.deepEqual(fitActiveExpression(head),result)
  assert.deepEqual(result.changed.psdCurveOffsets,Uint32Array.of(0,3,7))
  assert.deepEqual(result.changed.psdCols,Uint16Array.of(0,1,2,0,1,2,3))
  head.native[0]=-2
  assert.equal(fitActiveExpression(head).changed.psdCols[2],3)
})

test('packing changes the active gains and preserves unrelated channels and data',()=>{
  const {model,source,bytes,head,current,summary}=pack()
  assert.equal(summary.curves,2)
  assert.equal(summary.adjusted,5)
  assert.ok(summary.maxRelative>0&&summary.maxRelative<1e-6)
  assert.deepEqual(bytes.subarray(0,4),source.subarray(0,4))
  for(const key of ['tail','jointChannels','jointValues','jointControlOffsets','parents','raw'])
    assert.deepEqual(current[key],head[key])
  for(const [index,position] of [0,1,3,4,5].entries()){
    assert.ok(current.psdValues[position]<head.psdValues[index])
    assert.equal(current.psdCols[position],head.psdCols[index])
  }
  assert.throws(()=>installActiveExpression(model),/trimmed Petite/)
})

test('intermediate correctives ease smoothly and respond to the additional control',()=>{
  const {head,current}=pack()
  const pose=(db,...args)=>evaluateChannels(db,Float32Array.from(args))
  for(const a of [0,1])for(const b of [0,1])for(const c of [0,1])for(const d of [0,1])
    assert.deepEqual(pose(current,a,b,c,d),pose(head,a,b,c,d))
  const raw=Float32Array.of(.5,.5,0,0)
  const old=evaluateChannels(head,raw),next=evaluateChannels(current,raw)
  assert.ok(next[18]<old[18]&&old[18]-next[18]<1e-6)
  assert.ok(pose(current,.5,.5,.5,0)[18]>next[18])
  assert.equal(pose(current,.5,.5,1,0)[18],old[18])
  assert.equal(pose(current,0,.5,1,1)[18],0)
  assert.deepEqual(evaluateChannels(structuredClone(current),raw),next)
  assert.deepEqual(raw,Float32Array.of(.5,.5,0,0))
  let prior=0
  for(let i=0;i<=256;i++){
    const x=i/256
    const before=pose(head,x,1,1,0)[19],after=pose(current,x,1,1,0)[19]
    assert.ok(after>=prior&&after<=before&&before-after<1e-6)
    if(x>=.25)assert.equal(after,1)
    prior=after
  }
})

test('invalid, stale and repeated fits leave the private source untouched',()=>{
  const model=fixture(),before=new Map(model.assets)
  model.head.psdValues[0]=.5
  assert.throws(()=>installActiveExpression(model),/Stale/)
  for(const [name,bytes] of before)assert.strictEqual(model.assets.get(name),bytes)
  for(const change of [
    h=>h.psdCols[1]=h.psdCols[0],h=>h.psdValues[2]=NaN,h=>h.psdRows.reverse(),
    h=>h.jointValues.fill(0),h=>h.psdCols[0]=99,h=>h.jointControlOffsets[1]=10
  ]){
    const {head}=fixture()
    change(head)
    assert.throws(()=>fitActiveExpression(head),/product|corrective/)
  }
})

test('the loader rejects incomplete curve spans, wrong control IDs and duplicate partners',()=>{
  const {current,info}=pack()
  for(const change of [
    h=>h.psdCurveOffsets[1]=2,h=>h.psdCurveOffsets[2]--,h=>h.psdRows[1]++,
    h=>h.psdCols[2]=h.psdCols[0],h=>h.psdCols[2]=810,h=>h.psdValues[2]=0,
    h=>h.psdCols=Float32Array.from(h.psdCols),h=>h.psdValues.fill(1e30),
    h=>delete h.psdCurveOffsets
  ]){
    const data=structuredClone(current)
    change(data)
    assert.throws(()=>checkRig(info,data),/corrective/)
  }
})
