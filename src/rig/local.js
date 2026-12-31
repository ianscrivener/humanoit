import {requireFullRig} from '../accessories/assets.js'
import {performanceSettings} from '../head/performance.js'
import {writeDNA} from '../epic/package-writer.js'
import {loadRoutine} from '../motion/routines.js'
import {getAsset,saveAsset,normalizeProject} from '../app/storage.js'
import {checkRig,neutralState,detachRig,modes,rigSignature,rigSupport,animationOptions} from './schema.js'
import {fittedShapes,loadRigShapes,transientShapes,mappedPoses} from './morphs.js'
import {buildPoseGrid} from './pose-review.js'
import {sampleMixShapes} from './pose-mix-fit.js'
import {loadClip} from '../motion/clip.js'
import {glb,posedRig} from '../studio/rig-export.js'
import {joinRig} from './combined.js'
import {withBakedHair} from '../hair-studio/bake.js'

function progress(ctx){
  let tick=0
  return async label=>{
    ctx.dom.busy.textContent=label
    if(performance.now()-tick>65){await new Promise(resolve=>setTimeout(resolve,8));tick=performance.now()}
  }
}
async function attach(s,key,bytes,name){
  s.attachments[key]=await saveAsset(bytes,name,{bytes:bytes.byteLength})
}
export async function buildRig(ctx,mode){
  if(!modes.includes(mode))throw Error('Choose a supported character rig.')
  const support=rigSupport(ctx.runtime.root,ctx.model,mode)
  if(support.status!=='available')throw Error(support.reason)
  const step=progress(ctx)
  ctx.motion.stop()
  const s=detachRig(ctx.snapshot())
  const neutral=neutralState(s),b=ctx.runtime.root
  try{
    const m=ctx.fitIdentity(false,neutral)
    const rig=joinRig(posedRig(b,m),b,m,performanceSettings(neutral))
    rig.skeleton.dispose()
    const version=import.meta.env?.HUMANOIT_PROFILE_ONLY?2:1
    if(version===1){
      await step('Calibrating the neutral body…')
      await attach(s,'rigBody',await writeDNA(b,'body',m,neutral),'body.dna')
      await step('Calibrating the face…')
      await attach(s,'rigFace',await writeDNA(b,'face',m,neutral),'face.dna')
    }
    if(mode==='shapes'){
      const bytes=await fittedShapes(b.head,performanceSettings(neutral),(i,n)=>step('Fitting expressions · '+i+' / '+n))
      await attach(s,'rigShapes',bytes,'expressions.ark.gz')
      s.attachments.rigShapes.faceFidelity=s.look.faceFidelity===true
    }
    await step('Saving rig data…')
    s.rig={version,mode,signature:await rigSignature({...s,rig:{version,mode}}),
      options:{multi:!!ctx.rigMulti,reel:false,clip:null}}
    // The same validation path used on reopen catches nonportable recipes.
    await checkRig(normalizeProject(s,ctx.library),getAsset)
  }finally{ctx.draw();ctx.repaint()}
  await ctx.replace(s,{fit:false,keep:true,id:ctx.saveId,tab:'Pose',sub:'Rigging'})
  ctx.notify('Rig ready · '+(mode==='shapes'?'1,185 joints and 51 expressions':'1,185 joints'))
}
export async function removeRig(ctx){
  const doc=detachRig(ctx.snapshot())
  await ctx.replace(doc,{fit:false,keep:true,id:ctx.saveId})
  ctx.notify('Rig removed. Shape editing is available again.')
}
// Fit the face directly for a game export without creating DNA files,
// locking the editor or replacing the user's existing animation rig.
export async function exportGame(ctx,name,onGarments,options){
  requireFullRig(ctx.s)
  const support=rigSupport(ctx.runtime.root,ctx.model,'game')
  if(support.status!=='available')throw Error(support.reason)
  const project=ctx.snapshot(),state=neutralState(project),step=progress(ctx)
  const mix=!options?.vrm&&animationOptions(project).poseMix
  try{
    await step('Preparing the game skeleton…')
    if(options?.vrm){
      const {vrmAngles}=await import('./vrm.js')
      state.pose='t'
      state.angles=vrmAngles(ctx.runtime.root,ctx.fitIdentity(false,state))
    }
    const m=ctx.fitIdentity(false,state)
    const shapes=await transientShapes(ctx.runtime.root.head,performanceSettings(state),
      (i,n)=>step('Fitting expressions · '+i+' / '+n))
    let sampled
    if(mix){
      const head=ctx.runtime.root.head
      sampled=sampleMixShapes(head,performanceSettings(state),mappedPoses(head),mix,shapes)
    }
    const look={...state.look,shade:'studio'}
    // Fit the real lash guides even when the viewport uses textured cards.
    if(options?.cards==='solid'&&look.creatorLashes?.bEnableGrooms===false)look.creatorLashes={...look.creatorLashes,bEnableGrooms:true}
    if(options?.cards)look.gameCards=options.cards
    ctx.stage.update(m,look,false)
    const write=()=>glb(ctx.stage,name,ctx.resolution||2048,
      {state,shapes:sampled?.shapes??shapes,gameMix:sampled?.model,game:options||true,lod:options?.lod,progress:step},{onGarments,textures:options?.textures})
    return await (options?.hair?write():withBakedHair(ctx,write))
  }finally{ctx.draw();ctx.repaint()}
}
export async function exportAnimation(ctx,name,onGarments,onNeutral,{textures}={}){
  const s=ctx.snapshot()
  const options=animationOptions(s)
  const support=rigSupport(ctx.runtime.root,ctx.model,'animation',options)
  if(support.status!=='available')throw Error(support.reason)
  if(!s.rig&&!ctx.runtime.root.assemble)throw Error('Build a rig in Pose → Rigging first.')
  await checkRig(s,getAsset)
  const state=neutralState(s),step=progress(ctx)
  await step('Reading the fitted rig…')
  const saved=await loadRigShapes(ctx.runtime.root.head,s,getAsset,
    (i,n)=>step('Refitting expressions for the current look · '+i+' / '+n))
  const {poseMix,poseSamples:selection,multi}=options
  let samples
  if(saved&&selection){
    await step('Sampling selected expressions…')
    const head=ctx.runtime.root.head,available=mappedPoses(head)
    const entries=selection.map(name=>available.find(entry=>entry.name===name))
    samples=buildPoseGrid(head,performanceSettings(state),entries,saved)
  }
  const source=s.rig?.options?.clip
  const motion=source?.id?{clip:await loadClip(source.id),start:source.start,end:source.end}:null
  try{
    const m=ctx.fitIdentity(false,state)
    ctx.stage.update(m,{...s.look,shade:'studio'},false)
    await onNeutral?.()
    return await withBakedHair(ctx,()=>glb(ctx.stage,name,ctx.resolution||2048,
      {state,shapes:samples?.shapes??saved,poseGrid:samples?.grid,poseMix,motion,multi,reel:s.rig?.options?.reel,progress:step},{onGarments,textures}))
  }finally{ctx.draw();ctx.repaint()}
}

// Voice bakes target the fitted neutral head. A temporary export rig keeps
// the user's authored pose, rig settings and existing attachments intact.
export async function exportVoice(ctx,name,clip){
  const fps=clip.length<=109?50:30
  const speechBody=await loadRoutine('quiet'),voice=clip
  clip={...voice,body:true,planted:true,sampler(options){
    const face=voice.sampler(),stand=speechBody.sampler(options)
    return t=>({...stand(t),raw:face(t).raw})
  }}
  return exportPerformance(ctx,name,clip,fps,{speech:true})
}

// A face-only take uses the same fitted joints without adding a breathing
// routine. Keep the clip's own clock and always restore the authored pose.
export async function exportPerformance(ctx,name,clip,fps=clip.fps,{speech=false}={}){
  const state=neutralState(ctx.snapshot()),step=progress(ctx)
  try{
    const m=ctx.fitIdentity(false,state)
    ctx.stage.update(m,{...state.look,shade:'studio'},false)
    return await withBakedHair(ctx,()=>glb(ctx.stage,name,ctx.resolution||2048,
      {state,motion:{clip,fps},performance:true,speech,multi:true,progress:step}))
  }finally{ctx.draw();ctx.repaint()}
}
