import {Matrix4,Scene,Vector3,WebGLRenderTarget,SRGBColorSpace} from 'three'
import {cameraForReference} from '../reference-camera.js'
import {resolvePipeline} from '../../studio/preview-pipelines.js'
import {keyDiskScale} from '../../studio/key-disk.js'
import {makeLight} from '../../studio/rig-light.js'
import {createFigure} from '../../studio/figure.js'
import {keepFrame} from '../../studio/stage.js'
import {currentQuality} from '../../studio/quality.js'
import {anatomy} from '../../head/anatomy.js'
import {getAsset} from '../storage.js'

// Transform the board's calibrated projection to the detector's pixel grid.
// MediaPipe rounds width to four pixels. Use the original aspect ratio when
// mapping x, and restore the detector's retry mirror in readback, not by
// reversing the camera frustum (which changes back-face culling).
export function portraitCamera(item,photo,pivot,rect=photo,angle='Front'){
  const camera=cameraForReference()(angle,item.camera,1000,1000,1000,500,500)
  camera.position.add(pivot)
  camera.updateMatrixWorld()
  const {width:w,height:h,ratio,reverse}=photo
  const {width,height,x=0,y=0}=rect
  const theta=(item.rotation||0)*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta)
  const u=w/(ratio*item.height*width),v=h/(item.height*height)
  const left=reverse?w-x-width:x
  const dx=(w-2*left-width)/width-2*u*(c*item.x-s*item.y)
  const dy=(height+2*y-h)/height-2*v*(s*item.x+c*item.y)
  camera.projectionMatrix.premultiply(new Matrix4().set(
    u*c,-u*s,0,dx,
    v*s, v*c,0,dy,
    0,0,1,0,
    0,0,0,1
  ))
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  return camera
}

// Groom parameters do not deform the skin. Reuse the last complete pose
// during strand fitting, but always rebind the candidate's actual controls.
const groomKeys=new Set(anatomy.Brows.filter(p=>p.groom).map(p=>p.id))
function poseKey({look,attachments,wardrobe,camera,...body}){
  return JSON.stringify(body,(k,v)=>groomKeys.has(k)?undefined:v)
}

function evaluate(ctx,state){
  // The pose backend reuses its output buffers. Preserve the live arrays
  // before fitting and copy the candidate before returning them to the UI.
  const active=ctx.activeFile,live=ctx.model,save=keepFrame(live)
  try{return keepFrame(ctx.fitIdentity(false,state))}
  finally{
    ctx.activeFile=active
    for(const k of Object.keys(live))if(ArrayBuffer.isView(live[k]))live[k].set(save[k])
    if(live.skin)for(const k of Object.keys(live.skin))live.skin[k].set(save.skin[k])
  }
}

export {evaluate as evaluatePortrait}

// Apply preview exposure and lamp gains once to a detached look. Fitting
// adjusts the authored scene values, exactly as in the viewport.
export function bindPortraitLook(figure,light,model,source,{hideBrows,hideHair}){
  const look={...resolvePipeline(source).look}
  if(hideHair)look.showHair=false
  if(hideBrows){look.browDensity=0;look.browFill=0}
  figure.update(model,look)
  light.setMood(look.light,look)
  figure.surface.keyDisk.update(keyDiskScale(light.activeKey,look.keyDiameter),light.activeKey)
  return look
}

// Dedicated mesh, materials, lights and shadow map. Only the GPU context is
// shared. No scene replacement, DOM calls, editor setup or history writes.
// Attachments and base identity assets are fixed for a whole solve.
export async function createPortraitSampler(ctx,state,data){
  const {photo:front}=data
  if(!front||data.crop||!state.attachments?.faceReferenceFront?.height)throw Error('Align the front face before sampling.')
  const {renderer}=ctx.stage
  const scene=new Scene(),light=makeLight(scene)
  const figure=await createFigure(ctx.body)
  scene.add(figure.group)
  const target=new WebGLRenderTarget(1,1,{colorSpace:SRGBColorSpace,samples:4})
  const bone=3*ctx.body.jointNames.indexOf('head')
  let closed=false,buf,pose,signature
  function dispose(){
    if(closed)return
    closed=true
    target.dispose()
    light.dispose()
    figure.dispose()
    scene.clear()
    pose=buf=null
  }
  try{
    const files=state.attachments
    await figure.surface.overrides.restore(files,getAsset,renderer.capabilities.maxTextureSize)
    if(files.groom)figure.studio.attach(files.groom.id,await getAsset(files.groom.id))
    for(const slot of ['outer','bottom','head']){
      const file=files[slot]
      if(file)await figure.wardrobe.importGLB(await getAsset(file.id),{slot,fit:file.fit||'auto'})
    }
  }catch(e){dispose();throw e}

  async function draw(candidate,{hideBrows=false,hideHair=false,rect,model,angle='Front',photo=front}){
    if(closed)throw Error('Portrait sampler disposed.')
    const {x=0,y=0,width,height}=rect??photo
    if(![x,y,width,height].every(Number.isInteger)||x<0||y<0||width<=0||height<=0||
      x+width>photo.width||y+height>photo.height)throw Error('Invalid portrait sample bounds.')
    if(!model){
      const key=poseKey(candidate)
      if(key!==signature){pose=evaluate(ctx,candidate);signature=key}
      model={...pose,head:{...pose.head,brows:candidate.head?.anatomy}}
    }
    const pivot=new Vector3().fromArray(model.joints,bone)
    pivot.y+=.052;pivot.z+=.024
    const camera=portraitCamera(candidate.attachments['faceReference'+angle],photo,pivot,rect,angle)
    const look=bindPortraitLook(figure,light,model,candidate.look,{hideBrows,hideHair})
    // Motion playback is independent of appearance. Always compare resting hair.
    if(figure.studio?.simulation)figure.studio.stop()
    if(closed)throw Error('Portrait sampler disposed.')
    const prev=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
    const {needsUpdate,enabled}=renderer.shadowMap
    target.setSize(width,height)
    if(buf?.length!==4*width*height)buf=new Uint8Array(4*width*height)
    try{
      renderer.setRenderTarget(target)
      renderer.shadowMap.enabled=currentQuality(look.quality)?.flags.bDynamicShadows!==false
      renderer.shadowMap.needsUpdate=true
      renderer.clear()
      renderer.render(scene,camera)
      renderer.readRenderTargetPixels(target,0,0,width,height,buf)
    }finally{
      Object.assign(renderer.shadowMap,{needsUpdate,enabled})
      renderer.setRenderTarget(prev,face,level)
    }
    const out=new Uint8ClampedArray(buf.length)
    const src=new Uint32Array(buf.buffer),dst=new Uint32Array(out.buffer)
    if(photo.reverse){
      for(let i=0,j=src.length-1;i<src.length;i++,j--)dst[i]=src[j]
    }else for(let i=0,j=src.length-width;i<src.length;i+=width,j-=width)dst.set(src.subarray(j,j+width),i)
    return {x,y,width,height,data:out,reverse:photo.reverse,ratio:photo.ratio}
  }
  // Face textures can finish asynchronously. Queue concurrent samples so
  // another candidate cannot replace this figure while textures resolve.
  // A supplied model may point into pose buffers reused by the next caller.
  let ready=Promise.resolve()
  function render(candidate=state,options={}){
    const settings=options.model?{...options,model:keepFrame(options.model)}:options
    const result=ready.then(()=>draw(candidate,settings))
    ready=result.then(()=>{},()=>{})
    return result
  }
  return {render,dispose}
}
