import test from 'node:test'
import assert from 'node:assert/strict'
import {clips,loadClip as get} from '../../src/motion/clip.js'
import {faceCSV,faceCSVTemplate,sequenceCatalog,sequencePair,sequenceInfo,templateIds} from '../../src/motion/sequences.js'

const options={rig:{jointNames:['pelvis','head'],head:{rawControls:['jawOpen']}}}
test('The specific list references the exact primary and secondary templates',async()=>{
 assert.deepEqual(Object.keys(clips),templateIds)
 assert.equal(templateIds.length,1)
 for(const id of templateIds){
  const original=await get(id)
  for(const key of ['face','body']){
   const indexed=sequenceCatalog[id][key]
   assert.equal(!!indexed,!!original[key])
   if(indexed)for(const field of ['asset','frames','fps'])assert.equal(indexed[field],original[key][field])
  }
  const pair=await sequencePair(id,id,null,async()=>original)
  for(const k of ['fps','length','frames'])assert.equal(pair[k],original[k])
  const sample=pair.sampler(options),same=original.sampler(options)
  for(const t of [0,.437*pair.length,pair.length]){
    const ref=same(t),test=sample(t)
    assert.deepEqual(test.raw,ref.raw)
    if(pair.body)for(const kind of ['rotations','translations','scales'])assert.deepEqual(test[kind],ref[kind])
  }
 }
})
test('Body sets the duration and the face can use the original keys beyond its former pairing',async()=>{
 const body=await get('Idle'),face=body
 const cached=()=>body
 const a=await sequencePair('Idle','Idle',null,cached)
 assert.equal(a.length,body.length)
 const b=await sequencePair('','Idle',null,cached)
 assert.equal(b.length,(face.face.frames-1)/face.face.fps)
 assert.ok(b.length>face.length)
 const x=a.sampler(options),y=b.sampler(options),z=body.sampler(options)
 for(const t of [1.87,b.length,35]){
   assert.deepEqual(x(t).rotations,z(t).rotations)
   assert.deepEqual(x(t).raw,y(t).raw)
 }
 const bodyOnly=await sequencePair('Idle','',null,cached)
 assert.equal(bodyOnly.sampler(options)(4).raw.some(Boolean),false)
 assert.equal(sequenceInfo('absent',''),null)
 assert.equal(sequenceInfo('absent','Idle').frames,body.face.frames)
})
test('CSV supports sparse channel order, uneven spacing, file duration, and validated package round trips',async()=>{
 const names=['browDownL','jawOpen','jawRight']
 const source=faceCSV('time,CTRL_expressions_jawOpen,browDownL\n0,0,.8\n.2,.5,0\n.88,1,.1',names)
 const p=await sequencePair('','input',new Map([['input',source]]))
 const sample=p.sampler()
 assert.equal(p.length,.88)
 assert.equal(sample(.1).raw[1],.25);assert.equal(sample(.54).raw[1],.75)
 assert.equal(sample(1).raw[1],1)
 assert.equal(sample(.3).raw[2],0)
 const template=faceCSV(faceCSVTemplate(names),names)
 assert.equal(template.clip.sampler()(.4).raw[1],Math.fround(.32))
 for(const csv of ['x,y\n0,0\n1,0','time,jawOpen\n0,1\n0,1','time,x\n0,0\n1,1',
  'time,jawOpen\n1,0\n2,1','time,jawOpen\n0,1\n1,2','time,jawOpen\n0,1\n1,',
  'time,jawOpen,jawOpen\n0,1,0\n1,1,0','time,jawOpen\n0,0\n1,NaN']){
  assert.throws(()=>faceCSV(csv,names))
 }
})

test('CSV rejects quoted blank samples but accepts quoted numbers',()=>{
 const read=rows=>faceCSV('time,jawOpen\n'+rows,['jawOpen'])
 assert.throws(()=>read('" ",0\n1,1'),/Missing or invalid sample on row 2/)
 assert.throws(()=>read('0,1\n1,"\t"'),/Missing or invalid sample on row 3/)
 const sample=read('"0"," 0 "\n1,".5"').clip.sampler()
 assert.equal(sample(.5).raw[0],.25)
})

test('Idle loops exactly and keeps independent blinks, glances and speech-free facial movement',async()=>{
  const names=['jawOpen','mouthCornerPullL','eyeCheekRaiseL','eyeBlinkL','eyeLookRightL','eyeLookLeftL']
  const rig={jointNames:['hand_l','pelvis','head'],head:{rawControls:names}}
  const clip=await get('Idle'),sample=clip.sampler({rig})
  assert.equal(clip.length,45.3)
  assert.equal(clip.face.frames,2720)
  assert.equal(clip.body.frames,1360)
  const start=structuredClone(sample(0))
  let blink=0,look=0
  for(let i=0;i<clip.face.frames;i++){
    const {raw}=sample(i/clip.face.fps)
    assert.ok(raw[0]>0&&raw[1]>0&&raw[2]>0)
    blink=Math.max(blink,raw[3])
    look=Math.max(look,Math.abs(raw[4]-raw[5]))
  }
  assert.ok(blink>.8&&look>.1)
  assert.deepEqual(sample(clip.length),start)
  const reference=structuredClone(sample(2.125))
  sample(29.2)
  assert.deepEqual(sample(2.125),reference)
})
