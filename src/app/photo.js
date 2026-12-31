import {moods,sceneRigLook,solidBackdrop} from '../studio/rig-light.js'
import {preference} from './preferences.js'
import {Vector2} from 'three'
import {hasSceneBackground,suspendSceneBackground} from '../studio/ground-projection.js'

// Render at the camera aspect, including when the reference grid is using
// the full canvas. The live buffer must survive a failed still as well.
export function photo(ctx,max=Infinity,square=false,transparent=false,res=0){
  const {renderer,cropGate}=ctx.stage
  if(!res&&!(cropGate&&ctx.dom?.references?.active))return drawPhoto(ctx,max,square,transparent)
  const before=renderer.getSize(new Vector2()),ratio=renderer.getPixelRatio()
  const aspect=cropGate||before.x/before.y
  const w=res||renderer.domElement.width,h=res||renderer.domElement.height
  const width=Math.max(1,Math.round(Math.min(w,h*aspect)))
  const height=Math.max(1,Math.round(Math.min(h,w/aspect)))
  try{
    renderer.setDrawingBufferSize(width,height,1)
    return drawPhoto(ctx,max,square,transparent)
  }finally{renderer.setDrawingBufferSize(before.x,before.y,ratio)}
}

// Match the stage's elliptical CSS background when capturing transparent WebGL.
function drawPhoto(ctx,max,square,transparent){
  const {stage}=ctx
  // Imported textures are rendered by Three, not painted on the output
  // canvas. Transparent exports still retain environmental illumination.
  const scene=stage.scene,background=!stage.safeGraphics&&hasSceneBackground(scene)
  const restore=transparent||stage.safeGraphics?suspendSceneBackground(scene):()=>{}
  try{stage.render({studioOnly:true})}
  finally{restore()}
  const image=stage.renderer.domElement,w=image.width,h=image.height
  const scale=Math.min(1,max/Math.max(w,h))
  const out=document.createElement('canvas')
  out.width=square?max:Math.round(w*scale)
  out.height=square?max:Math.round(h*scale)
  const g=out.getContext('2d')
  if(!transparent&&!background){
    const view=stage.camera?.view
    if(view?.enabled){
      // Keep the original backdrop registration on a cropped frustum.
      g.save()
      g.scale(out.width/view.width,out.height/view.height)
      g.translate(-view.offsetX,-view.offsetY)
      paintBackground(ctx,g,{width:view.fullWidth,height:view.fullHeight})
      g.restore()
    }else paintBackground(ctx,g,out)
  }
  if(square&&(stage.cropGate||ctx.isolatedHands&&w<h)){
    const fit=max/Math.max(w,h),width=w*fit,height=h*fit
    g.drawImage(image,(max-width)*.5,(max-height)*.5,width,height)
  }else if(square){
    const n=Math.min(w,h)
    g.drawImage(image,.5*(w-n),.5*(h-n),n,n,0,0,max,max)
  }else g.drawImage(image,0,0,out.width,out.height)
  return out
}
export function paintBackground(ctx,g,out){
  const look=ctx.s.look,color=solidBackdrop(look)
  if(color){
    g.fillStyle=color
    g.fillRect(0,0,out.width,out.height)
    return
  }
  const bg=moods[sceneRigLook(look,false).light].bg
  const [_,tx,ty]=bg.match(/at (\d+)% (\d+)%/)
  const cx=+tx*.01*out.width,cy=+ty*.01*out.height
  const rx=Math.SQRT2*Math.max(cx,out.width-cx),ry=Math.SQRT2*Math.max(cy,out.height-cy)
  g.save();g.scale(1,ry/rx)
  const blend=g.createRadialGradient(cx,cy*rx/ry,0,cx,cy*rx/ry,rx)
  for(const [i,[,hex,f]] of [...bg.matchAll(/(#[\da-f]+)(?: (\d+)%)?/gi)].entries())blend.addColorStop(f?Number(f)*.01:0,hex)
  g.fillStyle=blend;g.fillRect(0,0,out.width,out.height*rx/ry)
  g.restore()
}
export function thumbnail(ctx){
  const restoreGroom=ctx.groomInspection?.suspend()
  try{return photo(ctx,240,true).toDataURL('image/jpeg',.88)}
  finally{
    restoreGroom?.()
    const debug=ctx.s.look.fiberDebug
    if(ctx.dom?.references?.active||!restoreGroom&&debug&&debug!=='off')ctx.stage.render()
  }
}
export function capture(ctx,{size=preference('captureSize'),transparent=preference('transparentPNG')}={}){
  return new Promise((resolve,reject)=>{
    const {stage}=ctx,{renderer}=stage
    const res=[2048,3840,6144].includes(size)?Math.min(size,renderer.capabilities.maxTextureSize):0
    const floors=stage.floors||[stage.floor.floor],show=floors.map(floor=>floor.visible)
    const restoreGroom=ctx.groomInspection?.suspend()
    try{
      if(transparent)for(const floor of floors)floor.visible=false
      const canvas=photo(ctx,Infinity,false,transparent,res)
      canvas.toBlob(v=>v?resolve(v):reject(Error('PNG encoding failed')),'image/png')
    }finally{
      restoreGroom?.()
      floors.forEach((floor,i)=>floor.visible=show[i])
      stage.render()
    }
  })
}
