import {fittedHeight} from '../character/global-scale.js'
import {sceneSpan,sceneTrace,traceNote,renderSceneCounters} from './scene-timing.js'
import {previewFiberCulling} from '../portrait/fiber-culling.js'
import {suspendFiberInspection} from '../portrait/fiber-contact.js'
import {suspendSkinInspection} from '../skin/motion.js'
import {resolvePipeline} from './preview-pipelines.js'
import {previewMaterials} from './preview-materials.js'
import {tearDetail} from '../clothing/tear-render.js'
import {previewGeometry} from '../clothing/preview-geometry.js'
import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {createFigure,isDynamicFrame} from './figure.js'
import {studioSeat} from './seat.js'
import {createFloor} from './floor.js'
import {makeLight,moods,sceneRigLook,solidBackdrop} from './rig-light.js'
import {keyDiskScale} from './key-disk.js'
import {studioLook} from './fabric.js'
import {createWire} from './wire.js'
import {fitGate,readOptics,precisionNear} from './optics.js'
import {graphicsRecovery} from './graphics-recovery.js'
import {qualityPipeline} from './quality-pipeline.js'
import {sceneBackground} from './scene-background.js'
import {panoramaDefaults} from './background-settings.js'
import {suspendSceneBackground} from './ground-projection.js'

// OrbitControls can move the target without emitting change until it has
// travelled 1 mm. At eye distance that's several pixels in an on-demand view.
class PreviewOrbit extends OrbitControls {
  update(delta){
    const changed=super.update(delta)
    this.previousTarget??=this.target.clone()
    const panned=this.previousTarget.distanceToSquared(this.target)>1e-16
    this.previousTarget.copy(this.target)
    if(panned&&!changed)this.dispatchEvent({type:'change'})
    return changed||panned
  }
}

// The contact shadow takes five passes. Both feet remain planted in the
// standing routines, including the live phase before the bake arrives.
export function updateFloorShadow(floor,geometry,frame,last,now,group){
  if(!floor.floor.visible)return 0
  const playback=frame.blendPreview||isDynamicFrame(frame)
  if(playback&&last&&now-last<100)return last
  floor.refresh(geometry,group,frame.preview)
  return playback?now:0
}

// Share viewport controls while preserving the preset's skin, head, outfit and environment.
export function comparisonLook(other,{clothing,shade,renderStyle,pipelineSettings}){
  return {...other,clothing,shade,renderStyle,pipelineSettings}
}

function sameSettings(a,b){
  for(const key in a)if(a[key]!==b[key])return false
  for(const key in b)if(!(key in a))return false
  return true
}

export function syncComparisonPipeline(reference,appearance,pipeline){
  const {look,figure,wire,model,pipeline:previous}=reference
  const rebuild=!previous||look.clothing!==appearance.clothing||look.shade!==appearance.shade||
    look.renderStyle!==appearance.renderStyle
  if(rebuild||look.pipelineSettings!==appearance.pipelineSettings)
    reference.look=comparisonLook(look,appearance)
  // The dialog edits one draft object in place. Snapshot only the active
  // settings and skip the frozen character entirely on ordinary pose frames.
  const {id,settings}=pipeline
  if(!rebuild&&previous.id===id&&sameSettings(settings,previous.settings))return
  const display=resolvePipeline(reference.look,{id,settings:{...settings}})
  reference.pipeline=display
  if(rebuild){
    figure.update(model,{...display.look,quality:appearance.quality})
    wire.update(display.look.shade==='wire',display.look.wireShading)
  }else{
    // The main figure already applied the one shared scene light rig.
    display.preview?.({figure,wire},display.look)
  }
}

export async function createStage(host,body,{panOnDrag=false,safeGraphics=false,onGraphics,onReflectionStatus,syntheticComparison=false}={}){
  const scene=new T.Scene()
  let camera=new T.PerspectiveCamera(20,1,.012,80)
  const renderer=new T.WebGLRenderer({antialias:!safeGraphics,alpha:true,powerPreference:'high-performance',preserveDrawingBuffer:true})
  renderer.setPixelRatio(safeGraphics?1:Math.min(devicePixelRatio,2))
  let quality,safeMaterial,ready=false,comparison
  const graphics=onGraphics&&graphicsRecovery(renderer,{
    safe:safeGraphics,report:onGraphics,cancel:()=>{quality?.cancel();comparison?.stop()},redraw:render
  })
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate=false
  renderer.setClearColor(0x000000,0)
  const background=sceneBackground(scene,renderer,{
    enabled:()=>!safeGraphics&&!graphics?.safe&&!graphics?.blocked,
    onStatus:onReflectionStatus,
    onReady:()=>{
      if(!ready||graphics?.safe||graphics?.blocked)return
      // Refresh light-dependent materials on the current posed frame.
      pipeline=stagePipeline()
      figure.update(state,pipeline.look)
      applySceneRig(pipeline.look)
      renderer.shadowMap.needsUpdate=true
      render()
    }
  })
  const materials=previewMaterials()
  const ribbons=previewFiberCulling()
  function restorePass(){
    ribbons.restore()
    materials.restore()
  }
  quality=qualityPipeline(renderer,restorePass,syntheticComparison?()=>comparison?.invalidate():undefined)
  const detail=previewGeometry(()=>render())
  quality.stats.geometry=detail.stats
  host.appendChild(renderer.domElement)
  const orbit=new PreviewOrbit(camera,renderer.domElement)
  orbit.minDistance=.11;orbit.maxDistance=15;orbit.maxPolarAngle=Math.PI
  orbit.zoomToCursor=true;orbit.zoomSpeed=.75
  const panSpeed=panOnDrag?1:.76
  orbit.panSpeed=panSpeed;orbit.rotateSpeed=.68
  if(panOnDrag){
    orbit.screenSpacePanning=true
    orbit.mouseButtons.LEFT=T.MOUSE.PAN
    // OrbitControls swaps pan and rotate for Shift/Ctrl/Cmd. Keep those
    // drags panning and preserve Alt orbit when using a hair brush.
    renderer.domElement.addEventListener('pointerdown',e=>{
      if(e.button!==0||e.pointerType==='touch')return
      orbit.mouseButtons.LEFT=e.altKey||e.shiftKey||e.ctrlKey||e.metaKey?T.MOUSE.ROTATE:T.MOUSE.PAN
    },true)
  }
  const light=makeLight(scene),floor=createFloor(renderer,scene,{key:light.key})
  const figure=await createFigure(body),wire=createWire(body,figure.mesh)
  figure.surface.material.addEventListener('bodytexture',()=>render())
  const seat=studioSeat(body)
  scene.add(figure.group,wire.lines,seat.group)
  let state,appearance,reference=null,sequence=0
  let pipeline,pipelineDraft
  function stagePipeline(){
    return resolvePipeline(sceneRigLook(appearance,background.status().state==='ready'),pipelineDraft)
  }
  function previewPipeline(draft){
    pipelineDraft=draft
    if(!appearance)return
    pipeline=stagePipeline()
    pipeline.preview?.({light,figure,wire},pipeline.look)
    if(pipeline.id==='realistic'){
      renderer.shadowMap.needsUpdate=true
      const diskScale=keyDiskScale(light.activeKey,pipeline.look.keyDiameter)
      figure.surface.keyDisk.update(diskScale,light.activeKey)
      reference?.figure.surface.keyDisk.update(diskScale,light.activeKey)
    }
    if(reference)syncComparisonPipeline(reference,appearance,pipeline)
    render()
  }
  // Include each temporal quality sample, after camera and skull transforms.
  scene.onBeforeRender=(renderer,scene,camera)=>{
    if(safeMaterial&&scene.overrideMaterial===safeMaterial)return
    quality.stats.tearSize=tearDetail(camera,quality.stats.height||renderer.domElement.height,orbit.getDistance())
    if(!quality.capture)detail.prepare(renderer,scene,camera)
    if(scene.overrideMaterial)return
    const contactDetail=(pipeline?.look.realisticShading?.contactDetail??0)*.01
    const matte=pipeline?.look.realisticShading?.matteFloor?1:0
    floor.surface.uniforms.matteFloor.value=matte
    if(reference)reference.floor.surface.uniforms.matteFloor.value=matte
    floor.surface.uniforms.contactDetail.value=contactDetail
    if(reference)reference.floor.surface.uniforms.contactDetail.value=contactDetail
    // Resolve at draw time. A fit worker, a playback frame or a new hair
    // bake can insert meshes between two calls to figure.update().
    materials.prepare({pipeline,figure,reference:reference?.figure,seat:seat.group,renderer,camera})
    if(quality.capture)quality.capture.prepare(scene,figure,reference?.figure)
    else{
      ribbons.prepare(renderer,camera,figure)
      ribbons.prepare(renderer,camera,reference?.figure)
    }
  }
  scene.onAfterRender=()=>{
    quality.capture?.restore()
    restorePass()
  }
  let baseDistance=5,cameraState,cropDepth=0,cropGate=0,lensFar=camera.far,lensNear=camera.near
  const viewport=host.classList.contains('canvas-host')?host.parentElement:null
  const screenX=new T.Vector3()
  const onRender=new Set(),onUpdate=new Set()
  function spacing(){
    const first=figure.geometry.boundingBox,other=reference?.figure.geometry.boundingBox
    if(!other)return 0
    const a=(first.max.x-first.min.x)*.5,b=(other.max.x-other.min.x)*.5
    return Math.max(.76,a+b+.17)*.5
  }
  // Use orbit distance for framing in both projections. OrbitControls zooms
  // by changing camera.zoom, so fold the new scale back into the distance.
  function syncProjection(){
    if(!camera.isOrthographicCamera)return
    const distance=orbit.getDistance()/camera.zoom
    if(camera.zoom!==1){
      camera.position.sub(orbit.target).divideScalar(camera.zoom).add(orbit.target)
      camera.zoom=1
    }
    orbit.minZoom=distance/orbit.maxDistance
    orbit.maxZoom=distance/orbit.minDistance
    const half=distance*Math.tan(camera.fov*Math.PI/360)
    camera.top=half;camera.bottom=-half
    camera.right=half*camera.aspect;camera.left=-camera.right
    camera.updateProjectionMatrix()
  }
  function setProjection(ortho=false){
    if(!!camera.isOrthographicCamera===ortho)return
    const next=ortho?new T.OrthographicCamera(-1,1,1,-1,-10,80):new T.PerspectiveCamera(camera.fov,camera.aspect,.012,80)
    next.fov=camera.fov;next.aspect=camera.aspect
    next.position.copy(camera.position)
    next.quaternion.copy(camera.quaternion)
    next.up.copy(camera.up)
    camera=orbit.object=next
    setOptics(cameraState)
  }
  function setLens(mm){
    setOptics({focal:mm})
  }
  function syncField(){
    const c=readOptics(cameraState,cropGate||camera.aspect||1,body.native?.camera)
    camera.fov=fitGate(c.vfov,camera.aspect,cropGate)
    orbit.minDistance=Math.min(.11,.025/Math.tan(c.vfov*Math.PI/360))
    orbit.maxDistance=Math.max(15,6/Math.tan(c.vfov*Math.PI/360))
    return c
  }
  function setOptics(state){
    cameraState=state
    const previous=camera.fov,c=syncField()
    const factor=Math.tan(previous*Math.PI/360)/Math.tan(camera.fov*Math.PI/360)
    lensNear=camera.near=camera.isOrthographicCamera?-10:c.near*.01
    // OrbitControls unprojects the far plane for cursor zoom. Keep it finite
    // in double precision while matching infinite depth at GPU float precision.
    lensFar=camera.isOrthographicCamera?1000:c.far?c.far*.01:camera.near*1e9
    camera.far=lensFar
    orbit.zoomSpeed=.75*c.speed;orbit.panSpeed=panSpeed*c.speed;orbit.rotateSpeed=.68*c.speed
    camera.updateProjectionMatrix()
    camera.position.sub(orbit.target).multiplyScalar(factor).add(orbit.target)
    baseDistance*=factor
    orbit.update();render()
  }
  // Opt-in close-up crop. The lens remains unchanged while the back
  // plane follows the subject through a dolly or orbit.
  function setCropDepth(depth,gate=0){
    cropDepth=Number.isFinite(depth)&&depth>0?depth:0
    const next=cropDepth&&Number.isFinite(gate)&&gate>0?gate:0
    if(cropGate!==next){
      cropGate=next
      layoutGate()
      syncField()
      camera.updateProjectionMatrix()
      if(ready)baseDistance=framing()?.d??baseDistance
    }
    syncCrop()
  }
  function syncCrop(){
    const far=cropDepth?Math.max(lensNear+.0001,orbit.getDistance()+cropDepth):lensFar
    if(camera.far!==far){
      camera.far=far
      camera.updateProjectionMatrix()
    }
  }
  const depthBox=new T.Box3(),depthCenter=new T.Vector3(),depthExtent=new T.Vector3(),depthAxis=new T.Vector3()
  function syncPrecisionNear(){
    const enabled=camera.isPerspectiveCamera&&!cropDepth&&!preview
    let closest=Infinity
    if(enabled){
      camera.getWorldDirection(depthAxis)
      for(const actor of [figure,reference?.figure]){
        if(!actor?.geometry.boundingBox)continue
        actor.mesh.updateWorldMatrix(true,false)
        // Include a conservative loose-hair/garment margin without traversing
        // dynamic garment meshes or disturbing their authored fit.
        depthBox.copy(actor.geometry.boundingBox).applyMatrix4(actor.mesh.matrixWorld).expandByScalar(.75)
        depthBox.getCenter(depthCenter).sub(camera.position)
        depthBox.getSize(depthExtent).multiplyScalar(.5)
        const extent=Math.abs(depthAxis.x)*depthExtent.x+Math.abs(depthAxis.y)*depthExtent.y+Math.abs(depthAxis.z)*depthExtent.z
        closest=Math.min(closest,depthCenter.dot(depthAxis)-extent)
      }
    }
    const near=precisionNear(lensNear,camera.far,closest,enabled)
    if(camera.near!==near){camera.near=near;camera.updateProjectionMatrix()}
  }
  let preview=null,orbitFrame=0,lastFloor=0
  // A lower resolution alone still compiles the shaders that may have
  // failed. Use one unlit material for this draw only, with no shadow maps,
  // offscreen buffers or temporal passes. Leave the actual scene intact.
  function simplePreview(lens,studioOnly){
    quality.cancel()
    renderer.shadowMap.enabled=false
    if(renderer.getPixelRatio()>1)renderer.setPixelRatio(1)
    safeMaterial??=new T.MeshMatcapMaterial({side:T.DoubleSide})
    const before=scene.overrideMaterial
    const hidden=[]
    // Recovery intentionally avoids photo/IBL shaders. Temporarily hide
    // imported backdrops as well as the original transparent overlays.
    const restoreBackground=suspendSceneBackground(scene)
    try{
      // Transparent overlays, hair cards and procedural ribbons need their
      // own shaders. Their raw triangles would cover the eyes or face.
      scene.traverseVisible(obj=>{
        const m=obj.material
        if(obj.isMesh&&(obj.userData.fiberLayer||!obj.geometry.attributes.normal||m.transparent||m.alphaTest>0)){
          hidden.push(obj)
          obj.visible=false
        }
      })
      scene.overrideMaterial=safeMaterial
      const stats=quality.stats
      stats.width=renderer.domElement.width;stats.height=renderer.domElement.height
      stats.samples=1;stats.processing=false
      if(preview&&!studioOnly)preview()
      else renderer.render(scene,lens)
    }finally{
      scene.overrideMaterial=before
      for(const obj of hidden)obj.visible=true
      restoreBackground()
    }
  }
  function render(options={}){
    if(!sceneTrace())return renderFrame(options)
    return sceneSpan('Viewport render',()=>renderSceneCounters(renderer,()=>renderFrame(options)))
  }
  function renderFrame({studioOnly=false}={}){
    if(!ready||graphics?.blocked)return
    if(orbitFrame){cancelAnimationFrame(orbitFrame);orbitFrame=0}
    syncProjection()
    camera.updateMatrixWorld()
    background.frame(camera)
    if(reference){
      screenX.set(1,0,0).applyQuaternion(camera.quaternion).multiplyScalar(spacing())
      for(const node of [reference.figure.group,reference.floor.floor,reference.wire.lines])node.position.set(screenX.x,node.position.y,screenX.z)
      for(const node of [figure.group,floor.floor,wire.lines])node.position.set(-screenX.x,node.position.y,-screenX.z)
      seat.group.position.x=figure.group.position.x
      renderer.shadowMap.needsUpdate=true
    }
    syncPrecisionNear()
    if(cropDepth)syncCrop()
    // Keep the live camera marked for all deferred temporal samples.
    // Stills, board views and library portraits use their full detail.
    const lens=camera
    const restore=studioOnly?suspendSkinInspection(figure,reference?.figure):null
    const restoreFibers=studioOnly?suspendFiberInspection(figure,reference?.figure):null
    lens.userData.studioViewport=!studioOnly
    try{
      if(graphics?.safe)simplePreview(lens,studioOnly)
      else if(preview&&!studioOnly){quality.cancel();preview()}
      else{
        sceneSpan('Quality pipeline first draw',()=>quality.draw(scene,lens,orbit,pipeline.look,studioOnly))
      }
    }finally{restoreFibers?.();restore?.();lens.userData.studioViewport=true}
    for(const fn of onRender)fn()
    if(!studioOnly)comparison?.invalidate()
  }
  function padding(){
    if(host.classList.contains('canvas-host'))return Math.min(.845,Math.max(.72,1-48/host.clientHeight))
    return Math.max(.48,Math.min(host.clientWidth<540?.744:.803,1-112/host.clientHeight))
  }
  function framing(){
    const box=figure.geometry.boundingBox
    if(!box)return
    const other=reference?.figure.geometry.boundingBox
    const maxHeight=Math.max(box.max.y,other?.max.y||0)
    const narrow=host.clientWidth<540
    const pad=padding()
    const width=other?spacing()*4.1:(box.max.x-box.min.x)*1.21
    const d=Math.max(maxHeight/pad,width/camera.aspect)/(2*Math.tan(camera.fov*Math.PI/360))
    return {d,other,box,maxHeight,narrow}
  }
  function frame(){
    setCropDepth(0)
    const bounds=framing()
    if(!bounds)return
    const {d,other,box,maxHeight,narrow}=bounds
    camera.up.set(0,1,0)
    baseDistance=d
    orbit.target.set(other?0:(box.max.x+box.min.x)*.32,maxHeight*(narrow?.477:.482),0)
    camera.position.set(orbit.target.x,orbit.target.y+d*.048,d)
    orbit.update();render()
  }
  // Resize the canvas, controls and overlays together. The reference board
  // has its own cameras and needs the entire viewport for its grid.
  function layoutGate(){
    if(!viewport)return
    const active=!!cropGate&&!preview
    viewport.classList.toggle('camera-gate',active)
    if(active)host.style.setProperty('--gate',cropGate)
    else host.style.removeProperty('--gate')
    measure()
  }
  let lastWidth,lastHeight
  function measure(){
    const w=host.clientWidth,h=host.clientHeight
    const aspect=viewport&&cropGate||w/h
    if(!w||!h||w===lastWidth&&h===lastHeight&&aspect===camera.aspect)return false
    lastWidth=w;lastHeight=h
    renderer.setSize(w,h,!viewport);camera.aspect=aspect
    return true
  }
  // The observer also reports the initial size after the requested crop.
  // A duplicate notification must not reset a skin close-up to full body.
  function resize(){
    if(!measure())return
    if(cropGate)syncField()
    else if(Number.isFinite(cameraState?.fov))camera.fov=readOptics(cameraState,camera.aspect,body.native?.camera).vfov
    camera.updateProjectionMatrix()
    if(ready){
      const next=framing().d
      // Retain the user's pivot, orientation and zoom when docking a panel.
      if(!cropGate&&Math.abs(orbit.getDistance()/baseDistance-1)<.01){
        camera.position.sub(orbit.target).multiplyScalar(next/baseDistance).add(orbit.target)
      }
      baseDistance=next
      orbit.update();render()
    }
  }
  function clearComparison(){
    sequence++
    if(!reference)return
    reference.figure.dispose();reference.floor.destroy();reference.wire.dispose();reference=null
    for(const node of [figure.group,floor.floor,wire.lines])node.position.set(0,node.position.y,0)
    renderer.shadowMap.needsUpdate=true
  }
  async function compare(model,look,caption){
    clearComparison()
    if(!model){frame();return}
    const ticket=sequence
    const other=await createFigure(body)
    if(ticket!==sequence){other.dispose();return}
    other.surface.material.addEventListener('bodytexture',()=>render())
    other.surface.keyDisk.update(keyDiskScale(light.activeKey,appearance?.keyDiameter),light.activeKey)
    const shadow=createFloor(renderer,scene)
    const topology=createWire(body,other.mesh)
    const next={figure:other,model,look,floor:shadow,wire:topology,caption,stature:fittedHeight(body,model)}
    syncComparisonPipeline(next,appearance??look,pipeline??resolvePipeline(look,pipelineDraft))
    if(!graphics?.safe&&!graphics?.blocked)shadow.refresh(other.geometry)
    shadow.surface.uniforms.deep.value=floor.surface.uniforms.deep.value
    shadow.surface.uniforms.photoGround.value=floor.surface.uniforms.photoGround.value
    shadow.surface.uniforms.photoShadowStrength.value=floor.surface.uniforms.photoShadowStrength.value
    scene.add(other.group,topology.lines)
    reference=next
    frame()
  }
  function paintBackdrop(look,mood=moods[look.light]??moods.nocturne){
    const backdrop=solidBackdrop(look)
    const deep=backdrop?new T.Color(backdrop).getHSL({}).l<.28:mood.deep>.5
    host.parentElement.dataset.tone=deep?'dark':'light'
    // Keep exported transparent pixels intact.
    host.style.background=backdrop||mood.bg
  }
  function previewBackdrop(backdrop){
    // A solid color drag only changes CSS. The picker ends without
    // another draw, so keep the resolved look used by snapshots in sync.
    appearance={...appearance,backdrop}
    pipeline=stagePipeline()
    paintBackdrop(pipeline.look)
  }
  function previewSurface(frame){
    state={...state,positions:frame.positions,normals:frame.normals,values:frame.values??state.values}
    figure.previewSurface(frame)
    wire.update(appearance.shade==='wire',pipeline.look.wireShading)
    render()
  }
  function applySceneRig(look){
    traceNote(sceneTrace(),'Rig state',{preset:look.light,muted:look.light==='none',studioPreview:background.pending})
    const mood=sceneSpan('Light rig setMood',()=>light.setMood(look.light,look))
    const diskScale=keyDiskScale(light.activeKey,look.keyDiameter)
    figure.surface.keyDisk.update(diskScale,light.activeKey)
    if(reference)reference.figure.surface.keyDisk.update(diskScale,light.activeKey)
    paintBackdrop(look,mood)
    floor.surface.uniforms.deep.value=mood.deep
    if(reference)reference.floor.surface.uniforms.deep.value=mood.deep
  }
  function update(m,look=studioLook,fit=false,contactOnly=false){
    if(!sceneTrace())return updateStage(m,look,fit,contactOnly)
    return sceneSpan('Stage update',()=>updateStage(m,look,fit,contactOnly))
  }
  function updateStage(m,look,fit,contactOnly){
    // Update wearable geometry in the same frame as body edits and motion playback.
    sceneSpan('Wearable update layers',()=>{for(const updateLayer of onUpdate)look=updateLayer(m,look)??look})
    state=m;appearance=look
    if(!contactOnly||!ready||fit||reference)
      sceneSpan('Apply background/environment',()=>background.apply(look.sceneBackground,look.environmentResolution))
    pipeline=sceneSpan('Resolve shading pipeline',stagePipeline)
    look=pipeline.look
    seat.update(m)
    if(contactOnly&&ready&&!fit&&!reference){
      // The pose, camera, styling and ground contact stay fixed while
      // sliding a thigh band. Keep the moving shadow on the wearer live.
      figure.update(m,look,true)
      wire.update(look.shade==='wire',look.wireShading)
      renderer.shadowMap.needsUpdate=true
      render()
      return
    }
    const photoGround=look.sceneBackground?.projection==='grounded'
    for(const receiver of [floor,reference?.floor].filter(Boolean)){
      receiver.surface.uniforms.photoGround.value=photoGround
      receiver.surface.uniforms.photoShadowStrength.value=(look.sceneBackground?.groundShadowStrength??panoramaDefaults.groundShadowStrength)/100
    }
    if(!graphics?.safe&&!graphics?.blocked)sceneSpan('Apply rendering quality',()=>quality.apply(look))
    sceneSpan('Character geometry/material update',()=>figure.update(m,look))
    sceneSpan('Wire overlay update',()=>wire.update(look.shade==='wire',look.wireShading))
    applySceneRig(look)
    if(reference){
      reference.figure.surface.quality(appearance.quality)
      syncComparisonPipeline(reference,appearance,pipeline)
    }
    floor.floor.visible=look.floor!==false
    if(reference)reference.floor.floor.visible=floor.floor.visible
    // A local edit above the ground leaves the contact patch alone.
    // Keep the main shadow live and refresh ground contact on release.
    if(!look.fixedGround&&!graphics?.safe&&!graphics?.blocked)lastFloor=sceneSpan('Ground contact shadow refresh',()=>updateFloorShadow(floor,figure.geometry,m,lastFloor,performance.now(),figure.group))
    renderer.shadowMap.needsUpdate=true
    ready=true
    if(fit)frame()
    else render()
  }
  if(figure.studio)figure.studio.render=(shadows=true)=>{
    if(shadows)renderer.shadowMap.needsUpdate=true
    render()
  }
  const observer=new ResizeObserver(resize);observer.observe(host);resize()
  let dragging=false
  function requestOrbit(){
    if(!orbitFrame)orbitFrame=requestAnimationFrame(()=>{orbitFrame=0;render()})
  }
  orbit.addEventListener('change',()=>{
    if(orbit.state>=0)dragging=true
    // Camera tools call update() and then render() synchronously. Let that
    // draw (or a playing animation) consume the change. Raw pointer and
    // wheel events share one pending draw even on an otherwise idle stage.
    requestOrbit()
  })
  orbit.addEventListener('end',()=>{
    // A drag can pause for longer than the idle timer. Finish refinement
    // on release, even if the last pointer move was drawn long ago.
    if(dragging)requestOrbit()
    dragging=false
  })
  function setPreview(draw){
    preview=draw
    if(cropGate)layoutGate()
  }
  if(syntheticComparison){
    const {mountSyntheticComparison}=await import('./synthetic-comparison.js')
    comparison=mountSyntheticComparison(host,renderer.domElement)
  }
  return {renderer,quality,background,get safeGraphics(){return !!graphics?.safe},setPreview,get camera(){return camera},setProjection,setLens,setOptics,padding,orbit,scene,frame,render,update,previewSurface,onRender,onUpdate,light,floor,figure,compare,clearComparison,
    get lensNear(){return lensNear},setCropDepth,get cropDepth(){return cropDepth},get cropGate(){return cropGate},
    get floors(){return reference?[floor.floor,reference.floor.floor]:[floor.floor]},
    get pipeline(){return pipeline},previewPipeline,previewBackdrop,
    get baseDistance(){return baseDistance},get model(){return state},get look(){return appearance},get reference(){return reference},
    dispose(){
      comparison?.dispose();graphics?.dispose();safeMaterial?.dispose()
      viewport?.classList.remove('camera-gate');host.style.removeProperty('--gate')
      background.dispose();materials.dispose();seat.dispose();cancelAnimationFrame(orbitFrame);detail.dispose();quality.dispose();clearComparison();wire.dispose();observer.disconnect();orbit.dispose();figure.dispose();floor.destroy();light.dispose();renderer.dispose();renderer.domElement.remove()}}
}

export function keepFrame(m){
  // Pose engines deliberately reuse buffers on the next edit.
  const frozen={...m}
  for(const k of Object.keys(m))if(ArrayBuffer.isView(m[k]))frozen[k]=m[k].slice()
  if(m.skin)frozen.skin=Object.fromEntries(Object.entries(m.skin).map(([key,v])=>[key,v.slice()]))
  return frozen
}
