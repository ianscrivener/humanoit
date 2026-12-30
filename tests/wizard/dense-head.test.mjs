import test from 'node:test'
import assert from 'node:assert/strict'
import {Matrix4} from 'three'
import {commands} from '../../src/automation/headfit-protocol.js'
import {cleanup,headFit} from '../../src/automation/headfit.js'
import {runEditorCommand} from '../../src/automation/editor.js'
import {toolCatalog} from '../../src/automation/tool-catalog.js'
import {HEAD} from '../../src/head/archive.js'
import {encodeWrap} from '../../src/head/wrap.js'
import {anchors,point} from '../../src/precision/solve/surface.js'
import {verifyDenseFrame} from '../../src/precision/solve/dense-registration.js'
import {densePackets} from '../../scripts/precision/dense-packets.mjs'

const id=()=>crypto.randomUUID()
const marks=Array.from({length:7},(_,i)=>[200+i*40,270+i*43])
const worst={expression:{blink:.5},measured:13,degenerate:0,low:0,reversed:0,min:.62,vertices:[1,2,3]}
const motion={channel:'blink',steps:101,threshold:.07,extraPoses:16,flaggedSteps:0,worst,flags:[]}
const residual={samples:1,meanMm:.12,p90Mm:.12,maxMm:.12}
const wrap=encodeWrap(Float32Array.from({length:HEAD*3},(_,i)=>i===3?.12:0))
function session(workflow){
  const ctx={s:{engine:'epic',head:{preset:'neutral',expression:{smile:.2},values:{eyeWidth:1}}},origin:{},history:[],
    snapshot(){return structuredClone(this.s)},
    edit(fn,phase){assert.equal(phase,'commit');this.history.push(this.snapshot());fn(this.s)}}
  const store={id:'private',readMesh:async file=>new File(['mesh'],file)}
  const options={signal:new AbortController().signal,guard(){}}
  const dense={head:{preset:'other',wrap},accepted:true,
    report:{mode:'offsets',eligible:220,matched:1,moved:1,maxMoveMm:.12,protectedMoveMm:0,rejected:{},
      applied:true,reason:null,before:residual,after:{...residual,meanMm:0,p90Mm:0,maxMm:0},guard:{clean:true,poses:7,restorations:0}},
    review:{motion:structuredClone(motion),jaw:{...structuredClone(motion),channel:'jawOpen'},contact:null,
      safetyFlags:[],addedPoints:0}}
  let weights
  const process=async(ctx,file,item,args)=>{
    if(!args.dense)return {sha256:'e'.repeat(64)}
    if(args.dense.view){
      assert.equal(file,null)
      if(workflow)item.workflow=workflow
      weights=args.dense.options.weights
      return {mask:{eligible:220,feathered:65,mmPerPixel:.3}}
    }
    if(args.fieldId){
      assert.equal(file,null)
      assert.equal(args.dense.options.offsetsMm.length,3*HEAD)
      assert.equal(args.dense.options.offsetsMm[3],Math.fround(.12))
    }else{
      assert.equal(file.name,'scan.glb')
      assert.deepEqual(args.marks,marks)
    }
    if(workflow)return {dense,registration:{matrix:new Matrix4().toArray(),offset:[0,0,0]},rms:.2}
    return {dense}
  }
  async function call(tool,input={}){
    const name='humanoit_'+tool
    const args=commands[name].inputSchema.parse(input)
    return commands[name].outputSchema.parse(await headFit(ctx,name,args,options,store,process,()=>({data:'YWJj',mimeType:'image/png'})))
  }
  const stage=async maskId=>{
    let fieldId
    for(const args of densePackets(maskId,Float32Array.from({length:HEAD*3},(_,i)=>i===3?.12:0))){
      const result=await call('stage_head_field',{...args,...(fieldId&&{fieldId})})
      fieldId=result.fieldId
    }
    return fieldId
  }
  return {ctx,store,dense,call,stage,get weights(){return weights}}
}

test('dense controls are discoverable and reject incomplete or ambiguous jobs',()=>{
  const tools=toolCatalog()
  for(const name of ['head_mask','stage_head_field','fit_dense_head']){
    const tool=tools.find(t=>t.name==='humanoit_'+name)
    assert.equal(tool.inputSchema.type,'object')
    assert.ok(!tool.outputSchema.properties.image)
  }
  const schema=commands.humanoit_fit_dense_head.inputSchema,maskId=id(),fieldId=id(),overviewId=id()
  for(const args of [{maskId},{maskId,overviewId},{maskId,marks},{maskId,fieldId,marks},{maskId,fieldId,overviewId},
    {maskId,overviewId,marks,maxDistanceMm:9},{maskId,fieldId,strength:2}])assert.ok(!schema.safeParse(args).success)
  const brush=commands.humanoit_head_mask.inputSchema
  assert.equal(brush.parse({view:'under'}).lips,.9)
  for(const stroke of [{vertex:HEAD},{view:'left',points:[[900,12]]},{vertices:[]},{vertex:1,vertices:[1]}]){
    assert.ok(!brush.safeParse({strokes:[stroke]}).success)
  }
})

test('previews require both local permissions, even without a source mesh',t=>{
  const old=globalThis.document
  globalThis.document={querySelector:()=>null}
  t.after(()=>{if(old)globalThis.document=old;else delete globalThis.document})
  for(const [name,args] of [['head_mask',{}],['fit_dense_head',{maskId:id(),fieldId:id()}]]){
    const run=grants=>runEditorCommand({},'control','humanoit_'+name,args,grants)
    assert.throws(()=>run({files:true}),/viewport captures/)
    assert.throws(()=>run({capture:true}),/project files/)
  }
})

test('a soft brush, packed mask and staged field make one undoable head-only change',async()=>{
  const s=session(),before=s.ctx.snapshot()
  const weights=Buffer.alloc(HEAD,255)
  weights[4]=50
  const {maskId}=await s.call('head_mask',{view:'left',start:'empty',weightsU8:weights.toString('base64'),
    strokes:[{view:'under',points:[[480,375]],strength:-.3,radiusMm:18}]})
  assert.equal(s.weights[4],Math.fround(50/255))
  const fieldId=await s.stage(maskId)
  const {fitId}=await s.call('fit_dense_head',{maskId,fieldId})
  assert.ok(fitId)
  assert.deepEqual(before,s.ctx.s)
  await s.call('apply_head_fit',{fitId})
  assert.deepEqual(s.ctx.s.head,{...before.head,wrap})
  assert.deepEqual(s.ctx.history,[before])
  await assert.rejects(s.call('apply_head_fit',{fitId}),/overview/)
})

test('a new mask, changed folder, character, or revoked grant invalidates previous tools',async()=>{
  for(const edit of [s=>s.call('head_mask'),s=>s.store.id='elsewhere',s=>s.ctx.s.head.values.eyeWidth++,s=>cleanup(s.ctx)]){
    const s=session(),{maskId}=await s.call('head_mask'),fieldId=await s.stage(maskId)
    const {fitId}=await s.call('fit_dense_head',{maskId,fieldId})
    await edit(s)
    await assert.rejects(s.call('fit_dense_head',{maskId,fieldId}))
    await assert.rejects(s.call('apply_head_fit',{fitId}))
    assert.equal(s.ctx.history.length,0)
  }
})

test('unsafe movement, skipped poses, and oversized projects cannot get an apply token',async()=>{
  for(const flag of [d=>d.review.jaw.worst.reversed++,d=>d.review.motion.flaggedSteps++,
    d=>d.report.protectedMoveMm=.1,d=>d.review.safetyFlags.push('openLips'),d=>d.report.guard.clean=false,d=>d.accepted=false]){
    const s=session(),{overviewId}=await s.call('head_overview',{file:'scan.glb'})
    const {maskId}=await s.call('head_mask')
    const preview=()=>s.call('fit_dense_head',{maskId,overviewId,marks})
    const {fitId}=await preview()
    assert.ok(fitId)
    flag(s.dense)
    assert.equal((await preview()).fitId,null)
    await assert.rejects(s.call('apply_head_fit',{fitId}),/fitId/)
  }
  const s=session()
  s.ctx.s.name='a'.repeat(1950000)
  const {maskId}=await s.call('head_mask'),fieldId=await s.stage(maskId)
  await assert.rejects(s.call('fit_dense_head',{maskId,fieldId}),/cannot be saved/)
  assert.equal(s.ctx.history.length,0)
})

test('a wizard-linked preflight refusal reports diagnostics without recording or reusing an unmeasured frame',async()=>{
  for(const [status,flag] of [['mismatch','registrationMismatch'],['insufficient','registrationUncertain']]){
    const measured=[]
    const s=session({check(){},measured:result=>measured.push(result)})
    const {overviewId}=await s.call('head_overview',{file:'scan.glb'})
    const {maskId}=await s.call('head_mask')
    const preview=()=>s.call('fit_dense_head',{maskId,overviewId,marks})
    const frameCheck={status,samples:100,heldOut:23,beforeMm:3,afterMm:.4,
      displacementMm:6,rotationDeg:0,scale:1,improvedFraction:.9}
    const {report,review}=s.dense
    Object.assign(report,{mode:'scan',frameCheck,matched:0,moved:0,maxMoveMm:0,applied:false,
      reason:'Check scan registration.',before:null,after:null,guard:{clean:false}})
    review.safetyFlags=['noSafeChange',flag]
    s.dense.accepted=false
    const refused=await preview()
    assert.equal(refused.fitId,null)
    assert.equal(refused.dense.frameCheck.status,status)
    assert.ok(refused.safetyFlags.includes(flag))
    assert.equal(refused.final,undefined)
    assert.equal(measured.length,0)
    await assert.rejects(s.call('verify_head',{overviewId}),/supply seven marks/)
    assert.equal(s.ctx.history.length,0)

    // The same overview can be corrected and measured without restarting.
    frameCheck.status='pass'
    Object.assign(report,{matched:1,moved:1,maxMoveMm:.12,applied:true,reason:null,
      before:residual,after:residual,guard:{clean:true}})
    const All={n:1,mean:.1,p90:.1,withinMm:{'0.5':1,'1':1,'2':1}}
    Object.assign(review,{samples:1,final:{All},safetyFlags:[]})
    s.dense.accepted=true
    const valid=await preview()
    assert.ok(valid.fitId)
    assert.deepEqual(measured,[valid])
  }
})

test('a supplied scan frame must match the mesh, turn, wearer and freshly cast landmarks',()=>{
  const identity={sha256:'f'.repeat(64),turn:270,offset:[0,0,0]}
  const positions=new Float64Array(3*HEAD)
  anchors.forEach(([i],k)=>positions.set([k*.015,1.68,.1],3*i))
  const matrix=new Matrix4().toArray(),landmarks=anchors.map(([i])=>({i,target:point(positions,i).toArray()}))
  const fresh={matrix,landmarks}
  const frame={sha256:identity.sha256,turn:270,registration:{matrix,offset:identity.offset,rms:8}}
  assert.equal(verifyDenseFrame(frame,identity,fresh,positions).rms,0)
  for(const changes of [{sha256:'c'.repeat(64)},{turn:0},{offset:[1,0,0]}])
    assert.throws(()=>verifyDenseFrame(frame,{...identity,...changes},fresh,positions))
  frame.registration.matrix=new Matrix4().makeTranslation(25,0,0).toArray()
  frame.registration.rms=0
  assert.throws(()=>verifyDenseFrame(frame,identity,fresh,positions),/misses/)
})
