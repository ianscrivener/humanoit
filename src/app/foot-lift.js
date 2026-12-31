import {createLegLift} from '../extremities/lift.js'
import {createToeRelax} from '../extremities/relax.js'
import {restProfile} from '../extremities/rest-profile.js'
import {springProfile} from '../dynamics/toe-spring.js'

// Only the display frame is lifted. The fitted model remains the input to
// edits, measurements, history and export. Reverse the same path on a tap.
export function footLift(ctx){
  let leg,target,phase=0,request=0,last=0,source,lift,relax,surface
  const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches
  function bind(frame,drag=false){
    source=frame
    lift=createLegLift(ctx.body,source)
    relax=createToeRelax(ctx.body,source)
    if(!drag||!surface){
      const base=source.positions.slice()
      surface={base,delta:new Float32Array(base.length),scale:1,pose:{}}
    }
  }
  function show(full=false){
    const t=phase*phase*(3-2*phase)
    const pose=lift(source,leg,t)
    const digits=ctx.s.digits,spring=springProfile(digits,leg)
    const profile=spring?{spring,load:(digits[leg]?.padCompression??digits.padCompression??50)*.01,
      moving:true,inspect:true,applied:source.springPose?.[leg]}:restProfile(digits,leg)
    const frame={...relax(pose,leg,t,profile),airToes:true,airToeSide:leg,airToeAmount:t,
      posed:source.skinMatrices?source:source.posed}
    surface.frame=frame
    const {base,delta}=surface
    for(let i=0;i<base.length;i++)delta[i]=frame.positions[i]-base[i]
    ctx.clothing.previewSurface(surface,frame)
    ctx.stage.update(frame,{...ctx.s.look,bodyEditing:true},false,!full)
  }
  function cancel(redraw=true){
    if(!leg)return
    cancelAnimationFrame(request)
    request=phase=last=0
    leg=target=null
    const frame=source
    lift=relax=source=surface=null
    if(redraw)ctx.stage.update(frame,ctx.s.look)
  }
  function step(now){
    request=0
    if(ctx.motion.suspended){last=now;request=requestAnimationFrame(step);return}
    try{
      const dt=last?Math.max(0,now-last):0
      last=now
      const delta=reduced()?1:dt/580
      phase=leg===target?Math.min(1,phase+delta):Math.max(0,phase-delta)
      if(!phase&&!target){cancel();return}
      if(!phase&&target!==leg)leg=target
      show()
      if(phase<1||leg!==target)request=requestAnimationFrame(step)
    }catch(error){
      cancel();ctx.refresh();ctx.error(error)
    }
  }
  function closeUp(angle,side){
    if(ctx.dom.references.active)return ctx.focus('feet')
    ctx.crop='feet'
    ctx.footCloseUp={angle,side}
    ctx.view.focus('feet',angle,true,side)
    ctx.updateView()
  }
  function toggle(side){
    if(ctx.loading||ctx.pending)return
    if(!leg){
      if(ctx.motion.active)ctx.motion.stop()
      if(ctx.crop!=='feet')ctx.focus('feet')
      bind(ctx.stage.model)
      leg=side
    }
    target=target===side?null:side
    const lens=ctx.footCloseUp
    if(target&&lens&&lens.side!==side)closeUp(lens.angle,side)
    ctx.refresh()
    if(!request){
      last=performance.now()
      request=requestAnimationFrame(step)
    }
  }
  // Rebind after a committed edit. During a drag the garment delta must
  // still be relative to the original, unlifted rest of the gesture.
  function update(frame,drag){
    bind(frame,drag)
    show(true)
  }
  return {get active(){return !!leg},get side(){return target},toggle,cancel,update,closeUp,refresh(){if(leg)show()}}
}
