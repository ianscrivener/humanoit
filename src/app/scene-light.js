import {sceneAction,traceSpan,traceNote} from '../studio/scene-timing.js'
import {moods} from '../studio/rig-light.js'

export const isRigPreset=id=>id!=='none'&&Object.hasOwn(moods,id)
export const sceneLightingMode=look=>look.light==='none'?'Background':'Light rig'

// The existing saved light choice is the source of truth for the tab.
// Remember only the previous rig name; never rewrite its authored sliders.
export function setSceneLightingMode(ctx,mode,preset){
  if(ctx.loading||!['Light rig','Background'].includes(mode))return
  const look=ctx.s.look,background=mode==='Background'
  const id=background?'none':preset??(isRigPreset(look.light)?look.light:
    isRigPreset(look.sceneRigPreset)?look.sceneRigPreset:'nocturne')
  if(!background&&!isRigPreset(id))return
  const panorama=look.sceneBackground?.mode==='panorama'
  if(look.light===id&&(!panorama||look.sceneBackground.lighting===background))return
  const stage=ctx.stage
  // In a stable viewport, preserve the exact displayed posed/simulated frame.
  // Use the normal draw path for playback and active previews or comparisons.
  const live=!!stage?.model&&!ctx.motion?.active&&!ctx.motion?.dynamic&&
    !ctx.footLift?.active&&!ctx.comparing&&!stage.reference&&!ctx.pending&&!ctx.bodyPreview
  const beforeMode=look.light,beforeId=look.sceneBackground?.id,beforeLighting=look.sceneBackground?.lighting
  const result=sceneAction('Switch lighting mode',{mode,previous:look.light,preset:id,hasPanorama:panorama,liveModel:live},trace=>{
      if(ctx.s.look.light!==beforeMode||ctx.s.look.sceneBackground?.id!==beforeId||
        ctx.s.look.sceneBackground?.lighting!==beforeLighting)return
      const liveNow=!!stage?.model&&!ctx.motion?.active&&!ctx.motion?.dynamic&&
        !ctx.footLift?.active&&!ctx.comparing&&!stage.reference&&!ctx.pending&&!ctx.bodyPreview
      return traceSpan(trace,'Editor commit',()=>ctx.edit(s=>{
        traceNote(trace,'Lighting mode change',{environmentRequested:!!(panorama&&background)})
        if(background&&isRigPreset(s.look.light))s.look.sceneRigPreset=s.look.light
        if(!background)delete s.look.sceneRigPreset
        s.look.light=id
        if(s.look.sceneBackground?.mode==='panorama')s.look.sceneBackground.lighting=background
        if(liveNow){
          const preview=ctx.hairPreview?.state===s?{...s.look,...ctx.hairPreview.look,light:id,sceneBackground:s.look.sceneBackground}:s.look
          stage.update(stage.model,preview)
        }
      },'commit',{panel:true,scene:!liveNow}))
    })
  if(result?.then)return result.catch(error=>{if(ctx.error)ctx.error(error);else throw error})
  return result
}

export function setLightRigPreset(ctx,id){
  if(!Object.hasOwn(moods,id))return
  return setSceneLightingMode(ctx,id==='none'?'Background':'Light rig',id==='none'?undefined:id)
}
