import test from 'node:test'
import assert from 'node:assert/strict'
import {zipSync} from 'fflate'
import {bindFacePerformance,performanceTracker} from '../../src/motion/face-performance.js'
import {depthSequence,openDepth} from '../../src/motion/depth-sequence.js'
import {depthTracker} from '../../src/motion/depth-tracker.js'
import {checkPerformance,performanceTake,readPerformance} from '../../src/motion/performance-take.js'

const width=160,height=176
const header={width,height,fps:30,mmPerUnit:.1,intrinsics:{fx:500,fy:500,cx:80,cy:88},
  anchors:[[50,60],[110,60],[80,120]],calibration:{neutral:0,blink:1,jawOpen:2,smile:3,browRaise:4}}

// Perspective depth of a synthetic curved surface. Only the sampled depth
// image reaches the tracker, including on translated and asymmetric frames.
function raster({left=0,right=0,jaw=0,seal=0,smile=0,brow=0,dx=0,dy=0,dz=0,roll=0}={}){
  return Array.from({length:width*height},(_,i)=>{
    const u=i%width-80-dx,v=Math.floor(i/width)-60-dy
    const x=Math.cos(roll)*u-Math.sin(roll)*v,y=Math.sin(roll)*u+Math.cos(roll)*v
    const bump=(u,v,w,h)=>Math.exp(-(((x-u)/w)**2+((y-v)/h)**2))
    const depth=500+.006*x*x+.001*y*y-21*bump(0,21,10,16)-8*bump(0,59,24,7)
      -left*4*bump(30,0,11,5)-right*4*bump(-30,0,11,5)+jaw*15*bump(0,65,15,10)-seal*4*bump(0,60,17,4)
      -smile*6*(bump(-21,57,8,6)+bump(21,57,8,6))-brow*3*(bump(-30,-19,13,6)+bump(30,-19,13,6))
    return Math.round((depth+dz)*10)
  })
}
const references=[{}, {left:1,right:1},{jaw:1},{smile:1},{brow:1}].map(raster)
const fixture=(...frames)=>({...header,frames:[...references,...frames]})
const scoreNames=['eyeBlinkLeft','eyeBlinkRight','jawOpen','mouthSmileLeft','mouthSmileRight','browOuterUpLeft','browOuterUpRight']
const bind=bindFacePerformance(scoreNames,scoreNames.map(name=>({name,channels:{[name]:1}})))

test('calibrated raster tracks winks, jaw, smile and brows independently through head translation',()=>{
  const tracker=depthTracker(depthSequence(fixture(
    raster({dx:2,dy:-2,dz:3}),raster({dx:2,dy:-2,dz:3,left:1,jaw:.65,smile:.8,brow:.5}),raster(),null)))
  for(let i=0;i<5;i++)assert.ok(tracker.sample(i))
  const still=tracker.sample(5).depthScores
  assert.ok(Math.max(...Object.values(still))<.1,JSON.stringify(still))
  const s=tracker.sample(6).depthScores
  assert.ok(s.eyeBlinkLeft>.9&&s.eyeBlinkRight<.1,JSON.stringify(s))
  assert.ok(Math.abs(s.jawOpen-.65)<.09&&Math.abs(s.mouthSmileRight-.8)<.1)
  assert.ok(Math.abs(s.browOuterUpLeft-.5)<.1)
  assert.ok(Math.max(...Object.values(tracker.sample(7).depthScores))<.05)
  assert.equal(tracker.sample(8),null)
})

test('uint16 ZIP and JSON match. Closures and missing frames survive the take pipeline',async()=>{
  const data=fixture(raster(),raster({right:1,jaw:1}),raster({right:1,jaw:1}),null,...Array(30).fill(raster()))
  const raw=new Uint16Array(data.frames.length*width*height)
  data.frames.forEach((image,i)=>{if(image)raw.set(image,i*width*height)})
  const zip=zipSync({'depth.json':new TextEncoder().encode(JSON.stringify(header)),'depth.raw':new Uint8Array(raw.buffer)})
  const camera=await openDepth(new File([zip],'demo.zip'))
  const tracker=depthTracker(camera),json=depthTracker(depthSequence(data))
  const filter=performanceTracker(bind)
  const samples=[]
  for(let i=5;i<camera.count;i++){
    const time=(i-5)/camera.fps,input=tracker.sample(i)
    assert.deepEqual(input,json.sample(i))
    samples.push({time,raw:filter.sample(time,input)})
  }
  const {bytes,meta}=performanceTake(samples,scoreNames,'depth')
  const item={id:'1'.repeat(64),...meta,name:'demo.csv'}
  checkPerformance('performance_'+item.id,item)
  const sample=readPerformance(bytes,scoreNames,item).sampler()
  assert.ok(sample(1/30).raw[1]>.85)
  assert.ok(sample(2/30).raw[1]>.98)
  assert.equal(sample(2/30).raw[0],0)
  assert.ok(sample(2/30).raw[2]>.7)
  assert.deepEqual(sample(2/30).raw.slice(),sample(3/30).raw)
  assert.ok(sample(1).raw.every(v=>v===0))
})

test('invalid camera, missing coverage and ambiguous calibration are rejected',()=>{
  for(const patch of [{intrinsics:{}},{mmPerUnit:0},{fps:0},{frames:[[0],[1]]}])
    assert.throws(()=>depthSequence({...fixture(),...patch}))
  assert.throws(()=>depthSequence(header,new Uint8Array(41)))
  assert.throws(()=>depthTracker(depthSequence({...fixture(),anchors:[]})))
  assert.throws(()=>depthTracker(depthSequence({...fixture(),calibration:{}})))
  assert.throws(()=>depthTracker(depthSequence({...fixture(),calibration:{blink:80}})))
  assert.throws(()=>depthTracker(depthSequence({...fixture(),frames:Array(5).fill(raster())})))
  const tracker=depthTracker(depthSequence(fixture(Array(width*height).fill(0),raster())))
  assert.equal(tracker.sample(5),null)
  assert.ok(tracker.sample(6))
})

test('roll, millimetre quantization and sparse holes preserve a unilateral closure',()=>{
  let seed=713
  const noise=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296)-.5
  const data=fixture(raster({roll:.04}),raster({left:1,roll:.04}),raster())
  const frames=data.frames.map(image=>image.map(value=>noise()<-.49?0:Math.round(value*.1+noise()*.6)))
  const tracker=depthTracker(depthSequence({...data,mmPerUnit:1,frames}))
  const still=tracker.sample(5).depthScores
  const wink=tracker.sample(6).depthScores
  const end=tracker.sample(7).depthScores
  assert.ok(Math.max(...Object.values(still))<.1,JSON.stringify(still))
  assert.ok(wink.eyeBlinkLeft>.9&&wink.eyeBlinkRight<.1,JSON.stringify(wink))
  assert.ok(Math.max(...Object.values(end))<.1,JSON.stringify(end))
})

test('lip seal and blink reach contact within two 30 Hz samples, then relax without reopening the jaw',()=>{
  const names=['jawOpen','eyeBlinkLeft',...['UL','DL','UR','DR'].map(id=>'mouthLipsTogether'+id)]
  const bind=bindFacePerformance(names,names.slice(0,2).map(name=>({name,channels:{[name]:1}})))
  const data=fixture(raster({seal:1}),raster(),raster({seal:1,left:1}),raster({seal:1,left:1}),raster())
  data.calibration={neutral:0,blink:1,jawOpen:2,mouthClose:5}
  const tracker=depthTracker(depthSequence(data)),filter=performanceTracker(bind)
  const sample=i=>filter.sample((i-6)/30,tracker.sample(i))
  assert.ok(sample(6).every(v=>v===0))
  const onset=sample(7),held=sample(8),released=sample(9)
  for(let i=1;i<names.length;i++){
    assert.ok(onset[i]>.85&&held[i]>.98&&released[i]<.12)
  }
  assert.equal(held[0],0)
})

test('cancelled, incomplete and malformed depth imports cannot produce a take',async()=>{
  const data=new TextEncoder().encode(JSON.stringify(header))
  const broken=new File([zipSync({'depth.json':data})],'incomplete.zip')
  await assert.rejects(openDepth(broken),/depth.raw/)
  await assert.rejects(openDepth(broken,AbortSignal.abort()),{name:'AbortError'})
  await assert.rejects(openDepth(new File([JSON.stringify({...header,frames:[[1],[2]]})],'bad.json')),/unsigned/)
})
