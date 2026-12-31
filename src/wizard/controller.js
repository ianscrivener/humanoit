import {bodyEdit,bodyViews,checkBodyCopy} from './body.js'
import {jobFailure,moduleFailure} from '../platform/module-errors.js'
import {isApparel} from './apparel.js'
import {bindApparel,ensureApprovedOutfit,retainVerifiedFits} from './apparel-binding.js'
import {CommandError} from '../automation/errors.js'
import {projectStore} from '../app/project-catalog.js'
import {captureBranchId,checkSubmission,createWizard,fitReferences,fittingTemplateId,isBranchReview,previewsComplete,reduceWizard,restoreBranchDecisions} from './model.js'
import {loadWizard,saveWizard} from './storage.js'
import {generate,generationPlan} from './generation.js'
import {checkHeadOrder,headStamp,faceViews} from './head.js'
import {scan,saveScan} from './scan.js'

// The browser is the only writer. User and MCP edits share a queue, but long
// provider requests run outside it so feedback and pause remain available.
let state,opening,restored=false,tail=Promise.resolve()
const listeners=new Set(),jobs=new Map(),urls=new Map(),blobs=new Map()
export const subscribe=fn=>{listeners.add(fn);return ()=>listeners.delete(fn)}
export const snapshot=()=>state
export const imageUrl=id=>urls.get(id)||''
export function downloadScan(id){
  const file=blobs.get(id)
  if(!file)return
  const link=document.createElement('a')
  link.href=imageUrl(id)
  link.download=file.name||'scan.glb'
  link.click()
}
function enqueue(fn){
  const result=tail.then(fn)
  tail=result.catch(()=>{})
  return result
}
function show(next,added){
  const kept=new Set(Object.keys(next.images))
  for(const node of Object.values(next.nodes))if(node.scanId)kept.add(node.scanId)
  for(const [id,url] of urls)if(!kept.has(id)){
    URL.revokeObjectURL(url)
    urls.delete(id)
    blobs.delete(id)
  }
  for(const [id,file] of added)if(kept.has(id)&&!urls.has(id)){
    blobs.set(id,file)
    urls.set(id,URL.createObjectURL(file))
  }
  state=next
  for(const listener of listeners)listener()
  return next
}
function interruptionSummary(node){
  const warning='Request interrupted. Check the project and any submitted jobs before retrying.'
  return node.summary?(warning+' Last update · '+node.summary).slice(0,500):warning
}
function interrupted(node){
  delete node.job
  node.summary=interruptionSummary(node)
  if(node.status==='paused')node.resumeStatus='error'
  else node.status='error'
}
async function commit(next,added=new Map()){
  const used=new Set()
  if(next.previousTemplate)used.add(next.previousTemplate)
  for(const node of Object.values(next.nodes)){
    for(const id of Object.values(node.outputs))used.add(id)
    for(const message of node.messages)for(const id of message.images)used.add(id)
  }
  next.images=Object.fromEntries([...used].map(id=>[id,next.images[id]]))
  const stopped=[]
  for(const [id,job] of jobs){
    const node=next.nodes[id]
    if(next.id!==state.id||!node?.job||next.paused||node.status==='paused'||
      (job.grant&&!next[job.grant])){
      if(node?.job)interrupted(node)
      stopped.push(id)
    }
  }
  // Provider choices belong to this wizard. Research hair is a tab-only opt-in.
  await saveWizard(state??null,{...next,allowHair:false},added)
  for(const id of stopped){
    const job=jobs.get(id)
    jobs.delete(id)
    job.controller.abort()
  }
  return show(next,added)
}

async function attach(before,event,added){
  const images={...before.images},ids=[]
  for(const file of event.files){
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||!file.size||file.size>12*1024*1024)
      throw Error('Choose PNG, JPEG or WebP images up to 12 MB each.')
    const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer())
    const signature=String.fromCharCode(...bytes)
    const mime=signature.startsWith('\x89PNG\r\n\x1a\n')?'image/png':
      signature.startsWith('\xff\xd8\xff')?'image/jpeg':
      signature.startsWith('RIFF')&&signature.endsWith('WEBP')?'image/webp':null
    if(file.type!==mime)throw Error('The file does not match its image format.')
    const bitmap=await createImageBitmap(file).catch(()=>null)
    if(!bitmap)throw Error('Cannot decode this image. Choose another file.')
    const pixels=bitmap.width*bitmap.height
    bitmap.close()
    if(pixels>48e6)throw Error('Choose images up to 48 megapixels.')
    const id=crypto.randomUUID()
    images[id]={id,mimeType:file.type,name:file.name.slice(0,200)}
    ids.push(id)
    added.set(id,file)
  }
  return reduceWizard({...before,images},{...event,images:ids,time:Date.now()})
}
// Install the editor asset as a normal local attachment, including for MCP
// image reads. Never restart a saved step or discard an older user upload.
async function installTemplate(next,added,signal){
  const {outputs}=next.nodes.previews
  if(outputs.template===fittingTemplateId)return false
  const response=await fetch('/wizard/fitting-template.png',{signal,redirect:'error'})
  const blob=await response.blob()
  if(!response.ok||blob.type!=='image/png')throw Error('Cannot load the built-in fitting template. Reload the editor.')
  const file=new File([blob],'fitting-template.png',{type:blob.type})
  if(outputs.template)next.previousTemplate=outputs.template
  next.images={...next.images,[fittingTemplateId]:{id:fittingTemplateId,mimeType:file.type,name:file.name}}
  outputs.template=fittingTemplateId
  added.set(fittingTemplateId,file)
  return true
}
async function fresh(){
  const next=createWizard(),added=new Map()
  await installTemplate(next,added)
  return commit(next,added)
}
export const newWizard=()=>enqueue(fresh)
const jobLock=id=>'humanoit.wizard.jobs.'+id

// Earlier versions could finish the sheet and leave it running or unlock
// fitting without review. Recover that decision only before fitting has begun.
function restorePreviewDecision({nodes}){
  const node=nodes.previews
  if(!['ready','working','done'].includes(node.status)||node.job||node.rejectedOutputs||
    !previewsComplete(node))return false
  // Old rejections only recorded this summary. Keep the decision even after
  // a worker replaces the summary with its next progress report.
  if(node.summary==='Changes requested'){
    if(node.status==='done')return false
    node.rejectedOutputs=node.outputs
    return true
  }
  const downstream=Object.values(nodes).filter(n=>n!==node&&n!==nodes.ideation)
  if(downstream.some(n=>!['locked','ready'].includes(n.status)||n.job||n.scanId||n.summary||
    n.agents.length||Object.keys(n.outputs).length||n.id.startsWith('apparel-')))return false
  for(const child of downstream)child.status='locked'
  node.status='review'
  node.summary||='Review the ten views before fitting.'
  return true
}

// Called inside the write queue by both the dialog and a reconnected assistant.
// Only the dialog can create a new workflow. Never touch a different wizard.
async function restore(wizardId,signal){
  const stored=await loadWizard()
  signal?.throwIfAborted()
  if(!stored||wizardId!==undefined&&stored.state.id!==wizardId)return
  const next={instructionsCopied:false,...stored.state,allowHair:false}
  // Agent progress survives a reload. Only a job owned by a lost editor
  // needs intervention, and replaying one could bill or edit a second time.
  const pending=Object.values(next.nodes).filter(node=>node.job)
  const templateChanged=await installTemplate(next,stored.blobs,signal)
  const previewChanged=restorePreviewDecision(next)
  const branchChanged=restoreBranchDecisions(next)
  if(templateChanged||previewChanged||branchChanged||pending.length){
    async function recover(){
      signal?.throwIfAborted()
      for(const node of pending)interrupted(node)
      next.revision++
      await saveWizard(stored.state,next,stored.blobs)
    }
    if(navigator.locks)await navigator.locks.request(jobLock(next.id),{ifAvailable:true},lock=>{
      if(!lock)throw new CommandError('This wizard is working in another tab. Use that editor to check progress.')
      return recover()
    })
    else await recover()
  }
  restored=true
  return show(next,stored.blobs)
}
export function openWizard(){
  if(state)return Promise.resolve(state)
  return opening??=enqueue(async()=>state||await restore()||fresh()).finally(()=>opening=null)
}
async function apply(event,signal,ctx){
  const {nodeId,type}=event
  if(jobs.has(nodeId)&&!['pause','message','reply','restart'].includes(type))
    throw Error('Wait for this request to finish or pause it first.')
  const added=new Map()
  const next=event.files?.length?await attach(state,event,added):
    reduceWizard(state,{...event,time:Date.now()})
  if(ctx)await retainVerifiedFits(ctx,next.nodes)
  signal?.throwIfAborted()
  return commit(next,added)
}
export const dispatch=event=>enqueue(()=>apply(event))

// This action is intentionally absent from the MCP event schema. The artist
// can accept the visible draft without supplying any reviewer credentials.
export function approveApparel(ctx,shown,event){
  return enqueue(async()=>{
    const node=state.nodes[event.nodeId]
    if(shown.id!==state.id||shown.revision!==state.revision||!node||
      !['acceptDraft','approve'].includes(event.type))throw Error('Check the latest garment comparison first.')
    if(['assembly','result'].includes(node.id)&&event.type==='approve'){
      await ensureApprovedOutfit(ctx,state.nodes)
      return apply(event)
    }
    if(node.id==='head'&&event.type==='acceptDraft')return apply({...event,stamp:await headStamp(ctx)})
    if(!isApparel(node.id))throw Error('Choose a garment or Clothing.')
    if(!node.apparel&&event.type==='approve')return apply(event) // pending pre-evidence review
    return apply(await bindApparel(ctx,state.nodes,event))
  })
}

// Only captures made here can populate protected proof slots. A Dynamic
// solve can take minutes. Leave feedback, pause and cancellation available
// while it runs and discard the result on a concurrent edit.
async function apparelCapture(name,args,signal,ctx,options){
  const {wizardId,revision,nodeId,feature,referenceRoi}=args.wizard
  const detail=name==='humanoit_capture_garment_detail'
  const kind=detail?(args.lighting==='sweep'?'light':'detail'):'motion-'+args.angle
  const request={type:'apparelProof',nodeId,feature,kind}
  async function check(){
    signal.throwIfAborted()
    options.guard()
    const node=state?.nodes[nodeId]
    if(!node||state.id!==wizardId||state.revision!==revision||state.paused||node.job||
      !['ready','working','error'].includes(node.status))
      throw new CommandError('Wizard changed. Poll and check the active garment before capturing.')
    const a=node.apparel
    if(!a?.maker||!a.layerIds.length||detail&&(!a.layerIds.includes(args.id)||!a.features.includes(feature))||
      !detail&&!a.motion)
      throw new CommandError('Use the current apparelBrief layer, feature and evidence type.')
    const event=await bindApparel(ctx,state.nodes,request)
    if(event.stamp!==a.stamp)throw new CommandError('Garment changed. Publish a new fit-preview first.')
    return event
  }
  try{
    await enqueue(check)
    const {previewFile}=await import('../automation/wizard.js')
    let result,meta
    if(detail){
      const {captureGarmentDetail}=await import('../automation/garment-capture.js')
      const refs=fitReferences(state.nodes,nodeId)
      const ref=blobs.get(args.angle==='front'?refs?.front:refs?.side)
      result=await captureGarmentDetail(ctx,args,options,ref)
      meta={layerId:args.id,angle:args.angle,cameraKey:result.cameraKey,roi:result.roi,referenceRoi:referenceRoi??result.roi}
    }else{
      const {checkGarmentMotion}=await import('../automation/controls.js')
      result=await checkGarmentMotion(ctx,args,options.guard,options.progress)
      meta={angle:args.angle,backend:result.backend,routine:result.routine,times:result.times}
    }
    const file=previewFile(result.image,kind)
    return await enqueue(async()=>{
      const event=await check()
      const added=new Map()
      const next=await attach(state,{...event,meta,files:[file]},added)
      await check()
      await commit(next,added)
      const {image,...metadata}=result
      return {...metadata,id:wizardId,revision:next.revision}
    })
  }catch(error){
    if(error.constructor===Error)throw new CommandError(error.message)
    throw error
  }
}

// Take the comparison in the same serialized operation as the handoff. The
// caller can request review, but cannot supply or overwrite its evidence.
async function submitComparison(ctx,event,options){
  const {nodeId}=event
  if(event.type!=='compare')checkSubmission(state,event)
  const ids=fitReferences(state.nodes,nodeId)
  const reference={front:blobs.get(ids?.front),side:blobs.get(ids?.side)}
  if(!reference.front||!reference.side)throw Error('Check the approved front and side reference images.')
  const {signal,guard,progress}=options
  const {origin,s}=ctx
  const lastEdit=ctx.undo?.at(-1)
  function check(){
    guard()
    signal.throwIfAborted()
    if(ctx.origin!==origin||ctx.s!==s||ctx.undo?.at(-1)!==lastEdit||ctx.loading||ctx.pending)
      throw Error('The character changed while preparing the comparison. Submit again when ready.')
  }
  check()
  progress?.('Capturing front and side for review…')
  const [{captureBranch},{comparisonSheet}]=await Promise.all([
    import('../automation/review-capture.js'),import('./comparison.js')
  ]).catch(error=>{
    const message=moduleFailure(error)
    if(message)throw new CommandError(message)
    throw error
  })
  check()
  const target=captureBranchId(nodeId)
  const result=await captureBranch(ctx,target,{...options,bodyReview:event.type!=='fitPreview'})
  check()
  const headFrame=event.type==='fitPreview'?event.headFrame:state.nodes[nodeId].headFrame
  const file=await comparisonSheet({nodeId:target,reference,result,signal,headFrame,draft:event.type==='fitPreview'})
  const added=new Map()
  const next=await attach(state,{...event,files:[file]},added)
  if(nodeId==='head'&&event.stamp&&await headStamp(ctx)!==event.stamp)
    throw new CommandError('The face changed during capture. Check the fit again.')
  if(nodeId!=='head'&&event.stamp&&(await bindApparel(ctx,state.nodes,event)).stamp!==event.stamp)
    throw new CommandError('The garment changed during capture. Check the fit again.')
  check()
  return commit(next,added)
}

// Old projects can have a completed pass without a comparison. An explicit
// click takes the current editor views rather than guessing at load time.
export function compareExisting(ctx,shown,nodeId){
  return enqueue(()=>{
    const node=state.nodes[nodeId]
    if(shown.id!==state.id||state.paused||!node?.legacyReview||node.status!=='review')
      throw Error('Check the current review before comparing.')
    return submitComparison(ctx,{type:'compare',nodeId},{signal:new AbortController().signal,guard(){},progress(){}})
  })
}

// Only the explicit Approve action can launch a paid job from the graph.
// Merely opening, restoring, polling or enabling 3D scans never starts one.
export function approveViews(ctx,shown){
  return enqueue(async()=>{
    if(state.id!==shown.id||state.revision!==shown.revision)
      throw Error('The previews changed. Review the current views before approving.')
    const signal=ctx.assistant.scanSignal
    const approved=await apply({type:'approve',nodeId:'previews'})
    if(!approved.tripo||approved.nodes.head.status!=='ready'||!signal||signal.aborted)return approved
    try{return await begin({type:'scan',nodeId:'head'},signal,ctx)}
    catch(error){
      if(jobs.has('head'))throw error
      return apply({type:'progress',nodeId:'head',status:'error',summary:error.message.slice(0,500)})
    }
  })
}

const grants={generate:'allowGeneration',scan:'tripo',fitHair:'allowHair',fitPhotos:null,fitPortrait:null}
function begin(event,signal,ctx,options={}){
  const checkCopy=event.refitOnCopy?()=>checkBodyCopy(ctx,event,options.files,projectStore):undefined
  checkCopy?.()
  const {nodeId,type}=event
  const edits=type==='fitHair'||type==='fitPhotos'||type==='fitPortrait'
  if(jobs.has(nodeId))throw Error('Wait for the current request to finish.')
  checkHeadOrder(state,event)
  if(edits){
    if(type==='fitHair'&&!state.allowHair)throw Error('Ask the user to enable internal research hair in the Hair node.')
    if(Array.from(jobs.values()).some(job=>job.edits))throw Error('Wait for the current editor fit to finish.')
  }else if(type==='scan'){
    if(!state.tripo)throw Error('Enable 3D scans in New Human first.')
    if(!projectStore||projectStore.connected===false)throw Error('Connect a Projects folder before scanning.')
  }else{
    if(!state.allowGeneration)throw Error('Enable image generation in New Human first.')
    generationPlan({...event,state})
  }
  const name=event.job||type
  const summary=edits?'Fitting '+(event.stage||nodeId)+'…':type==='scan'?'Preparing 3D scan…':'Generating '+name+'…'
  const next=reduceWizard(state,{type:'progress',nodeId,summary})
  next.nodes[nodeId].job=name
  const controller=new AbortController()
  const job={controller,edits,checkCopy,grant:grants[type],signal:AbortSignal.any([controller.signal,signal])}
  // Hold a shared lock from the first persisted job marker through the last
  // write. Other nodes may run in parallel, but a duplicate tab cannot mistake
  // a live request for one abandoned on reload. Acknowledge only its start.
  return new Promise((resolve,reject)=>{
    async function start(){
      signal.throwIfAborted()
      checkCopy?.()
      const current=await commit(next)
      jobs.set(nodeId,job)
      resolve(current)
      try{await runJob(current,event,job,ctx)}
      catch{
        if(jobs.get(nodeId)!==job)return
        jobs.delete(nodeId)
        ctx.notify('Wizard result could not be saved. Check browser storage and reload before continuing.',true)
      }
    }
    const work=navigator.locks?navigator.locks.request(jobLock(next.id),{mode:'shared',signal},start):start()
    work.catch(reject)
  })
}
async function runJob(start,event,job,ctx){
  const {nodeId}=event,{signal}=job
  const options={...event,state:start,imageUrl,signal}
  const scanId=crypto.randomUUID()
  const onProgress=summary=>enqueue(async()=>{
    if(jobs.get(nodeId)!==job||signal.aborted)return
    await commit(reduceWizard(state,{type:'progress',nodeId,summary}))
  })
  let outputs,file,scanFile,failure,summary,bodyResult
  try{
    signal.throwIfAborted()
    if(job.edits){
      job.checkCopy?.()
      const {origin,s}=ctx
      const fit=event.type==='fitHair'?(await import('./local-hair.js')).fitHair:
        event.type==='fitPortrait'?(await import('./portrait-fit.js')).fitPortrait:(await import('./photo-fit.js')).fitPhotos
      signal.throwIfAborted()
      if(ctx.origin!==origin||ctx.s!==s)throw Error('Project changed. Check the active editor before fitting.')
      summary=await fit({...options,ctx,onProgress,checkCopy:job.checkCopy,onBodySolved:result=>{bodyResult=result}})
      await ctx.files?.recovery?.flush()
    }else if(event.type==='scan'){
      const folderId=projectStore.id
      file=await scan({...options,scanId,onProgress})
      scanFile=await saveScan(file,projectStore,folderId,signal)
    }else outputs=await generate(options)
  }catch(error){failure=error}
  return enqueue(async()=>{
    if(jobs.get(nodeId)!==job)return
    const added=new Map()
    let next=state
    try{
      if(failure)throw failure
      signal.throwIfAborted()
      if(job.edits){
        summary=summary||'Fit applied. Check the character in the editor.'
      }else if(event.type==='scan'){
        summary=nodeId==='head'?'Head mesh ready. Mark seven landmarks and fit the surface.':'Scan ready for comparison'
        added.set(scanId,file)
        next=reduceWizard(next,{type:'scanned',nodeId,scanId,scanFile})
      }else for(const [slot,output] of Object.entries(outputs))
        next=await attach(next,{type:'output',nodeId,slot,files:[output]},added)
      signal.throwIfAborted()
      const review=nodeId==='previews'&&previewsComplete(next.nodes.previews)
      next=reduceWizard(next,{type:'progress',nodeId,status:review?'review':'working',
        summary:review?'Review the ten views before fitting.':summary||'Generated '+event.job})
    }catch(error){
      added.clear()
      const summary=signal.aborted?interruptionSummary(state.nodes[nodeId]):
        jobFailure(error,job.edits)
      next=reduceWizard(state,{type:'progress',nodeId,status:'error',summary})
    }
    if(event.type==='fitPhotos'&&nodeId==='body'&&typeof bodyResult?.applied==='boolean'&&next.nodes.body.status==='working'){
      const views=bodyViews(start.nodes)
      if(views.every(Boolean))next.nodes.body.bodySolve={views,revision:next.revision,summary:next.nodes.body.summary,applied:bodyResult.applied}
    }
    if(!failure&&event.type==='fitPortrait'&&next.nodes.head.status==='working'){
      const head=next.nodes.head
      delete head.headReviews
      head.portraitStages=[...new Set([...(head.portraitStages||[]),event.stage])]
    }
    delete next.nodes[nodeId].job
    await commit(next,added)
  })
}

// Link an authorized Private Projects mesh to this exact wizard. The saved
// thumbnail identifies the current attempt across pauses and branch resets.
// Keep solver tokens, mesh paths and large reports out of the chat history.
export function trackHead(wizardId,file){
  let imageId=state?.nodes.head.outputs['scan-view']
  function check(){
    const node=state?.nodes.head
    if(!state||state.id!==wizardId||state.paused||jobs.has('head')||
      !['ready','working','error'].includes(node.status)||node.outputs['scan-view']!==imageId)
      throw new CommandError('Poll the active wizard and wait for Head to be ready before using this preview.')
    if(node.scanFile&&node.scanFile!==file)
      throw new CommandError('Use this wizard’s head.scanFile. Get a fresh overview if the scan changed.')
  }
  check()
  return {
    check,
    show:(image,signal)=>enqueue(async()=>{
      check()
      const added=new Map()
      const next=await attach(state,{type:'output',nodeId:'head',slot:'scan-view',files:[image]},added)
      signal.throwIfAborted()
      const head=next.nodes.head
      head.scanFile=file
      delete head.surface
      delete head.outputs['scan-orbit']
      head.summary='3D overview ready. Check the seven landmarks.'
      await commit(next,added)
      imageId=head.outputs['scan-view']
    }),
    measured:(result,signal)=>enqueue(async()=>{
      check()
      signal.throwIfAborted()
      const {samples,alignmentRmsMm,addedPoints,motion,safetyFlags,final}=result
      const report={...(result.detail&&{detail:result.detail}),samples,alignmentRmsMm,addedPoints,blinkSteps:motion.steps,
        motionFlags:motion.flags.length,safetyFlags,meanMm:final.All?.mean,p90Mm:final.All?.p90}
      if(result.dense){
        const {eligible,matched,moved,protectedMoveMm}=result.dense
        report.dense={eligible,matched,moved,protectedMoveMm,jawSteps:result.jaw.steps}
        report.motionFlags+=result.jaw.flags.length
      }
      const added=new Map()
      let files=[]
      if(result.orbit){
        const {before,after,regressions}=result.orbit
        report.orbit={before,after,regressions}
        const {previewFile}=await import('../automation/wizard.js')
        files=[previewFile(result.image,'scan-orbit')]
      }
      const event={type:'surfacePreview',nodeId:'head',report}
      const next=files.length?await attach(state,{...event,files},added):reduceWizard(state,event)
      signal.throwIfAborted()
      await commit(next,added)
    }),
    applied:applyEdit=>enqueue(async()=>{
      check()
      const next=reduceWizard(state,{type:'surfaceApplied',nodeId:'head'})
      await applyEdit()
      try{await commit(next)}
      catch{throw new CommandError('The head fit was applied but wizard progress could not be saved. Inspect before continuing.')}
    })
  }
}

function base64(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onerror=()=>reject(new CommandError('Could not read this image.'))
    reader.onload=()=>resolve(reader.result.split(',')[1])
    reader.readAsDataURL(file)
  })
}
function waitForChange({id,revision},waitMs,signal,ctx,token){
  // A queued write can land between the initial read and this subscription.
  if(signal.aborted||state.id!==id||state.revision!==revision)return
  return new Promise(resolve=>{
    const timer=setTimeout(finish,Math.min(waitMs,30000))
    const watch=token&&setInterval(()=>{if(!ctx.s||bodyEdit(ctx)!==token)finish()},300)
    const unsubscribe=subscribe(finish)
    signal.addEventListener('abort',finish,{once:true})
    function finish(){
      clearTimeout(timer)
      clearInterval(watch)
      unsubscribe()
      signal.removeEventListener('abort',finish)
      resolve()
    }
  })
}

const observed=new WeakMap()
function editorChanged(ctx,workflow,files){
  if(!ctx?.s)return false
  const body=['ready','working','error'].includes(workflow.nodes.body?.status)?bodyEdit(ctx):undefined
  if(!body&&!Object.values(workflow.nodes).some(n=>n.apparel?.stamp))return false
  const previous=observed.get(ctx)
  const edit=ctx.undo?.at(-1)
  observed.set(ctx,{body,files,project:new WeakRef(ctx.s),edit:edit&&new WeakRef(edit)})
  return previous?.body!==body||body&&previous?.files!==files||previous?.project.deref()!==ctx.s||previous?.edit?.deref()!==edit
}

export async function wizardCommand(name,args,signal,ctx,options={}){
  if(name==='humanoit_capture_garment_detail'||name==='humanoit_check_garment_motion')
    return apparelCapture(name,args,signal,ctx,options)
  const result=await enqueue(async()=>{
    signal.throwIfAborted()
    if(!state&&name==='humanoit_wizard_poll'){
      await restore(args.wizardId,signal)
      signal.throwIfAborted()
    }
    if(!state||state.id!==args.wizardId)throw new CommandError('Poll the saved wizard first or use Open wizard to copy its current instructions.')
    const {id,revision}=state
    if(name==='humanoit_wizard_poll'){
      // Return the full snapshot after a reload even when the dialog opened
      // first. The session-only research grant can change without a revision.
      const changed=editorChanged(ctx,state,options.files)||restored||args.since!==revision
      restored=false
      return {id,revision,...(changed&&{state})}
    }
    if(name==='humanoit_wizard_image'){
      const {imageId}=args
      if(!Object.hasOwn(state.images,imageId))throw new CommandError('Unknown wizard image.')
      const file=blobs.get(imageId)
      return {imageId,image:{mimeType:file.type,data:await base64(file)}}
    }
    if(name!=='humanoit_wizard_update')throw new CommandError('Unknown wizard action.')
    if(revision!==args.revision)throw new CommandError('Wizard changed. Poll and check the latest feedback.')
    if(state.paused)throw new CommandError('The wizard is paused.')
    try{
      let event=args.event
      if(event.nodeId==='head'&&(event.type==='headVerdict'||event.type==='fitPreview'||isBranchReview(event)||
        event.type==='output'&&faceViews.includes(event.slot))){
        event={...event,stamp:await headStamp(ctx)}
        options.guard?.()
        signal.throwIfAborted()
      }
      if(event.type==='remove')event={...event,worn:(ctx.s?.wardrobe?.items??[]).map(i=>i.id)}
      if(event.type==='progress'&&['assembly','result'].includes(event.nodeId)&&['review','done'].includes(event.status)){
        await ensureApprovedOutfit(ctx,state.nodes)
        options.guard?.()
        signal.throwIfAborted()
      }
      if(isApparel(event.nodeId)&&(isBranchReview(event)||['apparelBrief','apparelVerdict','fitPreview'].includes(event.type))){
        if(!state.nodes[event.nodeId])throw new CommandError('Unknown apparel node. Poll the current wizard.')
        event=await bindApparel(ctx,state.nodes,event)
        options.guard?.()
        signal.throwIfAborted()
      }
      const next=await (isBranchReview(event)||event.type==='fitPreview'?submitComparison(ctx,event,{guard(){},...options,signal}):
        Object.hasOwn(grants,event.type)?begin(event,signal,ctx,options):apply(event,signal,ctx))
      return {id,revision:next.revision}
    }catch(error){
      if(error.constructor===Error)throw new CommandError(error.message)
      throw error
    }
  })
  // Never wait in the write queue. An approval, feedback or a completed job
  // needs that same queue to persist the change that wakes this poll.
  if(name==='humanoit_wizard_poll'&&!result.state&&args.waitMs>0){
    const token=observed.get(ctx)?.body
    await waitForChange(result,args.waitMs,signal,ctx,token)
    signal.throwIfAborted()
    if(state.id!==result.id)throw new CommandError('The wizard changed. Copy the current wizard instructions.')
    if(editorChanged(ctx,state,options.files)||token&&(!ctx.s||bodyEdit(ctx)!==token)||state.revision!==result.revision)return {id:state.id,revision:state.revision,state}
  }
  return result
}
