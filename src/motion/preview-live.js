import {animateIdentity} from './frame.js'
import {loadRoutine} from './routines.js'

// While the worker is solving cloth, use the same routine sampler, rig,
// face and planted stance as preview-section. Ordinary playback supplies
// the live garment groups and lock solver. Never publish these frames.
export async function liveRoutine(ctx,template,load=loadRoutine,animate=animateIdentity){
  const clip=await load(template,undefined,ctx.runtime.root.head.rawControls)
  const {length,fps}=clip
  let actor,binding,frame,at
  function pose(time,force=false){
    if(ctx.model!==binding){
      binding=ctx.model
      actor=animate(ctx.runtime.root,binding,ctx.s,clip,{ground:false})
      at=undefined
    }
    // Do not run the live garment and pressure passes at monitor refresh
    // rate. Skip overdue samples instead of doing catch-up work on the UI.
    const t=Math.round(time*fps)/fps
    if(t===at)return force?frame:null
    const seek=at===undefined||t<at||t-at>.2
    // Outside the lab a routine's keyed stance goes through body
    // Dynamics even when there are no garments or the lab is off.
    const sample=!ctx.dynamics.active?.()&&actor.forDynamics||actor.pose
    const source=sample(t,seek)
    const model=ctx.dynamics.update(source,t,seek)
    frame={...model,hairPlayback:true,routinePreview:true}
    at=t
    return frame
  }
  return {provisional:true,template,length,fps,pose,get model(){return frame}}
}
