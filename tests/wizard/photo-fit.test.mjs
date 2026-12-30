import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {createWizard,previewSlots} from '../../src/wizard/model.js'

// Keep the real Auto Align dispatch and commit. Synthetic detectors and
// solvers let these checks run without a camera, a body or landmark packages.
const mocks={
  'drawing-display':'export const drawingDisplay=()=>null',
  'fit-drawing':'export const fitDrawing=()=>null',
  drawing:'export const readDrawing=()=>null,drawingView=()=>null',
  controls:'export const faceControls=()=>null,extremityControls=()=>null',
  packages:'export function packageStatus(){throw Error("Unexpected package check")}',
  detect:'export const detect=async image=>({src:image.src}),detectHead=detect,hipCrop=detect',
  features:`export function createView(ctx,pair,data){
    ctx.inputs.push([pair.angle,data.src,pair.item().flip])
    return {angle:pair.angle,key:pair.key,marks:[],spans:[],measure:()=>({placement:{x:999}})}
  }`,
  'fit-body':`export async function fitBody(ctx,state,views,modes){
    ctx.candidate=structuredClone(state)
    return {state:{...state,targets:{...state.targets,width:42}},results:modes.map(mode=>({mode,changed:ctx.rejectFit?0:1}))}
  }`,
  'fit-face':`export async function fitFace(ctx,state,views){
    return {state:{...state,head:{shape:2}},info:{mode:'face',changed:1},
      placements:views.map(view=>[view.key,{x:999}])}
  }`,
  'fit-iris':'export const fitIris=async()=>null',
  'iris-height':'export const neutralEyes=()=>true,irisPositions=()=>({height:1})'
}
const bundle=await build({
  entryPoints:['src/wizard/photo-fit.js'],bundle:true,write:false,format:'esm',
  plugins:[{name:'synthetic-fit',setup(builder){
    builder.onLoad({filter:/\/(platform|auto-align)\/[^/]+\.js$/},({path})=>{
      const source=mocks[path.split('/').pop().slice(0,-3)]
      if(source)return {contents:source}
    })
  }}]
})
const {fitPhotos}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

function fixture(t,nodeId='body'){
  const state=createWizard(),controller=new AbortController()
  state.started=true
  state.nodes.previews.status='approved'
  state.nodes[nodeId].status='working'
  for(const slot of previewSlots){
    state.nodes.previews.outputs[slot]=slot
    state.images[slot]={id:slot}
  }
  const ctx={
    s:{engine:'epic',head:{},look:{drawingFit:true},attachments:{referenceFront:{x:12}}},
    body:{engine:'epic'},motion:{},dom:{busy:{}},stage:{figure:{geometry:{boundingBox:{max:{y:1.7}}}}},
    inputs:[],writes:[],notify(){},draw(){},fitIdentity(){},snapshot(){return structuredClone(this.s)},
    async task(label,fn){
      this.loading=true
      try{return await fn()}finally{this.loading=false;this.afterSolve?.()}
    },
    edit(write,phase,options){this.writes.push({phase,options});write(this.s)}
  }
  globalThis.Image=class{async decode(){}}
  globalThis.window=new EventTarget()
  globalThis.document={createElement:()=>({append(image){this.image=image},querySelector(){return this.image}})}
  t.after(()=>{delete globalThis.Image;delete globalThis.document;delete globalThis.window})
  return {ctx,state,nodeId,imageUrl:id=>'blob:'+id,controller,signal:controller.signal}
}

test('body and head photo fits apply one native edit each and leave original references untouched',async t=>{
  const options=fixture(t),{ctx,state}=options
  const edits=[]
  options.onBodySolved=r=>edits.push(r)
  const body=await fitPhotos(options)
  assert.match(body,/Pose.*Body/)
  assert.equal(ctx.s.pose,'t')
  assert.equal(ctx.s.targets.width,42)
  assert.deepEqual(ctx.inputs,[['Front','blob:body-front',false],['Side','blob:body-side',false],['Back','blob:body-back',false]])
  state.nodes.head.status='working'
  ctx.inputs=[]
  const head=await fitPhotos({...options,nodeId:'head'})
  assert.match(head,/Face/)
  assert.deepEqual(edits,[{applied:true}])
  assert.equal(ctx.s.head.shape,2)
  assert.deepEqual(ctx.inputs,[['Front','blob:face-front',false],['Left','blob:face-side',false]])
  assert.deepEqual(ctx.s.attachments,{referenceFront:{x:12}})
  assert.deepEqual(ctx.writes.map(w=>[w.phase,w.options.measure]),[['commit',true],['commit',false]])
})

test('cancellation and an in-place change after the solve prevent any commit',async t=>{
  const options=fixture(t),{ctx,controller}=options
  ctx.afterSolve=()=>{ctx.s.name='Changed while fitting'}
  await assert.rejects(fitPhotos(options),/project changed/)
  ctx.afterSolve=()=>controller.abort()
  await assert.rejects(fitPhotos(options),{name:'AbortError'})
  assert.equal(ctx.writes.length,0)
})

test('rejects locked, paused, missing or external inputs without invoking a detector',async t=>{
  const options=fixture(t),{ctx,state}=options
  ctx.s.rig={}
  await assert.rejects(fitPhotos(options),/unrigged/)
  delete ctx.s.rig
  state.paused=true
  await assert.rejects(fitPhotos(options),/resume/)
  state.paused=false
  await assert.rejects(fitPhotos({...options,imageUrl:()=>'/external.png'}),/unavailable/)
  delete state.nodes.previews.outputs['body-front']
  await assert.rejects(fitPhotos(options),/separate fitting image/)
  assert.deepEqual(ctx.inputs,[])
})

test('artist pins and custom stance survive by default, opt-in refit keeps portrait angles and estimates',async t=>{
  const options=fixture(t),{ctx}=options
  Object.assign(ctx.s,{targets:{1:80,2:60},fitTargets:{1:78,2:60},solved:[1],pose:'a',amount:50,
    angles:{head:[1,2,3],upperarm_l:[0,1,0]},translations:{root:[1,2,3]},poseOffsets:{root:[0,0,0,0,0,0]},
    poseGround:1,footContact:{},fittedArms:true})
  const before=structuredClone(ctx.s)
  assert.match(await fitPhotos(options),/Kept 1 artist pin and custom stance/)
  assert.deepEqual(ctx.candidate,before)
  assert.deepEqual(ctx.s.angles,before.angles)
  ctx.s=structuredClone(before)
  assert.match(await fitPhotos({...options,refitOnCopy:true,checkCopy(){}}),/Released 1 pin/)
  assert.deepEqual(ctx.candidate.targets,{2:60})
  assert.deepEqual(ctx.candidate.fitTargets,{2:60})
  assert.equal(ctx.candidate.solved,null)
  assert.deepEqual(ctx.s.angles,{head:[1,2,3]})
  assert.equal(ctx.s.pose,'t')
  assert.equal(ctx.s.amount,100)
  assert.equal(ctx.s.poseOffsets,null)
  assert.deepEqual(ctx.s.translations,{})
  assert.equal(ctx.s.poseGround,undefined)
  assert.equal(ctx.s.targets[1],undefined)
  assert.equal(ctx.writes.length,2)
})

test('an untouched starting stance moves to T with height and sex still pinned',async t=>{
  for(const pose of ['asianFitted','asianReference','relaxed']){
    const options=fixture(t),{ctx}=options
    Object.assign(ctx.s,{targets:{0:183,28:-1.4},pose,angles:{}})
    const summary=await fitPhotos(options)
    assert.match(summary,/Kept 2 artist pins\./)
    assert.doesNotMatch(summary,/custom stance/)
    assert.equal(ctx.s.pose,'t')
    assert.equal(ctx.s.targets[0],183)
    assert.equal(ctx.s.targets[28],-1.4)
  }
  const options=fixture(t),{ctx}=options
  Object.assign(ctx.s,{pose:'asianFitted',angles:{upperarm_l:[0,4,0]}})
  assert.match(await fitPhotos(options),/custom stance/)
  assert.equal(ctx.s.pose,'asianFitted')
})

test('rejected or cancelled copy refits leave original constraints untouched',async t=>{
  const options={...fixture(t),refitOnCopy:true,checkCopy(){}},{ctx}=options
  Object.assign(ctx.s,{targets:{1:80},pose:'stride',angles:{hand_r:[0,1,2]}})
  const before=structuredClone(ctx.s)
  let outcome
  options.onBodySolved=r=>{outcome=r}
  ctx.rejectFit=true
  assert.match(await fitPhotos(options),/Kept original/)
  assert.equal(outcome.applied,false)
  ctx.rejectFit=false
  ctx.afterSolve=()=>options.controller.abort()
  await assert.rejects(fitPhotos(options),{name:'AbortError'})
  assert.equal(ctx.writes.length,0)
  assert.deepEqual(ctx.s,before)
})

test('final measurements use fresh signed sections and vertical arm displacement',async()=>{
  const {bodyResiduals}=await import('../../src/app/auto-align/body-residuals.js')
  const view={angle:'Front',marks:[{key:15,id:0,photo:{y:.1}}],pointFor:()=>()=>({y:.58}),
    measure:()=>({placement:{y:0,height:1}}),
    sample(){this.spans=[{region:'torso0.61',width:.31,lo:-.15,hi:.15},{region:'calf00.34',width:.08,lo:-.05,hi:.05}]}}
  assert.match(bodyResiduals([view],{}),/wrist L 20 mm low.*calf -20.*waist \+10/)
  assert.match(bodyResiduals([],{}),/No reliable/)
})

test('captured empty frames and support locks are protected even at full T stance',async t=>{
  const options=fixture(t),{ctx}=options
  Object.assign(ctx.s,{pose:'t',amount:100,angles:{},translations:{},poseOffsets:{}})
  await assert.rejects(fitPhotos({...options,refitOnCopy:true}),/working copy/)
  ctx.supports=new Map([['hand_l',{}]])
  await assert.rejects(fitPhotos(options),/support locks/)
  ctx.supports.clear()
  ctx.afterSolve=()=>ctx.supports.set('foot_r',{})
  await assert.rejects(fitPhotos(options),/changed/)
  assert.equal(ctx.writes.length,0)
  ctx.afterSolve=null
  ctx.supports.clear()
  assert.match(await fitPhotos(options),/custom stance/)
  assert.deepEqual(ctx.s.poseOffsets,{})
  await fitPhotos({...options,refitOnCopy:true,checkCopy(){}})
  assert.equal(ctx.s.poseOffsets,null)
})
