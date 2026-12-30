import {identityKey} from '../rig/schema.js'
import {beardPatch,retainedStrokes} from '../portrait/beard-fit.js'
import {CommandError} from './errors.js'

const previews=new WeakMap()

async function readFit(ctx,source){
  const {projectStore}=await import('../app/project-catalog.js')
  const {readProject}=await import('../app/storage.js')
  if(!projectStore||projectStore.connected===false)throw new CommandError('Connect a Projects folder first.')
  const folder=projectStore.id
  const {bytes,version}=await projectStore.read(source,folder)
  const fit=await readProject(bytes,ctx.library,{faceOnly:true})
  if(projectStore.id!==folder||projectStore.connected===false)throw new CommandError('The Projects folder changed.')
  return {fit,folder,version}
}

// Bind the preview to this edit state, project, folder and exact incoming
// patch. Re-read on confirmation so a replaced file cannot slip through.
export async function importBeard(ctx,{source,expected,confirm},guard,revision,read=readFit){
  const {s,body,origin}=ctx
  function check(){
    guard()
    if(ctx.motion?.active)throw new CommandError('Pause playback before importing facial hair.')
    if(ctx.s!==s||ctx.body!==body||ctx.origin!==origin||revision(ctx)!==expected)
      throw new CommandError('Groom changed. List facial strokes and preview again.')
  }
  check()
  const {fit,folder,version}=await read(ctx,source)
  check()
  if(fit.engine!=='epic'||!fit.look.faceFidelity||!fit.look.fiberRecipe||identityKey(s)!==identityKey(fit))
    throw new CommandError('Choose a bound photo fit of the same character and sculpt.')
  let patch
  try{patch=beardPatch(s.look,fit.look,body)}catch(error){throw new CommandError(error.message)}
  // Attachments are project-specific. Preview any mismatch before applying
  // a groom-only edit and keep the receiving texture stack intact.
  const sourceOcclusion=fit.attachments?.mapFaceOcclusion?.id
  const targetOcclusion=s.attachments?.mapFaceOcclusion?.id
  const key=JSON.stringify([source,folder,version,expected,patch,sourceOcclusion,targetOcclusion])
  const retained=retainedStrokes(s.look).length
  const summary={retained,replaced:(s.look.faceGroom?.length??0)-retained,incoming:patch.faceGroom.length-retained,
    perRootDensity:!!(patch.faceGroomPhoto.beardSites&&patch.faceGroomPhoto.mustacheSites),
    sourceHasFaceOcclusion:!!sourceOcclusion,targetHasFaceOcclusion:!!targetOcclusion,
    centerFill:patch.mustacheCenterFill,enablesFidelity:!s.look.faceFidelity}
  if(!confirm){
    const token=crypto.randomUUID()
    previews.set(s,{token,key})
    return {...summary,applied:false,confirm:token,revision:expected}
  }
  const pending=previews.get(s)
  if(pending?.token!==confirm||pending.key!==key)throw new CommandError('Photo fit changed. Preview again.')
  previews.delete(s)
  ctx.edit(state=>Object.assign(state.look,patch),'commit',{panel:true})
  if(ctx.s!==s||s.look.faceGroom!==patch.faceGroom)throw new CommandError('The editor rejected the beard fit.')
  return {...summary,applied:true,revision:revision(ctx)}
}
