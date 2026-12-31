import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {rig} from '../../../scripts/qa/shape.mjs'
import {fitCustom,refineCustom,releaseCustomFit} from '../../../src/conform/custom/index.js'
import {prepareFit} from '../../../src/conform/custom/config.js'
import {pipelines} from '../../../src/conform/custom/presets.js'
import {seatScanMouth} from '../../../src/conform/custom/dental.js'
import {importScanFace,writeScanFace} from '../../../src/state/scan-face.js'
import {synthetic,knownError} from '../../../scripts/conform/custom/fixture.mjs'

const b=await rig(),scan=synthetic(b,{step:0.2,faceShape:1})
const {positions,triangles,keypoints,truth}=scan
const fit=(options={})=>fitCustom(b,positions,triangles,{fitFace:true,keypoints,...options})
after(async()=>releaseCustomFit(b))

test('face stage is opt-in for a whole scan, and omitted for an isolated body',()=>{
  const cfg=options=>prepareFit(b,positions,triangles,options)
  assert.equal(cfg({}).solveFace,false)
  assert.equal(cfg({variant:'body',fitFace:true}).solveFace,false)
  assert.equal(cfg({fitFace:true,faceSettings:{iterations:0}}).solveFace,false)
  const p=cfg({fitFace:true})
  assert.equal(p.stages.find(s=>s.kind===1).values[0],7)
  const s=cfg({fitFace:true,head:{positionsCm:positions,triangles}})
  assert.equal(s.pipeline,'head_body')
  assert.equal(s.stages.find(s=>s.kind===1).values[0],5)
  assert.throws(()=>cfg({fitFace:true,faceSettings:{icp:-10}}),/icp/)
  assert.throws(()=>cfg({fitFace:true,faceSettings:{iterations:1.5}}),/iterations/)
  assert.throws(()=>cfg({autoSolve:false,fitFace:true,initial:{gui:new Float32Array(580),face:{templateFit:[]}}}),/22 saved/)
})
test('head-only alignment resolves a tilted scan before any ICP correction',async()=>{
  const q=synthetic(b,{kind:'head',step:0,offset:0,tilt:true})
  let aligned
  const f=await fitCustom(b,q.positions,q.triangles,{variant:'head',keypoints:q.keypoints,
    autoSolve:false,align:true,settings:{iterations:0,applyNeckSeamSmoothing:false},faceSettings:{iterations:1},
    preview:true,onProgress:e=>{if(e.stage==='Align')aligned=e.positionsCm}})
  assert.equal(f.variant,'head');assert.equal(f.diagnostics.alignmentPins,61)
  assert.ok(knownError(aligned.subarray(0,72147),q.truth.subarray(0,72147)).maxMm<0.002)
  assert.ok(Math.abs(f.scale-0.914)<1e-5)
  assert.ok(f.diagnostics.reconstructed.rmsMm<0.002)
  await assert.rejects(fitCustom(b,q.positions,q.triangles,{variant:'head',
    keypoints:q.keypoints.slice(0,3).map(({index},i)=>({index,position:[i,0,0]}))}),/non-collinear/)
  const cfg=prepareFit(b,q.positions,q.triangles,{variant:'head',aligned:true})
  assert.equal(cfg.alignHead,false)
  assert.deepEqual(cfg.stages.map(s=>s.name),['BODY','Face','Refine','AdaptNeck'])
})
test('the facial PBM fits a remeshed scan with controlled changes to nose, brow and chin',async t=>{
  let previews=0,latest
  const f=await fit({preview:true,onProgress:v=>{
    if(v.stage==='Face'&&v.positionsCm){previews++;latest=v.positionsCm}
  }})
  assert.equal(previews,7)
  assert.deepEqual(latest,f.fittedPositionsCm)
  const d=f.diagnostics
  assert.deepEqual(d.passes.map(p=>p.stage),['BODY','finger_foot','Face','AdaptNeck','Refine'])
  assert.ok(d.faceSolved&&!d.faceResumed)
  assert.equal(d.keypoints,102);assert.equal(d.face.keypoints,61)
  assert.ok(d.face.initialMm>0.7&&d.face.fitMm<0.25&&d.face.pinMm<0.3)
  assert.ok(d.reconstructed.rmsMm<0.2)
  assert.ok(knownError(truth.subarray(0,72147),f.reconstructedPositionsCm.subarray(0,72147)).rmsMm<1.1)
  assert.equal(f.faceDeltaCm.length,72147)
  const {snapshot,templateFit}=f.face
  assert.deepEqual(Object.values(snapshot).map(row=>row.length/3),[870,24049,4246,770,770])
  assert.equal(templateFit.length,22)
  assert.equal(templateFit.reduce((sum,row)=>sum+row.length-8,0),1198)
  assert.ok(templateFit.every(row=>Math.abs(Math.hypot(...row.slice(4,8))-1)<1e-5))
  await t.test('the Refine action preserves face and seam across a fresh worker',async()=>{
    await releaseCustomFit(b)
    const refinement=pipelines.combined.find(s=>s.kind===4).settings
    const r=await refineCustom(b,positions,triangles,f,{fitFace:true,keypoints,refinement})
    assert.equal(r.diagnostics.faceRetained,true)
    assert.deepEqual(r.diagnostics.passes.map(p=>p.stage),['Refine'])
    assert.deepEqual(r.gui,f.gui)
    assert.deepEqual(r.face,f.face)
    assert.notEqual(r.face.snapshot.head,f.face.snapshot.head)
    assert.deepEqual(r.faceDeltaCm,f.faceDeltaCm)
    assert.deepEqual(r.seamDeltasCm,f.seamDeltasCm)
    assert.deepEqual(r.reconstructedPositionsCm,f.reconstructedPositionsCm)
    const sf=await refineCustom(b,positions,triangles,r,{keypoints,refinement:{iterations:1,vertexWeight:0.1}})
    assert.deepEqual(sf.face.templateFit,r.face.templateFit)
    assert.deepEqual(sf.face.snapshot.joints,r.face.snapshot.joints)
    assert.deepEqual(sf.face.snapshot.eyeRight,r.face.snapshot.eyeRight)
    assert.notDeepEqual(sf.vertexDeltasCm,r.vertexDeltasCm)
  })
  await t.test('a manual facial pass starts from the previous PBM with the body locked',async()=>{
    const r=await fit({autoSolve:false,initial:f,settings:{iterations:0},faceSettings:{iterations:2}})
    assert.deepEqual(r.diagnostics.passes.map(p=>p.stage),['Face','AdaptNeck'])
    assert.ok(r.diagnostics.faceResumed)
    assert.deepEqual(r.gui,f.gui)
    assert.ok(Math.abs(r.diagnostics.face.initialMm-d.face.fitMm)<0.0001)
    assert.ok(r.diagnostics.face.pinMm<d.face.pinMm)
  })
  await t.test('a manual body adjustment retains the PBM when the face checkbox is off',async()=>{
    const r=await fit({autoSolve:false,initial:f,fitFace:false,settings:{iterations:1}})
    assert.equal(r.diagnostics.faceRetained,true)
    assert.deepEqual(r.face.templateFit,f.face.templateFit)
    assert.deepEqual(r.faceDeltaCm,f.faceDeltaCm)
    assert.ok(!r.diagnostics.passes.some(p=>p.stage==='Face'))
  })
})

test('a detached scan mouth stays seated through attachment import and smiles',async()=>{
  const head=await b.enableHead(),base=head.binding()
  const fresh=()=>Object.fromEntries(['joints','head','teeth','eyeLeft','eyeRight'].map(k=>[k,base[k].slice()]))
  const register=async snapshot=>{
    const bytes=writeScanFace(snapshot,!!head.migrateDental,!!head.migrateEye)
    return (await importScanFace(b,bytes)).head
  }
  const expected=await register(fresh()),s=fresh()
  for(let i=2;i<s.teeth.length;i+=3)s.teeth[i]+=3
  const jaw=base.jointNames.indexOf('FACIAL_C_Jaw')
  assert.ok(jaw>=0)
  s.joints[3*jaw+1]-=2
  const before=await register(s)
  const pose=(settings,expression)=>head.apply({positions:b.anchor},{...settings,expression,faceFidelity:true}).head
  const gap=(p,q)=>p.reduce((max,x,i)=>Math.max(max,Math.abs(x-q[i])),0)
  assert.ok(gap(pose(before,{}).teeth,pose(expected,{}).teeth)>.01)
  assert.equal(seatScanMouth(head,base,s),true)
  const repaired=await register(s)
  for(const expression of [{},{smile:.5},{smile:1},'smile',{jawOpen:.6}]){
    const control=pose(expected,expression),after=pose(repaired,expression)
    assert.ok(gap(after.teeth,control.teeth)<.00001)
    assert.ok(gap(after.anchor,control.anchor)<.00001)
  }
})
