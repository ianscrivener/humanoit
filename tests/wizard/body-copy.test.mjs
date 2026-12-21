import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {pairedTab} from './paired-tab.mjs'
import {createWizard,fittingTemplateId} from '../../src/wizard/model.js'

// Exercise the queue and lock with synthetic persisted state, no real editor.
const bundle=await build({
  stdin:{contents:`
    export {editorSession} from './src/automation/session.js'
    export {wizardCommand,snapshot} from './src/wizard/controller.js'
    export {bodyHints} from './src/wizard/body.js'
    export {storage} from './src/wizard/storage.js'
  `,resolveDir:process.cwd()},bundle:true,write:false,format:'esm',
  external:['../automation/review-capture.js','./local-hair.js','./portrait-fit.js'],
  plugins:[{name:'body-copy',setup(builder){
    builder.onResolve({filter:/^\.\//},({kind,importer,path})=>{
      if(kind==='dynamic-import'&&importer.endsWith('/automation/editor.js')&&path!=='./wizard.js')
        return {path,external:true}
    })
    builder.onLoad({filter:/\/wizard\/storage.js$/},()=>({contents:`
      export const storage={}
      export const loadWizard=()=>({state:storage.state,blobs:new Map()})
      export const saveWizard=()=>storage.beforeSave?.()
    `}))
    builder.onLoad({filter:/\/app\/project-catalog.js$/},()=>({contents:'export const projectStore={id:"folder"}'}))
    builder.onLoad({filter:/\/wizard\/photo-fit.js$/},()=>({contents:`
      export async function fitPhotos({ctx,checkCopy,signal,onBodySolved}){
        if(ctx.solve)await ctx.solve
        signal.throwIfAborted()
        checkCopy?.()
        onBodySolved({applied:!ctx.unchanged})
        if(ctx.unchanged)return 'No improvement'
        ctx.writes++
        return 'Applied'
      }
    `}))
  }}]
})
const source='data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64')
async function fixture(){
  const module=await import(source+'#'+crypto.randomUUID())
  const {storage}=module
  const state=storage.state=createWizard()
  state.started=true
  state.nodes.previews.outputs.template=fittingTemplateId
  state.images[fittingTemplateId]={id:fittingTemplateId,name:'Template',mimeType:'image/png'}
  state.nodes.previews.status='approved'
  state.nodes.body.status='ready'
  const ctx={s:{engine:'epic',targets:{21:44},angles:{}},origin:{file:'Copy.humanoit',version:'v1',folderId:'folder'},writes:0}
  return {...module,ctx,state}
}

test('Body polls observe same-revision edits and refits cannot cross documents around lock or persistence',async t=>{
  const {wizardCommand,snapshot,storage,bodyHints,ctx,state}=await fixture()
  const signal=new AbortController().signal,wizardId=state.id
  const poll=(since,waitMs)=>wizardCommand('humanoit_wizard_poll',{wizardId,since,waitMs},signal,ctx)
  const {revision}=await poll()
  const ticket=()=>{
    const nodes={...snapshot().nodes}
    bodyHints(ctx,nodes,true)
    const {editToken,expectedFile}=nodes.body.fitInputs
    return {type:'fitPhotos',nodeId:'body',refitOnCopy:true,editToken,expectedFile}
  }
  const update=(event,files=true)=>wizardCommand('humanoit_wizard_update',{wizardId,revision:snapshot().revision,event},signal,ctx,{files})
  assert.equal((await poll(revision)).state,undefined)
  const old=ticket()
  ctx.s.targets[21]=41
  assert.ok((await poll(revision)).state)
  await assert.rejects(update(old),/changed/)
  const wait=poll(revision,3000)
  setTimeout(()=>ctx.s.angles.hand_l=[0,1,0],30)
  assert.ok((await wait).state)
  await assert.rejects(update(ticket(),false),/project files/)
  const stale=ticket()
  ctx.s=structuredClone(ctx.s)
  await assert.rejects(update(stale),/changed/)
  const switchProject=()=>{ctx.origin={...ctx.origin,file:'Original.humanoit'};ctx.s=structuredClone(ctx.s)}
  Object.defineProperty(navigator,'locks',{configurable:true,value:{request:async(_,opts,start)=>{switchProject();return start()}}})
  t.after(()=>{delete navigator.locks})
  await assert.rejects(update(ticket()),/changed/)
  assert.equal(snapshot().revision,revision)
  delete navigator.locks
  ctx.origin.file='Copy.humanoit'
  storage.beforeSave=()=>{storage.beforeSave=null;switchProject()}
  await update(ticket())
  await poll()
  assert.equal(ctx.writes,0)
  assert.match(snapshot().nodes.body.summary,/changed/)
  ctx.origin.file='Copy.humanoit'
  await update(ticket())
  await poll()
  assert.equal(ctx.writes,1)
})

test('revoking file access after a refit receipt stops the solve before releasing artist pins',async t=>{
  const {editorSession,ctx,state,snapshot}=await fixture()
  ctx.files={folderId:'folder'}
  const solve=Promise.withResolvers()
  ctx.solve=solve.promise
  const {assistant,socket}=await pairedTab(t,editorSession,ctx)
  async function call(name,args={}){
    const id=crypto.randomUUID()
    await socket.onmessage({data:JSON.stringify({id,name,api:2,args:{wizardId:state.id,...args}})})
    assert.equal(socket.last.id,id)
    assert.ok(socket.last.result,socket.last.error)
    return socket.last.result
  }
  const {state:poll,revision}=await call('humanoit_wizard_poll')
  const {expectedFile,editToken}=poll.nodes.body.fitInputs
  await call('humanoit_wizard_update',{revision,event:{type:'fitPhotos',nodeId:'body',refitOnCopy:true,editToken,expectedFile}})
  assert.equal(snapshot().nodes.body.job,'fitPhotos')
  assistant.setPermission('files',false)
  solve.resolve()
  const body=(await call('humanoit_wizard_poll')).state.nodes.body
  assert.equal(ctx.writes,0)
  assert.equal(body.job,undefined)
  assert.match(body.summary,/interrupted/)
  assert.equal(assistant.paired,true)
  assistant.disable()
})

test('only completed Body jobs persist solve results across progress, including unchanged attempts',async()=>{
  const {wizardCommand,snapshot,ctx,state}=await fixture()
  const views=['front','side','back'].map(angle=>{
    const id=crypto.randomUUID()
    state.images[id]={id,name:angle,mimeType:'image/png'}
    state.nodes.previews.outputs['body-'+angle]=id
    return id
  })
  const signal=new AbortController().signal,wizardId=state.id
  const poll=()=>wizardCommand('humanoit_wizard_poll',{wizardId},signal,ctx)
  const finish=async()=>{
    let current=await poll()
    while(current.state.nodes.body.job)
      current=await wizardCommand('humanoit_wizard_poll',{wizardId,since:current.revision,waitMs:1500},signal,ctx)
    return current.state.nodes.body.bodySolve
  }
  const update=event=>wizardCommand('humanoit_wizard_update',{wizardId,revision:snapshot().revision,event},signal,ctx)
  const fit={type:'fitPhotos',nodeId:'body'}
  await poll()
  await update(fit)
  const first=await finish()
  assert.deepEqual(first,{views,revision:snapshot().revision,summary:'Applied',applied:true})
  await update({type:'progress',nodeId:'body',summary:'Resuming saved project'})
  assert.deepEqual((await poll()).state.nodes.body.bodySolve,first)
  ctx.unchanged=true
  await update(fit)
  assert.deepEqual(await finish(),{views,revision:snapshot().revision,summary:'No improvement',applied:false})
  assert.equal(ctx.writes,1)
})
