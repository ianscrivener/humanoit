import {performanceSettings} from '../head/performance.js'
import {previewBody} from './preview-body.js'
import {eyePreview} from '../portrait/eye-preview.js'
import * as T from 'three'
import {createScatter} from './scatter.js'
import {readEpic} from '../epic/archive.js'
import {loadHead} from '../head/index.js'
import {createSurface,studioLook} from '../studio/fabric.js'
import {createPortrait} from '../portrait/index.js'
import {fiberShadows} from '../portrait/fiber-shadow.js'
import {makeLight} from '../studio/rig-light.js'

export function portraitLighting(lights,look){
  // Face Studio uses lighter shadows than the full-body stage in every mood.
  lights.setMood(look.light,{keyShadow:14})
  lights.key.position.set(2.35,3.35,3.85)
  lights.fill.position.set(-3.4,1.95,2.85)
  if(look.light==='daylight'){
    lights.hemi.intensity=1.13
    lights.fill.intensity=.29
    lights.key.intensity=2.04
  }
  const contrast=T.MathUtils.clamp((look.portraitContrast||0)/100,0,1)
  const angle=T.MathUtils.clamp(look.portraitAngle||0,-90,90)
  lights.key.position.applyAxisAngle(T.Object3D.DEFAULT_UP,T.MathUtils.degToRad(angle))
  lights.key.intensity*=1+.51*contrast
  lights.hemi.intensity*=1-.63*contrast
  lights.fill.intensity*=1-.78*contrast
  lights.edge.intensity*=1-.65*contrast
  lights.back.intensity*=1-.57*contrast
}

export async function createViewport(host){
  const data=await readEpic()
  data.engine='epic'
  const {anchor,triangles}=data
  const [head,surface,asian]=await Promise.all([loadHead(data),createSurface(data),previewBody(data)])
  // This welded preview has no texture tiles. Leave room for the
  // scatter pass on WebGL devices with 16 fragment texture units.
  surface.material.defines.FACE_LAB=1
  const portrait=createPortrait(data,surface.uniforms.eyeClosure.value,surface.uniforms.lashShadow)
  const ids=[]
  for(let j=0;j<triangles.length;j+=3){
    const [a,b,c]=triangles.subarray(j,j+3)
    if(Math.min(anchor[a*3+1],anchor[b*3+1],anchor[c*3+1])>1.34)ids.push(a,b,c)
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.BufferAttribute(anchor.slice(),3))
  geometry.setIndex(ids)
  for(const [name,attr] of Object.entries(surface.attributes))geometry.setAttribute(name,attr)
  const mesh=new T.Mesh(geometry,surface.material)
  const scene=new T.Scene()
  const lights=makeLight(scene)
  lights.key.target.position.set(0,1.6,0)
  Object.assign(lights.key.shadow.camera,{top:.22,bottom:-.22,left:-.22,right:.22})
  lights.key.shadow.camera.updateProjectionMatrix()
  lights.key.shadow.normalBias=.00055
  lights.key.shadow.bias=-.000025
  const camera=new T.OrthographicCamera(-.1,.1,.1,-.1,.01,3)
  const gl=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true})
  gl.setPixelRatio(Math.min(devicePixelRatio,2))
  gl.shadowMap.enabled=true
  gl.shadowMap.type=T.PCFSoftShadowMap
  mesh.castShadow=mesh.receiveShadow=true
  scene.add(mesh,portrait.group)
  host.prepend(gl.domElement)
  const ray=new T.Raycaster(),pos=geometry.attributes.position
  const view={yaw:0,pitch:0,roll:0,height:283,x:0,y:0}
  const scatter=createScatter(gl,mesh,portrait.group)
  fiberShadows(mesh,portrait)
  let scatterAmount=0
  let fitted,previewPose,current
  function animateEyes(sample){
    if(!fitted||fitted.head?.inspectTeeth)return false
    if(sample){
      previewPose??=eyePreview({head,anchor},geometry,portrait,fitted,current)
      surface.motion.frame(previewPose.update(sample))
    }else{
      if(!previewPose)return false
      previewPose.restore();previewPose=null
      surface.motion.frame(fitted.head?.raw)
    }
    return true
  }
  function fit(state,preview='',clay=false){
    const face=performanceSettings(state)
    const settings=preview?{...face,expression:preview,rawExpression:{}}:face
    current=settings
    previewPose=null
    const positions=state.previewBody==='asian'?asian:anchor
    fitted=head.apply({positions},settings,preview==='teeth')
    pos.array.set(fitted.positions)
    pos.needsUpdate=true
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const look={...studioLook,...state.look,shade:clay?'clay':'studio'}
    scatterAmount=clay?0:look.portraitScatter
    portrait.update(fitted,{...look,skin:new T.Color(look.skin),hairColor:new T.Color(look.hairColor),mode:look.shade})
    surface.update(look,portrait.tint,false,fitted.head??null,head.rawControls)
    portraitLighting(lights,look)
  }
  function render(){
    const w=host.clientWidth,h=host.clientHeight
    if(w*h===0)return
    if(gl.domElement.width!==Math.floor(w*gl.getPixelRatio())||gl.domElement.height!==Math.floor(h*gl.getPixelRatio()))gl.setSize(w,h,false)
    const d=view.height*.0005
    Object.assign(camera,{top:d,bottom:-d,left:-d*w/h,right:d*w/h})
    camera.updateProjectionMatrix()
    camera.rotation.set(view.pitch,view.yaw,view.roll,'YXZ')
    camera.position.set(-view.x*.001,-view.y*.001,1).applyQuaternion(camera.quaternion).add(new T.Vector3(0,1.602,.055))
    camera.updateMatrixWorld()
    scatter?.(scene,camera,view.height,scatterAmount)
    gl.render(scene,camera)
  }
  function project(id,positions=pos.array){
    const p=new T.Vector3().fromArray(positions,id*3).project(camera)
    return [(p.x+1)*host.clientWidth/2,(1-p.y)*host.clientHeight/2]
  }
  function pick(x,y){
    ray.setFromCamera(new T.Vector2(2*x/host.clientWidth-1,1-2*y/host.clientHeight),camera)
    const hit=ray.intersectObject(mesh,false)[0]
    if(!hit)return
    const {a,b,c}=hit.face
    const dist=id=>new T.Vector3().fromBufferAttribute(pos,id).distanceToSquared(hit.point)
    return [a,b,c].filter(head.canDetail).sort((a,b)=>dist(a)-dist(b))[0]
  }
  function drag(dx,dy,depth=false){
    return new T.Vector3(depth?0:dx,depth?0:-dy,depth?-dy:0).applyQuaternion(camera.quaternion).multiplyScalar(view.height/host.clientHeight).toArray()
  }
  return {camera,head,data,view,fit,render,animateEyes,project,get positions(){return pos.array},pick,drag,canvas:gl.domElement,measure:()=>head.measure(fitted)}
}
