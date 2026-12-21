import test from 'node:test'
import assert from 'node:assert/strict'
import {bindFacePerformance,faceMeasures,performanceTracker} from '../../src/motion/face-performance.js'
import {landmarkSequence,performanceTake,readPerformance,checkPerformance,performanceSlot} from '../../src/motion/performance-take.js'
import {faceCSV} from '../../src/motion/sequences.js'

function syntheticFace(amount=0){
  const points=Array.from({length:478},()=>[0,0,0])
  points[10]=[0,-40,0];points[2]=[0,30,0]
  points[33]=[-50,0,0];points[263]=[50,0,0]
  points[133]=[-16,0,0];points[362]=[16,0,0]
  points[159]=[-33,-5,0];points[145]=[-33,5,0]
  points[386]=[33,-5+9*amount,0];points[374]=[33,5,0]
  points[468]=[-33,0,0];points[473]=[33,0,0]
  points[61]=[-24,53,0];points[291]=[24,53-8*amount,0]
  points[13]=[0,52,0];points[14]=[0,52+22*amount,0]
  points[152]=[0,100+14*amount,-8*amount]
  points[334]=[33,-20-7*amount,0]
  return points
}
const names=['blinkL','blinkR','smile','open','advance','brow']
const poses=['eyeBlinkLeft','eyeBlinkRight','mouthSmileLeft','jawOpen','jawForward','browOuterUpLeft']
  .map((name,i)=>({name,channels:{[names[i]]:1}}))
const bind=bindFacePerformance(names,poses)
const measure=(amount,scores)=>({measures:faceMeasures(syntheticFace(amount)),scores})
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,a+' vs '+b)

test('depth and asymmetric expressions follow head-local axes after scale, shift and yaw',()=>{
  const frame=syntheticFace(1)
  const turned=frame.map(([x,y,z])=>[7+3*(.6*x+.8*z),12+3*y,9+3*(.6*z-.8*x)])
  const reference=faceMeasures(frame),f=faceMeasures(turned)
  for(const key of Object.keys(reference))near(reference[key],f[key])
  const width=1024,height=768
  const normalized=frame.map(([x,y,z])=>({x:x/width+.5,y:y/height+.5,z:z/width}))
  const triples=normalized.map(({x,y,z})=>[x,y,z])
  const imported=landmarkSequence({frames:[triples,triples],fps:24,width,height})[0].input.measures
  for(const key of Object.keys(reference))near(reference[key],imported[key])
  const photo=faceMeasures(normalized,width/height)
  for(const key of Object.keys(reference))near(reference[key],photo[key])
  const tracker=performanceTracker(bind,{smoothing:0})
  assert.ok(tracker.sample(0,measure(0)).every(v=>v===0))
  const [left,right,smile,jaw,advance,brow]=tracker.sample(.5,{measures:f})
  near(left,1);near(right,0)
  assert.ok(smile>.7&&jaw>.5&&advance>.7&&brow>.6)
  assert.ok(tracker.sample(.6,measure(0)).every(v=>v===0))
})

test('score calibration removes resting offsets and suppresses a sealed jaw',()=>{
  const tracker=performanceTracker(bind,{smoothing:0,calibration:.25})
  const rest=measure(0,{jawOpen:.3,mouthSmileLeft:.2,mouthClose:0})
  tracker.sample(0,rest);tracker.sample(.2,rest)
  assert.equal(tracker.calibrated,false)
  assert.ok(tracker.sample(.3,rest).every(v=>v===0))
  assert.equal(tracker.calibrated,true)
  const full=tracker.sample(.4,measure(1,{jawOpen:1,mouthClose:1,mouthSmileLeft:1}))
  assert.ok(full[2]>.9);near(full[3],0)
  const immediate=performanceTracker(bind,{calibration:0})
  near(immediate.sample(0,measure(0,{jawOpen:1}))[3],1)
})

test('filter preserves fast blinks and releases missing poses without introducing a new identity',()=>{
  const tracker=performanceTracker(bind,{smoothing:.07,calibration:0})
  tracker.sample(0,measure(0))
  const moved=tracker.sample(1/30,measure(1,{jawOpen:1}))
  assert.ok(moved[0]>moved[3]&&moved[3]>0&&moved[0]<1)
  assert.deepEqual(tracker.sample(.11,null),moved)
  assert.ok(tracker.sample(.6,null)[3]<.02)
  assert.throws(()=>tracker.sample(-1,measure(1)))
  assert.throws(()=>bindFacePerformance(['other'],poses))
})

test('camera keys resample at 30 fps and round trip by name into Creator sequences',()=>{
  const samples=[0,.011,.2,.4].map((time,i)=>({time,raw:bind({jawOpen:i===2?1:0})}))
  const {bytes,meta}=performanceTake(samples,names,'camera')
  const item={id:'e'.repeat(64),name:'Camera.csv',...meta},slot='performance_'+item.id
  assert.ok(performanceSlot(slot))
  checkPerformance(slot,item)
  assert.equal(meta.peaks.length,96)
  assert.equal(Math.max(...meta.peaks),100)
  const clip=readPerformance(bytes,['open','blinkL'],item)
  assert.equal(clip.frames,13)
  assert.equal(clip.fps,30)
  const sample=clip.sampler()
  near(sample(.2).raw[0],1);near(sample(.3).raw[0],.5);near(sample(.4).raw[0],0)
  const csv=new TextDecoder().decode(bytes)
  assert.ok(csv.startsWith('time,open\r\n'))
  near(faceCSV(csv,names).clip.sampler()(.2).raw[3],1)
  assert.throws(()=>readPerformance(bytes,names,{...meta,duration:5}))
  assert.throws(()=>readPerformance(bytes,['other'],item))
  for(const change of [{source:'bad'},{duration:181},{peaks:[-1]},{name:''},{id:'b'.repeat(64)}])
    assert.throws(()=>checkPerformance(slot,{...item,...change}))
  assert.throws(()=>performanceTake([{time:0,raw:bind({})},{time:.5,raw:bind({})}],names,'camera'))
})

test('XYZ import validates structure and keeps missing frames explicit',()=>{
  const frames=Array.from({length:61},(_,i)=>syntheticFace(Math.max(0,1-Math.abs(i-30)/18)))
  const tracker=performanceTracker(bind)
  const samples=landmarkSequence({fps:30,frames}).map(({time,input})=>({time,raw:tracker.sample(time,input)}))
  assert.ok(samples[30].raw[0]>.9&&samples[30].raw[3]>.5)
  const take=performanceTake(samples,names,'landmarks')
  assert.equal(take.meta.duration,2)
  assert.equal(landmarkSequence({fps:30,frames:[frames[0],null]})[1].input,null)
  for(const patch of [{width:2},{fps:0},{fps:121},{frames:[[],[]]},{frames:[frames[0],{}]},
    {frames:[frames[0],frames[1].map(()=>[0,0,0])]}])assert.throws(()=>landmarkSequence({fps:30,frames,...patch}))
})

test('calibrated video separates a wink and asymmetric smile from opposite-side leakage',()=>{
  const keys=['eyeBlinkLeft','eyeBlinkRight','mouthSmileLeft','mouthSmileRight']
  const mapping=keys.map(name=>({name,channels:{[name]:1}}))
  const tracker=performanceTracker(bindFacePerformance(keys,mapping),{smoothing:0})
  tracker.sample(0,measure(0))
  const scores={eyeBlinkLeft:.57,eyeBlinkRight:.04,mouthSmileLeft:.8,mouthSmileRight:.6}
  const [left,right,smileL,smileR]=tracker.sample(.5,measure(.78,scores))
  near(left,1)
  assert.ok(right<.04)
  assert.ok(smileL>.7&&smileR<.23)
})

test('a decoded video holds its last key to the nearest end frame',()=>{
  const samples=[0,1/30,2/30].map(time=>({time,raw:bind({jawOpen:.26})}))
  const {bytes,meta}=performanceTake(samples,names,'video',.1)
  const clip=readPerformance(bytes,names,meta)
  assert.equal(clip.frames,4)
  near(clip.sampler()(.1).raw[3],.26)
})

test('a captured closure keeps a modest chin drop on rigs with separate lip drivers',()=>{
  const channels=['open','mouthLipsTogetherUL','mouthLipsTogetherDL','mouthLipsTogetherUR','mouthLipsTogetherDR']
  const mapped=bindFacePerformance(channels,[{name:'jawOpen',channels:{open:1}}])
  const tracker=performanceTracker(mapped,{smoothing:0})
  tracker.sample(0,measure(0))
  const input=measure(0,{jawOpen:.4,mouthClose:1})
  input.measures.chin+=.04
  const closed=tracker.sample(.5,input)
  assert.ok(closed[0]>.05&&closed[0]<.2)
  assert.deepEqual([...closed.slice(1,5)],[1,1,1,1])
  const open=tracker.sample(.6,measure(.9,{jawOpen:.7,mouthClose:0}))
  assert.ok(open[0]>.5&&open.slice(1).every(x=>!x))
  assert.deepEqual(tracker.sample(1,measure(0)),new Float32Array(263))
  const quick=performanceTracker(mapped)
  quick.sample(0,measure(0))
  quick.sample(.4,measure(.55,{jawOpen:.4,mouthClose:0}))
  assert.ok(quick.sample(.4+1/30,input)[1]>.88,'a short contact must survive smoothing')
  const {bytes,meta}=performanceTake([{time:0,raw:open},{time:.3,raw:closed}],channels,'camera')
  const read=readPerformance(bytes,channels,meta).sampler()
  assert.deepEqual([...read(.3).raw.slice(1,5)],[1,1,1,1])
})

test('landmark-only capture distinguishes a dropped chin behind shut lips from an opening vowel',()=>{
  const names=['jawOpen','mouthLipsTogetherUL','mouthLipsTogetherDL','mouthLipsTogetherUR','mouthLipsTogetherDR']
  const bind=bindFacePerformance(names,[{name:'jawOpen',channels:{jawOpen:1}}])
  const tracker=performanceTracker(bind,{smoothing:0})
  tracker.sample(0,measure(0))
  const frames=syntheticFace(0)
  frames[152][1]+=4
  const measures=faceMeasures(frames)
  const closed=tracker.sample(.5,{measures})
  assert.ok(closed[0]>.05&&closed[0]<.18)
  assert.equal(closed[1],1)
  assert.equal(tracker.sample(.6,{measures,scores:{mouthClose:0}})[1],0)
  frames[14][1]+=3
  assert.equal(tracker.sample(.8,{measures:faceMeasures(frames)})[1],0)
})
