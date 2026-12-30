import {web} from '../platform/host.js'
import {CommandError} from './errors.js'
import {sanitizeBakeReason} from './bake-reason.js'
import {versionOf} from './outfit.js'

// No jobs or receipts enter a save. Only the committed drape travels with
// the garment. A job handle is valid for one grant and one worn instance.
const jobs=new WeakMap()
const messages={
  stale:'The garment, pose or editor changed. Inspect the layer before baking again.',
  error:'Could not bake this garment. Check pins, panel placement and the local NeDO service in the editor.',
  cancelled:'Bake cancelled. No new drape was applied.'
}

function report(ctx,item,job){
  const {id}=item
  const applied=!!item.drape&&item.visible&&ctx.s.look.clothing!==false&&!!ctx.clothing.baked(id,{currentPose:true})
  const current=applied?'baked':item.drape?'stale':'idle'
  const status=job?.status==='baked'&&(!applied||item.drape!==job.drape)?'stale':job?.status??current
  const result={id,version:versionOf(ctx),status,applied,
    progress:status==='baked'?100:job?.progress??0}
  if(job)result.job=job.id
  if(messages[status])result.message=messages[status]
  // The generic text stays when a sanitized solver reason is unavailable.
  if(status==='error')result.message=sanitizeBakeReason(job?.reason)??messages.error
  if(job&&status==='baked'){
    if(job.backend)result.backend=job.backend
    if(Number.isFinite(job.movementMm))result.movementMm=job.movementMm
  }
  return result
}

export function run(ctx,name,args,{signal,transfer}){
  const {s,origin,clothing}=ctx
  if(s.engine!=='epic')throw new CommandError('Choose a MetaHuman character to bake a garment.')
  const item=s.wardrobe?.items.find(i=>i.id===args.id)
  if(!item?.pattern)throw new CommandError('Choose a worn sewn pattern from humanoit_list_outfit.')
  const prior=jobs.get(item)
  const current=prior&&prior.transfer===transfer&&prior.origin===origin?prior:null
  if(args.job&&args.job!==current?.id)throw new CommandError('Unknown garment bake. Check status by layer id.')
  if(name==='humanoit_garment_bake_status'){
    // A manual rebake can replace a completed assistant job in the same tab.
    const latest=args.job||current?.status==='baking'||current?.drape===item.drape
    return report(ctx,item,latest?current:null)
  }
  if(name==='humanoit_cancel_garment_bake'){
    if(current?.status!=='baking')throw new CommandError('This garment bake is no longer running.')
    current.cancel.abort()
    return report(ctx,item,current)
  }
  if(name!=='humanoit_bake_garment')throw new CommandError('Unknown garment bake command.')
  if(versionOf(ctx)!==args.version)throw new CommandError('Outfit changed. Read humanoit_list_outfit again.')
  if(!item.visible||s.look.clothing===false)throw new CommandError('Show the garment before baking.')
  if(clothing.baking)throw new CommandError('Wait for the clothing bake to finish.')
  if(ctx.motion?.active||ctx.motion?.dynamic||ctx.motion?.baking||clothing.pattern||ctx.footLift?.active)
    throw new CommandError('Stop animation and exit Pattern or foot inspection before baking.')
  if(!item.pattern.pins.length&&!item.pattern.panels.some(panel=>panel.points.some(point=>point.pin)))
    throw new CommandError('Add a pin or pinned edge to the pattern before baking.')
  if(!web&&typeof location!=='undefined'&&!['127.0.0.1','localhost','[::1]'].includes(location.hostname))
    throw new CommandError('Open the local editor to use the garment solver.')

  const cancel=new AbortController()
  const job={id:crypto.randomUUID(),status:'baking',progress:0,cancel,origin,transfer,drape:item.drape}
  const lifetime=AbortSignal.any(transfer?[signal,transfer,cancel.signal]:[signal,cancel.signal])
  lifetime.throwIfAborted()
  jobs.set(item,job)
  const stop=()=>{job.status='cancelled'}
  lifetime.addEventListener('abort',stop,{once:true})
  // Keep the editor command channel available for status and cancellation.
  // Internal exceptions can include native paths. Only report fixed messages.
  clothing.bakeGarment(item,{
    signal:lifetime,
    progress(value){
      if(Number.isFinite(value))job.progress=Math.max(job.progress,Math.min(99,Math.round(value)))
    },
    valid:()=>!lifetime.aborted&&ctx.origin===origin&&ctx.s===s&&versionOf(ctx)===args.version&&
      !ctx.comparing&&!ctx.hairPreview&&!clothing.pattern&&!clothing.hasDraft()&&!ctx.footLift?.active&&
      !ctx.motion?.baking&&!document.querySelector('dialog[open]:not(.hw-root)')
  }).then(result=>{
    if(lifetime.aborted)return
    job.status=result.status
    if(result.status==='baked'){
      job.drape=item.drape
      job.backend=result.stats.backend
      job.movementMm=result.stats.meanMovementMm
    }
    if(result.status==='error')job.reason=result.reason
  }).catch(error=>{
    if(!lifetime.aborted){job.status='error';job.reason=error.message}
  })
    .finally(()=>lifetime.removeEventListener('abort',stop))
  return report(ctx,item,job)
}
