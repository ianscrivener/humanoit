import * as T from 'three'
import {attach} from '../dynamics/arch-load.js'

// A common camera and scale for the two surfaces. The dots mark the
// actual points used for virtual work, not inferred ground contacts.
export function archView(canvas,guide,foot){
  const {restMesh,triangles,model,sign}=foot
  const camera=new T.OrthographicCamera(-1,1,1,-1,.01,5)
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true})
  renderer.autoClear=false
  const scene=new T.Scene(),geo=new T.BufferGeometry()
  const pos=new T.BufferAttribute(restMesh.slice(),3)
  geo.setIndex(triangles)
  geo.setAttribute('position',pos)
  const material=new T.MeshStandardMaterial({color:0xc1d0ce,roughness:.59,side:T.DoubleSide})
  const mesh=new T.Mesh(geo,material)
  mesh.frustumCulled=false
  const light=new T.DirectionalLight(0xfff1d9,2.1)
  light.position.set(-sign,1.1,.5)
  scene.add(mesh,light,new T.HemisphereLight(0xf5ffff,0x7897b4,1.8))
  const g=guide.getContext('2d')
  const centre=new T.Vector3(0,-.15*model.height,.52*model.span)
  function draw(yaw,tilt,trial,loads){
    const width=canvas.clientWidth,height=canvas.clientHeight
    if(!width||!height)return
    const dpr=Math.min(devicePixelRatio,2)
    const w=width/2,h=height
    if(guide.width!==Math.round(width*dpr)||guide.height!==Math.round(height*dpr)){
      guide.width=Math.round(width*dpr)
      guide.height=Math.round(height*dpr)
      renderer.setPixelRatio(dpr)
      renderer.setSize(width,height,false)
    }
    renderer.clear()
    g.setTransform(dpr,0,0,dpr,0,0)
    g.clearRect(0,0,width,height)
    const aspect=w/h,r=Math.max(1.26/aspect,1.04)*model.span
    Object.assign(camera,{left:-r*aspect,right:r*aspect,top:r,bottom:-r})
    const radius=Math.cos(tilt)
    camera.position.set(-sign*Math.cos(yaw)*radius,Math.sin(tilt),Math.sin(yaw)*radius).add(centre)
    camera.lookAt(centre)
    camera.updateProjectionMatrix()
    for(let side=0;side<2;side++){
      const xyz=side?foot.deform(trial.links):restMesh
      pos.array.set(xyz)
      pos.needsUpdate=true
      geo.computeVertexNormals()
      renderer.setViewport(side*w,0,w,h)
      renderer.render(scene,camera)
      for(const [i,pad] of model.pads.entries()){
        const p=side?attach(trial.links['metatarsal'+(i+1)],pad):pad.clone()
        p.x*=sign
        p.project(camera)
        const x=(side+.5+.5*p.x)*w,y=(.5-.5*p.y)*h
        if(side){
          const rest=pad.clone()
          rest.x*=sign
          rest.project(camera)
          const u=(1.5+.5*rest.x)*w,v=(.5-.5*rest.y)*h
          g.strokeStyle='#ffce8a';g.lineWidth=1.5
          g.beginPath();g.moveTo(u,v);g.lineTo(x,y);g.stroke()
          g.fillStyle='#ffce8a'
          g.beginPath();g.arc(u,v,2,0,2*Math.PI);g.fill()
        }
        const hot=side&&loads[i]>0
        g.strokeStyle='#0d2b31'
        g.lineWidth=1.2
        g.fillStyle=!side?'#ffce8a':hot?'#72f7d1':'#ffffff'
        const size=(hot?3+loads[i]/20:3)*Math.min(1,w/245)
        g.beginPath();g.arc(x,y,size,0,2*Math.PI);g.fill();g.stroke()
        if(tilt< -1.42&&w>235){
          g.fillStyle='#ffffff'
          g.textAlign='center';g.font='bold 12px system-ui'
          g.fillText(i+1,x+(i%2?19:-19),y+4)
        }
      }
    }
  }
  return {draw,dispose(){
    geo.dispose();material.dispose();renderer.dispose()
  }}
}
