import {CommandError} from './errors.js'
import {commands} from './headfit-protocol.js'
import {attachPack} from '../platform/pack-reader.js'
import {anchors,featureMarks} from '../precision/solve/surface.js'
import {orbitImage} from './head-orbit-image.js'
import {stageHeadField,readHeadField,clearHeadField} from './head-field.js'

// Retain only the coordinate transform and scan identity for later checks.
// Applying a candidate consumes its edit token, never the registration.
const previews=new WeakMap(),frames=new WeakMap()
export function cleanup(ctx){previews.delete(ctx);frames.delete(ctx)}

// Use the same projection, successive quarter turns and solver as Face
// Precision. Terminate after each request, retaining no decoded scan.
async function solve(ctx,file,item,args,{progress,signal}){
  let fit
  if(args.marks||item.frozen||args.dense){
    const {referenceFitDocument}=await import('../app/precision-reference.js')
    const wearer=args.dense||item.denseFrame?(await import('../precision/solve/dense-wearer.js')).denseWearer(ctx):undefined
    fit={verify:item.verify,frozen:item.frozen,points:args.marks&&Object.fromEntries([...anchors,...featureMarks].slice(0,args.marks.length).map(([key],i)=>[key,args.marks[i]])),
      doc:referenceFitDocument(ctx),direct:ctx.body.head.direct,fitBite:args.fitBite,dense:args.dense,wearer,
      review:{guardMotion:args.guardMotion,refine:args.refine,intensive:args.intensive}}
  }
  signal.throwIfAborted()
  const worker=attachPack(new Worker(new URL('../precision/solve/worker.js',import.meta.url),{type:'module',name:'Head scan preview'}))
  let abort
  try{
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason)
      signal.addEventListener('abort',abort,{once:true})
      let turns=item.turn/90
      const fail=()=>reject(new CommandError('Cannot solve the head. Check scan geometry, alignment and installed face packages.'))
      worker.onerror=worker.onmessageerror=fail
      worker.onmessage=({data})=>{
        if(data.error)return fail()
        if(data.markError)return reject(new CommandError(args.dense?.frame?
          'Check the frozen scan digest, turn, wearer and marks. Registration must be within 9 mm RMS.':
          'Check the seven marks on the frontal overview. Registration must be within 9 mm RMS.'))
        if(data.message)progress(data.message)
        if(data.entry)progress('Fitting face · step '+data.entry.iteration+' / 12')
        if(data.fit||data.orbit||data.mask||data.dense)return resolve(data)
        if(!data.rgba)return
        if(!data.sha256||fit&&data.sha256!==item.sha256)
          return reject(new CommandError('The scan changed. Get a new head overview.'))
        if(turns>0){turns--;worker.postMessage({turn:90});return}
        if(fit){
          try{worker.postMessage(fit)}catch{fail()}
          return
        }
        resolve(data)
      }
      worker.postMessage({...(file?{file}:fit),base:new URL(import.meta.env.BASE_URL,document.baseURI).href})
    })
  }finally{
    signal.removeEventListener('abort',abort)
    worker.terminate()
  }
}

function readMask({view,weightsU8,...options}){
  if(weightsU8!==undefined){
    const bytes=atob(weightsU8)
    if(bytes.length!==24049||btoa(bytes)!==weightsU8)throw new CommandError('Supply exactly 24,049 base64-encoded mask bytes.')
    options.weights=Float32Array.from(bytes,b=>b.charCodeAt(0)/255)
  }
  return {view,options}
}

async function denseResult(ctx,item,data,diagnostic,signal,check){
  const {head,report,review,accepted}=data.dense
  const {contact,...checks}=review
  const contacts=contact?{poses:contact.poses,through:contact.through.length,closure:contact.closure.length,
    intersections:contact.contacts.length}:null
  const aligned=report.mode==='offsets'||report.frameCheck?.status==='pass'
  const safe=accepted&&aligned&&head?.wrap&&report.applied&&report.guard.clean&&report.moved>0&&report.protectedMoveMm<=.0001&&
    !review.safetyFlags.length&&[review.motion,review.jaw].every(m=>!m.flags.length&&!m.flaggedSteps&&!m.worst.low&&!m.worst.reversed)
  // The face document adds missing defaults for its detached preview. The
  // only new state on the original character is the reviewed offset layer.
  const candidate=safe?{...ctx.s.head,wrap:structuredClone(head.wrap)}:null
  if(safe){
    const {preflightProject}=await import('../app/storage.js')
    check()
    try{preflightProject({...ctx.snapshot(true),head:candidate})}
    catch{throw new CommandError('The baked face cannot be saved in this project. Check the project size and head data.')}
  }
  const result=commands.humanoit_fit_dense_head.outputSchema.parse({
    ...checks,...diagnostic,contacts,dense:report,fitId:safe?crypto.randomUUID():null,
    ...(data.registration&&{alignmentRmsMm:data.rms,frame:{sha256:item.sha256,turn:item.turn,registration:data.registration}})
  })
  // The registration preflight can refuse a scan before any surface is
  // measured. Return its diagnostics without publishing wizard evidence.
  if(item.workflow&&aligned&&result.samples>0&&result.final?.All)
    await item.workflow.measured(result,signal)
  check()
  if(result.fitId)Object.assign(item,{fitId:result.fitId,head:candidate})
  return result
}

function png(rgba){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=900
  canvas.getContext('2d').putImageData(new ImageData(rgba,900,900),0,0)
  return {mimeType:'image/png',data:canvas.toDataURL().split(',')[1]}
}

export async function headFit(ctx,name,args,options,store,process=solve,encode=png){
  const {guard,signal}=options
  guard()
  if(!store||store.connected===false)throw new CommandError('Authorize a Projects folder before fitting.')
  if(ctx.s.engine!=='epic'||!ctx.s.head||ctx.s.head.preset?.startsWith('dna:')||ctx.s.rig)
    throw new CommandError('Choose an unrigged MetaHuman with a built-in identity.')
  if(ctx.motion?.active||ctx.motion?.dynamic)throw new CommandError('Stop motion before fitting.')
  const overview=name==='humanoit_head_overview'
  const mask=name==='humanoit_head_mask',dense=name==='humanoit_fit_dense_head'
  const snapshot=()=>({origin:ctx.origin,state:ctx.s,snapshot:JSON.stringify(ctx.snapshot()),folder:store.id})
  if(overview){
    const workflow=args.wizardId?(await import('../wizard/controller.js')).trackHead(args.wizardId,args.file):null
    guard()
    frames.delete(ctx)
    previews.set(ctx,{workflow,...snapshot(),turn:args.turn,file:args.file,overviewId:crypto.randomUUID()})
  }else if(mask){
    const last=previews.get(ctx),current=snapshot()
    if(!last||last.folder!==current.folder||last.origin!==current.origin||last.state!==current.state||last.snapshot!==current.snapshot)
      previews.set(ctx,current)
  }
  const verify=name==='humanoit_verify_head'
  const frame=verify&&frames.get(ctx)
  const source=frame||previews.get(ctx)
  if(verify&&(!source||source.overviewId!==args.overviewId||!source.sha256||(frame?args.marks:!args.marks)))
    throw new CommandError('Use the intensive or dense fit overviewId alone, or supply seven marks with a new standalone overview.')
  const item=verify?{...source,verify:true,...(frame&&{snapshot:JSON.stringify(ctx.snapshot())})}:source
  function check(){
    guard()
    item?.workflow?.check()
    if(!item||source!==(frame?frames:previews).get(ctx)||store.connected===false||item.folder!==store.id||
      item.origin!==ctx.origin||item.state!==ctx.s||item.snapshot!==JSON.stringify(ctx.snapshot())||
      ctx.motion?.active||ctx.motion?.dynamic)throw new CommandError('Get a new head overview for this character and Projects folder.')
  }
  check()
  if(mask){
    clearHeadField(item)
    delete item.fitId
    delete item.head
    delete item.maskId
    delete item.mask
    const recipe=readMask(args)
    const data=await process(ctx,null,item,{dense:recipe},options)
    check()
    const result=commands.humanoit_head_mask.outputSchema.parse({
      maskId:crypto.randomUUID(),view:recipe.view,...data.mask,image:encode(data.rgba)
    })
    Object.assign(item,{maskId:result.maskId,mask:recipe.options})
    return result
  }
  if(name==='humanoit_stage_head_field'){
    if(!item.maskId||args.maskId!==item.maskId)throw new CommandError('Preview the current skin mask before staging a field.')
    delete item.fitId
    delete item.head
    return stageHeadField(item,args)
  }
  if(name==='humanoit_apply_head_fit'){
    if(!item.fitId||args.fitId!==item.fitId)throw new CommandError('Use the latest reviewed fitId from humanoit_fit_head or humanoit_fit_dense_head.')
    function applyEdit(){
      check()
      previews.delete(ctx)
      ctx.edit(s=>s.head=item.head,'commit',{panel:true})
      if(ctx.s.head!==item.head)throw new CommandError('The editor rejected this head fit.')
      return ctx.files?.recovery?.flush()
    }
    if(item.workflow)await item.workflow.applied(applyEdit)
    else await applyEdit()
    return {fitId:item.fitId,applied:true}
  }
  if(dense){
    if(!item.maskId||args.maskId!==item.maskId)throw new CommandError('Use the latest head mask for this character.')
    if(args.fieldId&&item.workflow)throw new CommandError('Use scan landmarks for a wizard-tracked fit. Supplied fields are standalone.')
    const settings={...item.mask,strength:args.strength,maxDistanceMm:args.maxDistanceMm}
    if(args.fieldId)settings.offsetsMm=readHeadField(item,args.fieldId)
    args={...args,dense:{options:settings,frame:args.frame,turn:item.turn}}
  }
  if(!overview&&!args.fieldId&&(!item.sha256||item.overviewId!==args.overviewId))throw new CommandError('Use the latest head overview.')
  if(!verify){
    frames.delete(ctx)
    delete item.fitId
    delete item.head
  }
  const file=args.fieldId?null:await store.readMesh(item.file,item.folder).catch(()=>{
    throw new CommandError('Choose a head GLB or OBJ up to 256 MB in Projects.')
  })
  signal.throwIfAborted()
  check()
  const data=await process(ctx,file,item,args,options)
  check()
  if(overview){
    item.sha256=data.sha256
    const image=encode(data.rgba)
    if(item.workflow){
      const {previewFile}=await import('./wizard.js')
      check()
      await item.workflow.show(previewFile(image,'head-scan'),signal)
    }
    return {overviewId:item.overviewId,turn:item.turn,labels:anchors.map(([,label])=>label),image}
  }
  const diagnostic=data.orbit?{orbit:data.orbit,image:orbitImage(data.orbit,data.tiles,verify)}:{}
  const remember=()=>{
    if(data.registration)frames.set(ctx,{frozen:data.registration,denseFrame:dense||item.denseFrame,origin:item.origin,state:item.state,
      folder:item.folder,turn:item.turn,file:item.file,sha256:item.sha256,overviewId:item.overviewId})
  }
  if(dense){
    const result=await denseResult(ctx,item,data,diagnostic,signal,check)
    if(result.dense.frameCheck?.status==='pass')remember()
    return result
  }
  if(verify){
    const result=commands.humanoit_verify_head.outputSchema.parse({...diagnostic,alignmentRmsMm:data.rms})
    remember()
    return result
  }
  const {report,head}=data.fit
  const {history,samples,excludedSamples,review,limits,controls,stop}=report
  if(!review)throw new CommandError('Missing motion report. Reload the editor before fitting again.')
  const changed=history.length>1||review.addedPoints>0
  const safe=!review.safetyFlags.length&&!review.motion.flags.length&&!review.motion.flaggedSteps&&
    !review.motion.worst.low&&!review.motion.worst.reversed
  const result=commands.humanoit_fit_head.outputSchema.parse({
    ...review,...diagnostic,fitId:changed&&safe?crypto.randomUUID():null,alignmentRmsMm:data.rms,
    samples,excludedSamples,limits,controls,stop
  })
  if(item.workflow)await item.workflow.measured(result,signal)
  check()
  remember()
  if(result.fitId)Object.assign(item,{fitId:result.fitId,head:structuredClone(head)})
  return result
}

export async function run(ctx,name,args,options){
  const {projectStore}=await import('../app/project-catalog.js')
  return headFit(ctx,name,args,options,projectStore)
}
