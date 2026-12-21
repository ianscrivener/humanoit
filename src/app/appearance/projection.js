import {Vector3,WebGLRenderTarget,SRGBColorSpace} from 'three'
import {cameraForReference} from '../reference-camera.js'
import {createView} from '../auto-align/features.js'
import {median,measure,readAtlas,unwrap} from './transfer.js'

const size=640
export function projection(ctx,pair,data,model=ctx.model,{referencePixels=false}={}){
  const item=pair.item(),{width,height,ratio,reverse}=data.photo
  const view=createView(ctx,pair,data,true,'face')
  if(!view)throw Error('Use a clear, centered front reference.')
  const {rows,point}=view.landmarks(model)
  const ang=(item.rotation||0)*Math.PI/180,c=Math.cos(ang),s=Math.sin(ang)
  const source=({x,y})=>{
    const dx=x-item.x,dy=y-item.y
    return [(dx*c-dy*s)/item.height,(dy*c+dx*s)/item.height]
  }
  const marks=rows.map(({model,photo,weight})=>{
    const [x,y]=source(model)
    return {x:model.x,y:model.y,dx:photo.x-x,dy:photo.y-y,weight}
  })
  const errors=marks.map(m=>Math.hypot(m.dx,m.dy)*item.height)
  if(median(errors)>.009||Math.max(...errors)>.024||Math.abs(item.camera?.yaw||0)>28)
    throw Error('Align the front face with Auto Align before solving appearance.')
  const toPixel=({x,y})=>[(.5+(reverse?-1:1)*x/ratio)*width-.5,(.5-y)*height-.5]
  // Smooth local reprojection corrects small landmark residuals without
  // moving a single vertex or modifying the saved camera.
  const project=id=>{
    const p=point(model.positions,id)
    let [x,y]=source(p),dx=0,dy=0,sum=0
    for(const m of marks){
      const w=m.weight/(.00008+(p.x-m.x)**2+(p.y-m.y)**2)**1.5
      dx+=w*m.dx;dy+=w*m.dy;sum+=w
    }
    const [px,py]=toPixel({x:x+dx/sum,y:y+dy/sum})
    // A portrait-sampler render uses the calibrated camera and image grid.
    // Apply landmark correction only to the reference, never to the model.
    if(referencePixels){
      const [u,v]=toPixel({x,y})
      return {px,py,u,v}
    }
    return {px,py,u:(.5+p.x/.24)*size-.5,v:(.5+p.y/.24)*size-.5}
  }
  const eyes=[toPixel(data.points[33]),toPixel(data.points[263])]
  if(Math.hypot(eyes[0][0]-eyes[1][0],eyes[0][1]-eyes[1][1])<65)
    throw Error('Use a larger face crop for skin detail.')
  return {uv:unwrap(ctx.body,project),toPixel}
}
// Use a temporary sRGB target, independent of the visible pane size and zoom.
// RenderTarget pixels are bottom-up, matching v in projection().
export function probe(ctx,item,uv){
  const {renderer,figure,scene}=ctx.stage
  const target=new WebGLRenderTarget(size,size,{colorSpace:SRGBColorSpace})
  const camera=cameraForReference()('Front',item.camera,size,size,size/.24,size/2,size/2)
  const center=new Vector3().fromArray(ctx.model.joints,ctx.body.jointNames.indexOf('head')*3)
  center.y+=.052;center.z+=.024
  camera.position.add(center).add(figure.group.position)
  camera.updateMatrixWorld()
  const data=new Uint8Array(size*size*4)
  return {read(look,model=ctx.model,scan=measure){
    const prev=renderer.getRenderTarget()
    try{
      figure.update(model,look)
      renderer.setRenderTarget(target)
      renderer.clear()
      renderer.render(scene,camera)
      renderer.readRenderTargetPixels(target,0,0,size,size,data)
      return scan(readAtlas(uv,{width:size,height:size,data},true))
    }finally{renderer.setRenderTarget(prev)}
  },dispose(){target.dispose()}}
}

