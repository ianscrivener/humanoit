import {bodyFrameScore} from '../character/body-controls.js'
import {createPortrait} from '../portrait/index.js'
import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {smooth,extent} from '../math/mesh.js'

export function preview(host,body) {
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(26,1,.02,50)
  const renderer=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFSoftShadowMap
  host.appendChild(renderer.domElement)
  const orbit=new OrbitControls(camera,renderer.domElement)
  orbit.minDistance=.14;orbit.maxDistance=9;orbit.maxPolarAngle=Math.PI*.97
  orbit.zoomToCursor=true
  const geom=new T.BufferGeometry()
  geom.setIndex(new T.BufferAttribute(body.triangles,1))
  const tint=new Float32Array(body.anchor.length),color=new T.Color()
  for(let i=0;i<tint.length;i+=3){
    const x=Math.abs(body.anchor[i]),y=body.anchor[i+1],z=body.anchor[i+2]
    const neck=1.408+.052*smooth(.055,.1,x)-.42*Math.max(0,z-.06)
    const sleeve=(x-.176)*.61+(1.4-y)*.79
    const suit=y>.63 && y<neck && (y<1.17&&x<.231||x<.335&&sleeve<.128||x<.184)
    color.set(suit?y<1.054?'#373446':'#696180':'#c98e71')
    if(suit&&Math.abs(y-1.055)<.014)color.set('#a59bbd')
    color.toArray(tint,i)
  }
  geom.setAttribute('color',new T.BufferAttribute(tint,3))
  const mat=new T.MeshStandardMaterial({vertexColors:true,roughness:.59})
  const mesh=new T.Mesh(geom,mat);mesh.castShadow=true;mesh.receiveShadow=true;scene.add(mesh)
  const ambient=new T.HemisphereLight(0xfffaff,0xffede8,1.5);scene.add(ambient)
  function light(x,y,z,power,col) {
    const l=new T.DirectionalLight(col,power)
    l.position.set(x,y,z);l.target.position.y=.94;scene.add(l,l.target);return l
  }
  const key=light(-2.6,4,3,2.15,0xfff2e5)
  key.castShadow=true;key.shadow.mapSize.set(2048,2048)
  Object.assign(key.shadow.camera,{left:-1.55,right:1.55,bottom:-1.55,top:1.55,near:.1,far:10})
  key.shadow.normalBias=.003;key.shadow.bias=-.00011
  light(1,2,-2,2.8,0xf4f5ff);light(3,1,1,.45,0xe1eaff)
  const plane=new T.Mesh(new T.PlaneGeometry(30,30),new T.ShadowMaterial({opacity:.13}))
  plane.rotation.x=-Math.PI/2;plane.position.y=-.001;plane.receiveShadow=true;scene.add(plane)
  const sun=document.createElement('canvas');sun.width=sun.height=256
  const ctx=sun.getContext('2d'),g=ctx.createRadialGradient(128,128,0,128,128,128)
  g.addColorStop(0,'#221f35a8');g.addColorStop(.44,'#29213858');g.addColorStop(1,'#30293800')
  ctx.fillStyle=g;ctx.fillRect(0,0,256,256)
  const blob=new T.Mesh(new T.PlaneGeometry(1.36,.74),new T.MeshBasicMaterial({map:new T.CanvasTexture(sun),transparent:true,opacity:.35,depthWrite:false}))
  blob.rotation.x=-Math.PI/2;blob.position.y=.0002;scene.add(blob)
  const portrait=createPortrait(body);scene.add(portrait.group)
  const suitColors=tint.slice()
  let h=1.74
  function render(){renderer.render(scene,camera)}
  function frame(){
    const d=h/(.79*2*Math.tan(camera.fov*Math.PI/360))*Math.max(1,.62/camera.aspect)
    orbit.target.set(0,h*.47,0);camera.position.set(-d*.185,h*.64,d*.983)
    orbit.update();render()
  }
  function resize(){
    const w=host.clientWidth,h=host.clientHeight
    if(!w||!h)return
    renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();frame()
  }
  function update(m,fit=false) {
    h=extent(m.positions)[1]
    portrait.update(m,{mode:'studio',frame:bodyFrameScore(body,m),hair:'bun',skin:new T.Color('#c98e71'),hairColor:new T.Color('#362420')})
    for(let i=0;i<tint.length;i++)tint[i]=suitColors[i]*portrait.tint[i]
    geom.attributes.color.needsUpdate=true
    for(const [name,array] of [['position',m.positions],['normal',m.normals]]){
      if(!geom.attributes[name])geom.setAttribute(name,new T.BufferAttribute(array,3))
      else {geom.attributes[name].array=array;geom.attributes[name].needsUpdate=true}
    }
    geom.computeBoundingSphere();if(fit)frame();else render()
  }
  const observer=new ResizeObserver(resize);observer.observe(host)
  orbit.addEventListener('change',render)
  return {renderer,camera,orbit,scene,mesh,frame,render,update}
}
