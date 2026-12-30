// Detached render-lab portraits only. Keep both the wizard depth texture and
// its projection intact when borrowing an editor with shadow auto-update off.
import {PCFSoftShadowMap} from 'three'

const rigs=new WeakMap()
const span=.62, resolution=2048, halfAngle=3*Math.PI/180

function focus(camera,center){
  if(!camera?.isOrthographicCamera||camera.view?.enabled||!center?.isVector3)
    throw Error('Portrait shadows require an orthographic head camera and a world-space head center')
  camera.updateWorldMatrix(true,false)
  const p=center.clone().applyMatrix4(camera.matrixWorldInverse)
  const {left,right,top,bottom,zoom,near,far}=camera
  const w=(right-left)/zoom,h=(top-bottom)/zoom,x=(left+right)/2,y=(top+bottom)/2
  // Aim along this view's optical axis at the depth of the fitted head.
  // A rotated or registered camera can differ from the wizard camera.
  if(!(w>0&&h>0&&Math.hypot(w,h)<span&&-p.z>near&&-p.z<far&&
    Math.abs(p.x-x)<w/2&&Math.abs(p.y-y)<h/2))
    throw Error('Portrait shadows require a close view containing the fitted head')
  return p.set(x,y,p.z).applyMatrix4(camera.matrixWorld)
}

function prepare(lamp,shadow,point){
  lamp.updateWorldMatrix(true,false)
  lamp.target.updateWorldMatrix(true,false)
  const cam=shadow.camera
  // studioVisibility in src/studio/softbox.js measures blocker separation
  // using this depth range and radius in texels at 100 mm separation.
  Object.assign(cam,{near:.1,far:10,zoom:1,view:null})
  shadow.updateMatrices(lamp)
  const p=point.clone().applyMatrix4(cam.matrixWorldInverse)
  if(!(Number.isFinite(p.x)&&Number.isFinite(p.y)&&-p.z>cam.near&&-p.z<cam.far))
    throw Error('The portrait is outside the directional light depth range')
  const r=span/2
  Object.assign(cam,{left:p.x-r,right:p.x+r,bottom:p.y-r,top:p.y+r})
  cam.updateProjectionMatrix()
  shadow.mapSize.set(resolution,resolution)
  shadow.intensity=lamp.shadow.intensity
  shadow.normalBias=.00055
  shadow.bias=-.0002/(cam.far-cam.near)
  shadow.radius=.1*Math.tan(halfAngle)*resolution/span
  shadow.needsUpdate=true
  shadow.updateMatrices(lamp)
}

// Call only for an explicitly requested portrait pass, after setMood.
// Restore in finally before the next setMood or any standard control draw.
export function configurePortraitShadows(light,camera,{center,renderer}={}){
  const map=renderer?.shadowMap
  if(!map?.enabled||map.type!==PCFSoftShadowMap||renderer.capabilities?.reversedDepthBuffer||
    renderer.capabilities?.maxTextureSize<resolution)
    throw Error('Portrait shadows require a 2048 px PCF Soft shadow map with standard depth')
  const point=focus(camera,center)
  const lamps=[...new Set([light?.activeKey??light?.key,light?.activeFill??light?.fill,light?.edge,light?.back])]
    .filter(lamp=>lamp?.visible&&lamp.castShadow)
  if(!lamps.length||lamps.some(lamp=>!lamp.isDirectionalLight||!lamp.shadow?.isDirectionalLightShadow))
    throw Error('Portrait shadows require directional shadow casters')
  if(!rigs.has(light))rigs.set(light,{targets:new Map()})
  const rig=rigs.get(light)
  if(rig.restore)throw Error('Finish the current portrait shadow pass first')
  const originals=lamps.map(lamp=>[lamp,lamp.shadow])
  // Prepare all lamps before swapping any of them. Reuse only the private
  // render targets, even when front and profile share a single GPU context.
  for(const lamp of lamps){
    if(!rig.targets.has(lamp))rig.targets.set(lamp,lamp.shadow.clone())
    prepare(lamp,rig.targets.get(lamp),point)
  }
  const needsUpdate=map.needsUpdate
  for(const lamp of lamps)lamp.shadow=rig.targets.get(lamp)
  map.needsUpdate=true
  function restore(){
    if(rig.restore!==restore)return
    for(const [lamp,shadow] of originals)lamp.shadow=shadow
    map.needsUpdate=needsUpdate
    delete rig.restore
  }
  rig.restore=restore
  return restore
}

export function disposePortraitShadows(light){
  const rig=rigs.get(light)
  if(!rig)return
  rig.restore?.()
  for(const shadow of rig.targets.values())shadow.dispose()
  rigs.delete(light)
}
