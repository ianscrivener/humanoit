import test from 'node:test'
import assert from 'node:assert/strict'
import {validateRig,rigSignature} from '../../src/rig/schema.js'
import {buildPoseGrid,compareRigPoses} from '../../src/rig/pose-review.js'
import {gridWeights,bindPoseGrid} from '../../src/rig/pose-grid.js'

const entries=[
  {name:'jawOpen',channels:{jaw:1}},
  {name:'mouthSmileLeft',channels:{lift:1}}
]
const position=(jaw,lift)=>Float32Array.of(.02*jaw,.01*lift,.0032*jaw*lift+.002*jaw*(1-jaw))
const head={rawControls:['jaw','lift'],previewPose:()=>raw=>position(...raw),previewJoints:()=>raw=>position(...raw)}
const saved=entries.map(({name},i)=>({name,delta:position(1-i,i)}))
const near=(a,b)=>assert.ok(Math.abs(a-b)<.00001,a+' vs '+b)

test('one or two selected expressions extend the export without editing signed targets',()=>{
  const baseline=structuredClone(saved)
  const {shapes,grid}=buildPoseGrid(head,{},entries,saved)
  assert.equal(shapes.length,saved.length+6)
  assert.deepEqual(shapes.slice(0,saved.length),baseline)
  assert.deepEqual(saved,baseline)
  const [half,full]=compareRigPoses(head,{},entries,saved,{grid,shapes})
  near(half.shapes.peakMm,1.3)
  near(full.shapes.peakMm,3.2)
  near(half.sampled.peakMm,0)
  near(full.sampled.peakMm,0)
  for(const row of compareRigPoses(head,{},entries,saved,{grid,shapes},[.25,.75])){
    near(row.sampled.peakMm,.125)
    assert.ok(row.sampled.peakMm<row.shapes.peakMm)
  }
  const single=buildPoseGrid(head,{},entries.slice(0,1),saved)
  assert.equal(single.shapes.length,saved.length+1)
  near(compareRigPoses(head,{},entries.slice(0,1),saved,single)[0].sampled.peakMm,0)
  assert.throws(()=>buildPoseGrid(head,{},[...entries,entries[0]],saved))
})

test('bilinear playback is exact at knots, bounded at unequal weights and leaves other tracks intact',()=>{
  const {grid,shapes}=buildPoseGrid(head,{},entries,saved)
  const targets=Object.fromEntries(shapes.map(({name},i)=>[name,i]))
  const mesh=()=>({morphTargetDictionary:{...targets,other:8},morphTargetInfluences:[0,0,0,0,0,0,0,0,.75]})
  const skin=mesh(),eye=mesh(),teeth=mesh(),fiber=mesh()
  const scene={userData:{ultrahuman:{poseGrid:grid}},traverse:fn=>[scene,skin,eye,teeth,fiber].forEach(fn)}
  const animate=bindPoseGrid(scene)
  for(const x of [0,.25,.5,.75,1])for(const y of [0,.25,.5,.75,1]){
    const weights=gridWeights(grid,x,y)
    const sum=Object.values(weights).reduce((n,w)=>n+w,0)
    assert.ok(sum>=0&&sum<=1)
    const p=[0,0,0]
    for(const [key,w] of Object.entries(weights)){
      assert.ok(w>=0&&w<=1)
      const delta=shapes[targets[key]].delta
      for(let i=0;i<3;i++)p[i]+=w*delta[i]
    }
    const expected=position(x,y)
    near(p[0],expected[0]);near(p[1],expected[1])
    assert.ok(Math.abs(p[2]-expected[2])<.00013)
    animate(x,y)
    for(const part of [skin,eye,teeth,fiber]){
      for(const [key,w] of Object.entries(weights))near(part.morphTargetInfluences[targets[key]],w)
      assert.equal(part.morphTargetInfluences[8],.75)
    }
  }
  animate(0,0)
  assert.equal(skin.morphTargetInfluences.slice(0,8).some(Boolean),false)
})

test('the bounded sample choice round trips outside identity and rejects uncalibrated selections',async()=>{
  const project={engine:'epic',head:{},attachments:{rigShapes:{id:'a'.repeat(64),bytes:250}},rig:{version:2,mode:'shapes',options:{}}}
  project.rig.signature=await rigSignature(project)
  validateRig(project)
  assert.equal('poseSamples' in project.rig.options,false)
  const names=entries.map(e=>e.name)
  project.rig.options.poseSamples=names
  validateRig(project)
  assert.equal(project.rig.signature,await rigSignature(project))
  assert.deepEqual(project.rig.options.poseSamples,names)
  const invalid=structuredClone(project)
  invalid.attachments.rigShapes.faceFidelity='false'
  assert.throws(()=>validateRig(invalid))
  for(const value of [[],[names[0],names[0]],['unknown'],[...names,'jawForward'],'jawOpen']){
    const copy=structuredClone(project)
    copy.rig.options.poseSamples=value
    assert.throws(()=>validateRig(copy))
  }
})
