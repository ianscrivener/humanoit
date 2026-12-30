import {moduleFailure} from '../platform/module-errors.js'
import {commands,permission,state,wizardNeedsFiles} from './protocol.js'
import {editRegion} from '../clothing/wardrobe.js'
import {CommandError} from './errors.js'
export {CommandError}
const handlers={
  variation:()=>import('./variation.js'),
  design:()=>import('./design.js'),
  controls:()=>import('./controls.js'),
  files:()=>import('./files.js'),
  wizard:()=>import('./wizard.js'),
  faceGroom:()=>import('./face-groom.js'),
  groom:()=>import('./groom.js'),
  outfit:()=>import('./outfit.js'),
  garmentMaps:()=>import('./garment-maps.js'),
  garmentFit:()=>import('./garment-fit.js'),
  garmentCapture:()=>import('./garment-capture.js'),
  garmentImport:()=>import('./garment-import.js'),
  garmentBake:()=>import('./garment-bake.js'),
  headfit:()=>import('./headfit.js'),
  fit:()=>import('./fit.js')
}
const fitCleanups=new Set()
export function clearPendingFit(ctx){for(const cleanup of fitCleanups)cleanup(ctx)}

function busyReason(ctx,name){
  const dialog=document.querySelector('dialog[open]:not(.hw-root)')
  if(dialog)return dialog.matches?.('.settings-window')?'Close Settings before requesting edits.':'Finish the open dialog first.'
  if(name==='humanoit_wizard_poll')return
  if(ctx.loading)return 'Wait for the editor to finish loading.'
  if(name==='humanoit_save_project'&&document.activeElement?.matches?.('.project-name'))return 'Finish renaming the project before saving.'
  if(ctx.clothing?.baking&&!['humanoit_garment_bake_status','humanoit_cancel_garment_bake'].includes(name))return 'Wait for the clothing bake to finish.'
  if(ctx.clothing?.hasDraft())return 'Finish the clothing edit first.'
  if(ctx.hairPreview)return 'Finish the hair preview first.'
  if(ctx.comparing)return 'Exit comparison mode first.'
  if(ctx.pending)return 'Finish the active edit first.'
}

export function runEditorCommand(ctx,access,name,input,options={}){
  if(!Object.hasOwn(commands,name))throw new CommandError('Unknown editor tool.')
  const tool=commands[name],parsed=tool.inputSchema.safeParse(input)
  if(!parsed.success)throw new CommandError('Invalid editor arguments.')
  const reason=busyReason(ctx,name)
  const grant=permission(name,parsed.data)
  if(grant!=='inspect'){
    if(access!=='control')throw new CommandError('Inspect only. Ask the user to check Allow editor control in Settings → Integrations → AI assistant (MCP), then close Settings.')
    if((grant==='capture'||name==='humanoit_head_overview'||name==='humanoit_verify_head'||
      name==='humanoit_head_mask'||name==='humanoit_fit_dense_head'||
      name==='humanoit_fit_head'&&parsed.data.intensive)&&!options.capture)throw new CommandError('Ask the user to allow viewport captures in MCP settings.')
    if((grant==='files'||wizardNeedsFiles(name,parsed.data))&&!options.files)throw new CommandError('Ask the user to allow project files in MCP settings.')
    if(reason)throw new CommandError(reason)
  }
  if(tool.handler){
    const {signal=new AbortController().signal,progress=()=>{}}=options
    const load=handlers[tool.handler]
    const {origin,s,body,model}=ctx
    const target=name==='humanoit_save_project'&&[origin?.file,origin?.folderId,origin?.version,ctx.files?.folderId]
    const brush=name==='humanoit_smooth_face'
    const faceState=()=>JSON.stringify([s.head,parsed.data.point&&s.camera])
    const before=brush&&faceState()
    // Both the tool module and the face picker can load while the editor
    // remains interactive. Never apply an earlier pick to a new surface.
    const guard=()=>{
      signal.throwIfAborted()
      const reason=busyReason(ctx,name)
      if(reason)throw new CommandError(reason)
      if(target&&(ctx.origin!==origin||origin?.file!==target[0]||origin?.folderId!==target[1]||
        origin?.version!==target[2]||ctx.files?.folderId!==target[3]))
        throw new CommandError('The active project changed. Verify the working file before saving.')
      if(brush&&(ctx.origin!==origin||ctx.s!==s||ctx.body!==body||ctx.model!==model||faceState()!==before))
        throw new CommandError('The character changed. Inspect the face and preview the brush again.')
    }
    return load().then(async module=>{
      guard()
      if(module.cleanup)fitCleanups.add(module.cleanup)
      const result=await module.run(ctx,name,parsed.data,{signal,progress,guard,files:options.files,transfer:options.transfer})
      signal.throwIfAborted()
      return tool.outputSchema.parse(result)
    }).catch(error=>{
      const message=moduleFailure(error)
      if(message)throw new CommandError(message)
      throw error
    })
  }
  const {panel,color,garment}=parsed.data
  const hair=()=>ctx.s.engine==='epic'&&['crop','bun','studio'].includes(ctx.s.look.hair)&&ctx.s.look.hairColor||null
  const items=()=>ctx.s.wardrobe?.items??[]
  const target=()=>items().find(item=>item.id===garment)
  switch(name){
    case 'humanoit_open_panel':
      if(panel==='Hair'&&ctx.s.engine!=='epic')throw new CommandError('Hair is unavailable for this character.')
      ctx.switchTab(panel,false,{Body:'Params',Hair:'Hairstyle',Clothing:'Outfit'}[panel])
      if(ctx.tab!==panel)throw new CommandError('Could not open this panel.')
      break
    case 'humanoit_set_hair_color':
      if(!hair())throw new CommandError('Apply a hairstyle before changing its color.')
      ctx.edit(s=>{s.look.hairColor=color},'commit',{panel:true})
      if(hair()!==color)throw new CommandError('The editor rejected this hair color.')
      break
    case 'humanoit_set_garment_color':
      if(!target())throw new CommandError('Unknown garment. Inspect the current outfit again.')
      ctx.edit(()=>editRegion(target(),'whole','material','color',color),'commit',{panel:true})
      if(target().regions.whole.material.color.toLowerCase()!==color.toLowerCase())throw new CommandError('The editor rejected this dye.')
      break
  }
  return state.parse({access,panel:ctx.tab,engine:ctx.s.engine,busy:!!reason,hairColor:hair(),
    ...(reason&&{busyReason:reason}),
    ...(access==='control'&&{files:!!options.files,capture:!!options.capture}),
    ...(ctx.files?.projectsAccess&&{projects:ctx.files.projectsAccess}),
    garments:items().map(item=>({id:item.id,color:item.regions.whole.material.color}))})
}
