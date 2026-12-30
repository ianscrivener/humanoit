import {Vector3} from 'three'
import {photo} from './photo.js'
import {currentQuality} from '../studio/quality.js'

const up=new Vector3(0,1,0)
const passes=[
  {label:'Scene',angle:0},{label:'Key −60°',angle:-60},{label:'Key +60°',angle:60},
  {label:'Clay skin',angle:0,clay:true}
]
export const facePasses=passes.map(p=>p.label)

function frame(ctx){
  // A dolly can move the depth precision plane without changing the lens.
  const {camera,cropGate,cropDepth,lensNear}=ctx.stage
  return {
    view:ctx.view.save(ctx.crop,ctx.side),rotation:camera.quaternion.clone(),
    lens:[camera.type,camera.fov,camera.aspect,camera.zoom,lensNear??camera.near,cropGate,cropDepth,
      camera.view?.enabled?JSON.stringify(camera.view):''].join('|')
  }
}
function applyFrame({camera,orbit},{view,rotation}){
  camera.position.fromArray(view.position)
  camera.up.fromArray(view.up??[0,1,0])
  camera.quaternion.copy(rotation)
  orbit.target.fromArray(view.target)
}

// Use the same still path as the editor. Only touch draw inputs and restore
// them synchronously, without a model update, project edit or orbit event.
export function faceSnapshot(ctx,baseline,shoot=photo){
  const {stage}=ctx,{pipeline,renderer,light,figure}=stage
  if(ctx.dom?.references?.active||stage.reference||ctx.motion?.active||ctx.view.spin)
    throw Error('Pause motion and turntable, then close References and Compare.')
  if(pipeline.id!=='realistic'||!figure.portrait?.face.visible)
    throw Error('Choose Realistic in Full view to compare the face.')
  if(ctx.eyes?.mode&&ctx.eyes.mode!=='off')throw Error('Turn off eye motion to compare fixed poses.')
  if(figure.surface.overrides?.pending)throw Error('Wait for the face textures to finish loading.')
  const {skinLibraryStatus,bodyTextureStatus}=figure.surface.material.userData
  if(skinLibraryStatus||bodyTextureStatus)throw Error(skinLibraryStatus||bodyTextureStatus)
  if(pipeline.look.fiberDebug&&pipeline.look.fiberDebug!=='off')throw Error('Turn off hair inspection before taking a snapshot.')
  const key=light.activeKey
  if(!key.visible||!key.intensity)throw Error('Raise the key light to compare its angles.')
  const live=frame(ctx),fixed=baseline?.frame??live
  if(live.lens!==fixed.lens)throw Error('The lens, crop or aspect changed. Restore it or take a new snapshot.')
  const {clayMode}=figure.surface.uniforms
  const clay=clayMode.value,position=key.position.clone(),target=key.target.position
  const look=pipeline.look,profile=currentQuality(look.quality)
  const caption=(profile?.name??'Studio')+' · '+(look.fiberQuality??'auto')+' fibers'
  const lighting=JSON.stringify([look.light,look.backdrop,look.exposure,profile?.post,profile?.optics,
    ...[key,light.activeFill,light.edge,light.back,light.hemi,...light.points].filter(l=>l.visible)
      .map(l=>[l.position,l.target?.position,l.color,l.intensity,l.angle,l.penumbra])])
  const images=[]
  try{
    applyFrame(stage,fixed)
    for(const {angle,clay:isolated} of passes){
      key.position.copy(position)
      if(angle)key.position.sub(target).applyAxisAngle(up,angle*Math.PI/180).add(target)
      renderer.shadowMap.needsUpdate=true
      clayMode.value=isolated?1:clay
      const image=shoot(ctx,Infinity,false,false,1280)
      if(baseline&&(image.width!==baseline.images[0].width||image.height!==baseline.images[0].height))
        throw Error('The snapshot size changed. Restore the viewport or take a new snapshot.')
      images.push(image)
    }
    return {frame:fixed,caption,images,lighting}
  }finally{
    clayMode.value=clay
    key.position.copy(position)
    applyFrame(stage,live)
    renderer.shadowMap.needsUpdate=true
    stage.render()
  }
}
