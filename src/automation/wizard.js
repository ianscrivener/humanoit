import {CommandError} from './errors.js'
import {bodyHints} from '../wizard/body.js'
import {apparelHints} from '../wizard/apparel-binding.js'
import {hairStep} from './hair-guidance.js'
import {headStep} from '../wizard/head.js'
import {fitReferences,isFittingBranch} from '../wizard/model.js'
import {nodeSchedule,nodePhase} from '../wizard/status.js'
import {maxEncoded} from './wizard-protocol.js'

// One bounded upload per capture grant, discarded with the paired session.
const transfers=new WeakMap()
function collect(transfer,{wizardId,revision,nodeId,slot,chunk}){
  const {data,offset,mimeType,final}=chunk
  const key=JSON.stringify([wizardId,revision,nodeId,slot,mimeType])
  const pending=offset===0?{key,data:''}:transfers.get(transfer)
  transfers.delete(transfer)
  if(pending?.key!==key||offset!==pending.data.length)
    throw new CommandError('Preview upload changed or interrupted. Start again at offset 0.')
  if(offset+data.length>maxEncoded)throw new CommandError('Preview exceeds 12 MiB.')
  pending.data+=data
  if(final)return {mimeType,data:pending.data}
  transfers.set(transfer,pending)
  return {id:wizardId,revision,nextOffset:pending.data.length}
}

export function previewFile({mimeType,data},slot){
  if(data.length>maxEncoded)throw new CommandError('Preview exceeds 12 MiB. Try a smaller image.')
  let bytes
  try{bytes=atob(data)}
  catch{throw new CommandError('Invalid image encoding. Start again at offset 0.')}
  const suffix={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[mimeType]
  return new File([Uint8Array.from(bytes,c=>c.charCodeAt(0))],slot+'.'+suffix,{type:mimeType})
}

export async function run(ctx,name,args,options){
  const {wizardCommand}=await import('../wizard/controller.js')
  return dispatchWizard((tool,input,signal)=>wizardCommand(tool,input,signal,ctx,options),ctx,name,args,options)
}

export async function dispatchWizard(command,ctx,name,args,options){
  const {signal,guard,files,transfer=ctx}=options
  guard()
  if(name==='humanoit_wizard_poll'){
    const result=await command(name,args,signal)
    if(!result.state)return result
    // Hints are computed on read. Never change the saved workflow when masking a grant.
    const nodes=files?{...result.state.nodes}:Object.fromEntries(
      Object.entries(result.state.nodes).map(([id,{scanFile,scanId,...node}])=>[id,node]))
    const now=Date.now()
    for(const id of Object.keys(nodes)){
      const referenceViews=fitReferences(nodes,id)
      if(referenceViews)nodes[id]={...nodes[id],referenceViews}
      const phase=nodePhase(result.state,nodes[id],now)
      const schedule=nodeSchedule(result.state,nodes[id],phase)
      nodes[id]={...nodes[id],schedule,agents:schedule.group==='working'?nodes[id].agents:[]}
      if(nodes[id].status==='working')nodes[id].activity=phase==='paused'?'queued':phase
    }
    bodyHints(ctx,nodes,files)
    await apparelHints(ctx,nodes)
    const hair=hairStep(result.state,files)
    if(hair)nodes.hair={...nodes.hair,nextStep:hair}
    const nextStep=headStep(result.state)
    if(nextStep)nodes.head={...nodes.head,nextStep:!files&&result.state.tripo?
      {label:'Project files needed',action:'Ask for project file access to check the Head scan. Never generate a replacement.'}:nextStep}
    return {...result,state:{...result.state,nodes}}
  }
  if(name!=='humanoit_wizard_publish')return command(name,args,signal)

  const {wizardId,revision,nodeId,slot,capture}=args
  const current=await command('humanoit_wizard_poll',{wizardId,since:revision},signal)
  guard()
  if(current.revision!==revision)throw new CommandError('Wizard changed. Poll before publishing a new preview.')
  // Reuse the existing publish/capture request shape so paired clients can
  // request matched views without renegotiating tools or sending image data.
  if(slot==='fit-preview'){
    if(!isFittingBranch(nodeId)||!capture||args.chunk)
      throw new CommandError('Use fit-preview with capture:{} on Body, Head, Hair, Clothing or an apparel item.')
    return command('humanoit_wizard_update',{wizardId,revision,event:{type:'fitPreview',nodeId,...(args.headFrame&&{headFrame:args.headFrame})}},signal)
  }
  const legacyTriptych=slot==='comparison'&&nodeId==='head'&&capture?.angle==='triptych'&&capture.focus==='head'
  if(slot==='comparison'&&isFittingBranch(nodeId)&&!legacyTriptych)
    throw new CommandError('Use slot "fit-preview" and capture:{} for the approved front and left comparison. Use "triptych" for a three-angle Head render.')
  let image
  if(capture){
    const controls=await import('./controls.js')
    guard()
    image=(await controls.run(ctx,'humanoit_capture',capture,options)).image
  }else{
    image=collect(transfer,args)
    if(image.nextOffset)return image
  }
  guard()
  const output=legacyTriptych?'triptych':slot
  const event={type:'output',nodeId,slot:output,files:[previewFile(image,output)]}
  return command('humanoit_wizard_update',{wizardId,revision,event},signal)
}
