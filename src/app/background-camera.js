import {patchOptics,readOptics} from '../studio/optics.js'

// Share the same horizontal Super 35 lens as the main Camera settings.
export function readBackgroundFov(ctx){
  return readOptics(ctx.s.camera,ctx.stage.cropGate||ctx.stage.camera?.aspect||1,ctx.body?.native?.camera).fov
}
export function setBackgroundFov(ctx,value,phase='commit'){
  if(ctx.loading)return
  if(!Number.isFinite(value)||value<1||value>170)throw Error('Field of view must be between 1 and 170 degrees.')
  ctx.view.stop()
  ctx.edit(s=>{s.camera=patchOptics(s.camera,{fov:value},ctx.body.native?.camera)},phase,{scene:false})
  ctx.stage.setOptics(ctx.s.camera)
  ctx.updateView()
}
