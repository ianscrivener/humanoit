import test from 'node:test'
import assert from 'node:assert/strict'
import {installMeasurementFit} from '../../scripts/character-runtime/measurement-fit.mjs'
import {measurementContours,measurementKeypoints} from '../../src/character/measurement-plan.js'
import {sampleMeasurements} from '../../src/epic/sampling.js'
import {readMeasures} from '../../src/epic/tapes.js'
import {createRanges} from '../../src/epic/ranges.js'
import {measurementReport} from '../../src/app/measurement-report.js'
import {readPins} from '../../src/conform/scan-pins.js'

function fixture(){
  const body={vertexCount:4,triangles:Uint32Array.of(0,1,2,2,1,3),
    originMesh:Float32Array.of(0,0,0, .02,0,0, 0,.02,0, .02,.02,0)}
  const line={minInputValue:1,maxInputValue:3,minVariableInputRange:{lower:1,upper:2},maxVariableInputRange:{lower:2,upper:3}}
  const contours=[
    {...line,type:'Axis',vertex:[0,2]},
    {...line,type:'IndexedLine',vertex:[0,1,3]},
    {...line,type:'Circumference',vertex:[2,0,1],normal:[1,0,0]},
    {...line,type:'SampledLine',vertex:[0,3]},
    {minInputValue:-1,maxInputValue:1,type:'Semantic',weights:[1]}
  ]
  const scan={customKeypoints:[{label:'Right',index:1,name:'P1'},{label:'Left',index:2,name:'P2'}]}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify({body:{contours},scan}))]])
  return {body,assets,contours,scan}
}
const spec=({assets})=>JSON.parse(assets.get('model.json'))

test('reconstructed tapes keep ray seeds and grounded contacts while sampling the support triangle',()=>{
  const model=fixture(),{body,contours,scan}=model
  assert.equal(measurementContours({contours},body),contours)
  assert.deepEqual(installMeasurementFit(model),{tapes:4,samples:10,contacts:1,landmarks:2,ranges:5})
  const shape=spec(model).body
  assert.ok(shape.contours.every(c=>!Object.hasOwn(c,'vertex')))
  assert.deepEqual(spec(model).scan,scan)
  const fitted=measurementContours(shape,body)
  assert.deepEqual(fitted.map(c=>c.vertex),contours.map(c=>c.vertex))
  assert.deepEqual(fitted[0].anchors[0].slice(3),[1,0,0])
  const p=Float32Array.from(body.originMesh,x=>x*100),n=Float32Array.from(p,(_,i)=>+(i%3===2))
  const read=cs=>{
    const data={...body,contours:cs}
    const tape=sampleMeasurements(data,p,n)
    return {tape,values:readMeasures(data,tape,p,[.5])}
  }
  const a=read(contours),b=read(fitted)
  for(const [i,prior] of a.values.entries()){
    assert.ok(Math.abs(b.values[i]-prior)<1e-5)
    if(i!==4)assert.notDeepEqual(b.tape[i],a.tape[i])
    for(const row of b.tape[i])assert.ok(Math.abs(row[3]+row[4]+row[5]-1)<1e-6)
  }
  b.tape[0][1][3]=0
  assert.ok(fitted[0].anchors[1][3]>.99999)
  assert.deepEqual(fitted[4].weights,contours[4].weights)
  for(const [i,c] of fitted.entries()){
    assert.ok(c.minInputValue<contours[i].minInputValue&&c.maxInputValue>contours[i].maxInputValue)
    assert.equal(c.minInputValue.toFixed(2),contours[i].minInputValue.toFixed(2))
    assert.equal(c.maxInputValue.toFixed(2),contours[i].maxInputValue.toFixed(2))
  }
  assert.throws(()=>installMeasurementFit(model),/uncalibrated/)
})

test('landmark reports interpolate posed points in millimetres and imported pins still address vertices in centimetres',()=>{
  const model=fixture(),{body,scan}=model
  const prior=measurementKeypoints(scan,{},body)
  installMeasurementFit(model)
  const {body:shape,scan:updated}=spec(model)
  const next=measurementKeypoints(updated,shape,body)
  const pins=[{index:1,position:[1,2,3]},{index:2,position:[-1,2,3]}]
  assert.deepEqual(readPins({unit:'cm',keypoints:pins},updated.customKeypoints),pins)
  const positions=body.originMesh.slice()
  positions[2]=.01
  const report=keypoints=>measurementReport({body:{controls:[],keypoints},s:{},model:{positions}}).landmarks
  const a=report(prior),b=report(next)
  assert.deepEqual(a.map(p=>p.id),b.map(p=>p.id))
  for(const [j,p] of a.entries()){
    const q=b[j],shift=Math.hypot(q.x-p.x,q.y-p.y,q.z-p.z)
    assert.ok(shift>0&&shift<1e-5)
  }
})

test('target ranges distinguish fitted profiles and keep centimetres separate from unitless scores',()=>{
  const model=fixture(),{body,contours}=model
  installMeasurementFit(model)
  function ranges(rows){
    const list=Array.from({length:30},(_,i)=>({...rows[i<27?0:4],name:i?'Control '+i:'Height'}))
    return createRanges({contours:list},{fitter:{}})
  }
  const old=ranges(contours),next=ranges(measurementContours(spec(model).body,body))
  assert.ok(old.controls.every(c=>c.origin==='DNA'))
  assert.ok(next.controls.every(c=>c.origin==='Fitted'))
  const scaled=next.ranges([2],{},{scale:2,scaleByHeight:false})
  assert.equal(scaled[0].min,2*next.rangeTable[0].min)
  assert.equal(scaled[27].max,next.rangeTable[27].max)
})

test('malformed tape supports and mismatched scan pins fail before fitting',()=>{
  const model=fixture(),{body,scan}=model
  installMeasurementFit(model)
  const shape=spec(model).body
  for(const invalid of [[-1,0,0],[body.triangles.length,0,0],[1,NaN,0],[0,.01,0],[1,0,-1]]){
    const bad=structuredClone(shape)
    bad.contours[0].stations[0]=invalid
    assert.throws(()=>measurementContours(bad,body),/Invalid tape/)
  }
  shape.landmarkFit.reverse()
  assert.throws(()=>measurementKeypoints(scan,shape,body),/moved away/)
  const broken=fixture()
  broken.body.originMesh.fill(0)
  assert.throws(()=>installMeasurementFit(broken),/supporting triangle/)
  assert.equal(spec(broken).body.measurementFit,undefined)
})
