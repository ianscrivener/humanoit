import * as T from 'three'
import {clamp} from '../math/mesh.js'
import {footwear} from './floor.js'

const positions={front:[0,0],threeQuarter:[.65,.072],left:[Math.PI*.5,0],back:[Math.PI,0],right:[-Math.PI*.5,0],top:[0,Math.PI/2],bottom:[0,-Math.PI/2]}
export const views={front:'Front',threeQuarter:'Three-quarter',left:'Left',right:'Right',back:'Back',top:'Top',bottom:'Bottom'}
export const crops={full:'Full body',far:'Far',head:'Head',eyes:'Eyes',mouth:'Mouth',torso:'Torso',hips:'Hips',handPair:'Both hands',hands:'Hand',legs:'Legs',feet:'Feet'}
export function readViewpoint(view){
  const point=a=>Array.isArray(a)&&a.length===3&&[0,1,2].every(i=>Number.isFinite(a[i])&&Math.abs(a[i])<10000)
  if(!point(view?.position)||!point(view?.target))return null
  const {position,target,crop,side,up,depth,gate}=view
  const axis=new T.Vector3().fromArray(position).sub(new T.Vector3().fromArray(target))
  if(axis.length()<1e-5)return null
  const saved={position:[...position],target:[...target],crop:Object.hasOwn(crops,crop)?crop:'full',
    side:['left','both','right'].includes(side)?side:'both'}
  if(point(up)){
    const vertical=new T.Vector3().fromArray(up)
    // A zero or parallel up vector cannot determine the camera's roll.
    if(vertical.length()>1e-5&&Math.abs(vertical.normalize().dot(axis.normalize()))<.99999999
      &&!vertical.equals(T.Object3D.DEFAULT_UP))saved.up=vertical.toArray()
  }
  // Preserve a distance behind the pivot in metres, independent of zoom.
  if(Number.isFinite(depth)&&depth>0&&depth<=1000){
    saved.depth=depth
    if(Number.isFinite(gate)&&gate>=.001&&gate<=1000)saved.gate=gate
  }
  return saved
}
export function cameraTools(stage,host){
  const {orbit,render}=stage
  const v=new T.Vector3(),dir=new T.Vector3()
  const goal=new T.Vector3(),from=new T.Vector3()
  let token=0,raf=0,spin=false
  function move(target,distance,azimuth,elevation,animated=true){
    stop()
    const d0=orbit.getDistance()
    const s0=orbit.getAzimuthalAngle(),p0=orbit.getPolarAngle()
    const da=Math.atan2(Math.sin(azimuth-s0),Math.cos(azimuth-s0))
    const dp=Math.PI/2-elevation-p0
    goal.copy(target);from.copy(orbit.target)
    const begin=performance.now(),id=++token
    function tick(t){
      if(token!==id)return
      const u=animated&&!matchMedia('(prefers-reduced-motion: reduce)').matches?clamp((t-begin)/345,0,1):1
      const r=u*u*(3-2*u)
      orbit.target.lerpVectors(from,goal,r)
      dir.setFromSphericalCoords(d0*Math.pow(distance/d0,r),p0+dp*r,s0+da*r)
      stage.camera.position.copy(orbit.target).add(dir)
      orbit.update();render()
      if(u<1)raf=requestAnimationFrame(tick)
    }
    tick(begin)
  }
  function stop(){
    token++;cancelAnimationFrame(raf);spin=false
  }
  function save(crop,side){
    const {position,up}=stage.camera
    const view={position:position.toArray(),target:orbit.target.toArray(),crop,side}
    if(!up.equals(T.Object3D.DEFAULT_UP))view.up=up.toArray()
    if(stage.cropDepth>0){
      view.depth=stage.cropDepth
      if(stage.cropGate>0)view.gate=stage.cropGate
    }
    return view
  }
  function restore(input){
    const view=readViewpoint(input)
    if(!view)return
    stop()
    orbit.target.fromArray(view.target)
    stage.camera.position.fromArray(view.position)
    if(view.up)stage.camera.up.fromArray(view.up)
    else stage.camera.up.copy(T.Object3D.DEFAULT_UP)
    stage.setCropDepth(view.depth??0,view.gate)
    orbit.update()
    render()
  }
  // Orbit, pan and zoom keep a close-up intact. Choosing another camera
  // composition levels the horizon and restores the lens's full range.
  function level(){
    stage.camera.up.copy(T.Object3D.DEFAULT_UP)
    if(stage.cropDepth)stage.setCropDepth(0)
  }
  function focus(crop='full',angle=null,animated=true,side='both'){
    const m=stage.model,body=stage.figure.body
    if(!m)return
    level()
    const box=stage.figure.geometry.boundingBox,h=box.max.y
    const width=box.max.x-box.min.x
    const pad=stage.padding()
    let size=Math.max(h/pad,width*1.21/stage.camera.aspect)
    v.set((box.max.x+box.min.x)*.32,h*(host.clientWidth<540?.477:.482),0)
    const joint=name=>body.jointNames.indexOf(name)
    function target(name,alt,y=0){
      const i=joint(body.engine==='epic'?name:alt)
      if(i>=0)v.fromArray(m.joints,3*i)
      v.y+=y
    }
    if(crop==='feet'&&angle==='kneel'&&body.engine==='epic'){
      // The knee stays put while the hip travels to the heel. A sole
      // crop hides both the fold and the Achilles insertion.
      const suffix=side==='right'?'_r':'_l'
      target('calf'+suffix)
      const reach=v.distanceTo(dir.fromArray(m.joints,3*joint('foot'+suffix)))
      v.z-=reach*.66;v.y=reach*.64
      v.add(stage.figure.group.position)
      size=Math.max(1.75,2.24/stage.camera.aspect)*reach
      return move(v,size/(2*Math.tan(stage.camera.fov*Math.PI/360)),side==='right'?-1.48:1.48,.12,animated)
    }else if(crop==='far'){
      const span=box.getSize(dir),radius=span.length()*.5
      size=Math.max(h+.5*radius,(width+.5*radius)/stage.camera.aspect)/pad
    }else if(crop==='mouth'&&body.engine==='epic'){
      v.setScalar(0)
      for(const id of [2909,2879])v.add(dir.fromArray(m.positions,id*3))
      v.multiplyScalar(.5);v.x=0;v.z+=.003
      size=Math.max(.077,.116/stage.camera.aspect)
    }else if(crop==='eyes'&&body.engine==='epic'){
      const ids=side==='left'?[4009,3896]:side==='right'?[938,825]:[4009,3896,938,825]
      v.setScalar(0)
      for(const id of ids)v.add(dir.fromArray(m.positions,id*3))
      v.multiplyScalar(1/ids.length);v.z+=.005
      size=side==='both'?Math.max(.066,.118/stage.camera.aspect):Math.max(.035,.045/stage.camera.aspect)
    }else if(crop==='head'||crop==='eyes'||crop==='mouth'){
      target('head','c_head',.052);v.z+=.024
      size=Math.max(.38,.3/stage.camera.aspect)
      if(stage.figure.studio?.root.visible){
        size=Math.max(.51,.37/stage.camera.aspect)
        v.y-=.053
        if(stage.look?.groom?.cut==='cascade'){
          size=Math.max(.65,.43/stage.camera.aspect)
          v.y-=.07
        }
      }
    }else if(crop==='torso'){
      target('spine_04','c_spine2');size=Math.max(.82,.69/stage.camera.aspect)
    }else if(crop==='hips'){
      target('pelvis','c_root',-.018)
      size=Math.max(.61,.48/stage.camera.aspect)
    }else if(crop==='legs'){
      target('thigh_l','l_upleg')
      v.x=0;v.y*=.438
      size=Math.max(v.y*2.47,.68/stage.camera.aspect)
    }else if(crop==='feet'||crop==='hands'||crop==='handPair'){
      const feet=crop==='feet',right=side==='right',includeBoth=side==='both'&&feet||crop==='handPair'
      const names=feet?/^(foot|ball|bigtoe|indextoe|middletoe|ringtoe|littletoe)(_|$)/:/^(hand|thumb|index|middle|ring|pinky)(_|$)/
      const area=new T.Box3(),p=new T.Vector3()
      for(const [i,k] of body.jointNames.entries()){
        if(names.test(k)&&(includeBoth||k.endsWith(right?'_r':'_l')))area.expandByPoint(p.fromArray(m.joints,3*i))
      }
      if(!area.isEmpty()){
        area.getCenter(v)
        const span=area.getSize(p)
        const reach=Math.max(Math.hypot(span.x,span.z)+.1,span.y+.1)
        size=Math.max(feet?.32:.28,reach*(feet?1.08:1.1))/Math.min(1,stage.camera.aspect)
        if(crop==='handPair')size=Math.max(span.y+.18,(span.x+.16)*1.1/stage.camera.aspect)
        if(feet){
          const shoes=footwear(stage.figure.group,m.preview)
          if(!shoes.length)v.y+=.015
          else{
            // The foot joints exclude both the sole and the boot shaft.
            // Use the nearest ankle so single-foot crops still work in a pose.
            const ankle=s=>new T.Vector3().fromArray(m.joints,joint('foot_'+s)*3)
            const here=ankle(right?'r':'l'),other=ankle(right?'l':'r')
            for(const shoe of shoes){
              const a=shoe.attributes.position
              for(let i=0;i<a.count;i++){
                p.fromBufferAttribute(a,i)
                if(includeBoth||p.distanceToSquared(here)<=p.distanceToSquared(other))area.expandByPoint(p)
              }
            }
            area.getCenter(v)
            size=Math.max(size,area.getSize(p).length()*1.08/Math.min(1,stage.camera.aspect))
          }
        }
      }else if(feet){target('foot_l',right?'r_foot':'l_foot',.022);v.z+=.065;size=Math.max(.36,.57/stage.camera.aspect)}
      else {target('hand_l',right?'r_wrist':'l_wrist',-.058);size=Math.max(.38,.34/stage.camera.aspect)}
    }
    if(crop!=='full'){
      v.add(stage.figure.group.position)
      size*=Math.max(1,.8/pad)
    }
    const distance=size/(2*Math.tan(stage.camera.fov*Math.PI/360))
    if(angle==='surface'&&body.engine==='epic'&&crop==='hands'){
      // Use the current metacarpal plane. A static front camera collapses
      // most of the fingers onto each other in the relaxed and studio poses.
      const sign=side==='right'?-1:1
      const at=name=>new T.Vector3().fromArray(m.joints,joint(name+(sign>0?'_l':'_r'))*3)
      const normal=at('index_01').sub(at('pinky_01')).cross(at('middle_01').sub(at('hand'))).normalize().multiplyScalar(sign)
      if(normal.lengthSq()>.9){
        return move(v,distance,Math.atan2(normal.x,normal.z),Math.asin(clamp(normal.y,-.998,.998)),animated)
      }
    }
    if(crop==='feet'&&body.engine==='epic'&&['dorsal','toes','profile'].includes(angle)){
      // Use the foot's own heading even for a turned-out stance. Leave
      // room for the complete lift when switching views mid-gesture.
      const sign=side==='right'?-1:1,suffix=sign>0?'_l':'_r'
      const at=name=>new T.Vector3().fromArray(m.joints,3*joint(name+suffix))
      const ankle=at('foot'),ball=at('ball'),axis=ball.clone().sub(ankle)
      const [along,yaw,pitch,span]=angle==='dorsal'?[.76,-.1,1.03,.31]:
        angle==='toes'?[1.03,-.34,.62,.25]:[.92,1.04,.23,.32]
      v.copy(ankle).lerp(ball,along).add(stage.figure.group.position)
      v.y+=.014
      const height=span*clamp(axis.length()/.145,.83,1.22)/Math.min(1,stage.camera.aspect/.78)
      return move(v,height/(2*Math.tan(stage.camera.fov*Math.PI/360)),Math.atan2(axis.x,axis.z)+sign*yaw,pitch,animated)
    }
    if(angle==='surface'&&body.engine==='epic'&&crop==='feet'){
      const sign=side==='right'?-1:1,suffix=sign>0?'_l':'_r'
      const forward=dir.fromArray(m.joints,joint('ball'+suffix)*3)
        .sub(new T.Vector3().fromArray(m.joints,joint('foot'+suffix)*3))
      return move(v,distance,side==='both'?0:Math.atan2(forward.x,forward.z),.97,animated)
    }
    const [yaw,pitch]=positions[angle]||[orbit.getAzimuthalAngle(),Math.PI/2-orbit.getPolarAngle()]
    const lateral=(crop==='feet'||crop==='hands')&&side==='right'?-1:1
    move(v,distance,lateral*yaw,crop==='feet'?Math.max(pitch,.41):pitch,animated)
  }
  function detail(points){
    if(!points?.length)return
    level()
    const box=new T.Box3().setFromPoints(points.map(p=>new T.Vector3().fromArray(p)))
    box.getCenter(v).add(stage.figure.group.position)
    const size=Math.max(.075,box.getSize(dir).length()*1.6)/Math.min(1,stage.camera.aspect)
    const distance=size/(2*Math.tan(stage.camera.fov*Math.PI/360))
    move(v,distance,orbit.getAzimuthalAngle(),Math.PI/2-orbit.getPolarAngle())
  }
  function orient(id,animated=true){
    if(!Object.hasOwn(positions,id))return
    level()
    const [yaw,pitch]=positions[id]
    move(orbit.target,orbit.getDistance(),yaw,pitch,animated)
  }
  function pan(dx,dy){
    stop()
    const scale=2*orbit.getDistance()*Math.tan(stage.camera.fov*Math.PI/360)/host.clientHeight
    dir.set(-dx,dy,0).applyQuaternion(stage.camera.quaternion).multiplyScalar(scale)
    orbit.target.add(dir)
    stage.camera.position.add(dir)
    orbit.update()
  }
  function rotate(dx,dy){
    const scale=.009
    const pitch=clamp(Math.PI/2-orbit.getPolarAngle()+dy*scale,-Math.PI/2,Math.PI/2)
    move(orbit.target,orbit.getDistance(),orbit.getAzimuthalAngle()-dx*scale,pitch,false)
  }
  function zoom(factor,animated=true){
    move(orbit.target,clamp(orbit.getDistance()/factor,orbit.minDistance,orbit.maxDistance),orbit.getAzimuthalAngle(),Math.PI/2-orbit.getPolarAngle(),animated)
  }
  function turntable(){
    if(spin){stop();return false}
    stop();spin=true
    let last=performance.now()
    function step(t){
      if(!spin)return
      const dt=Math.min(.06,(t-last)*.001);last=t
      dir.copy(stage.camera.position).sub(orbit.target)
      dir.applyAxisAngle(T.Object3D.DEFAULT_UP,dt*.53)
      stage.camera.position.copy(orbit.target).add(dir)
      orbit.update()
      raf=requestAnimationFrame(step)
    }
    raf=requestAnimationFrame(step)
    return true
  }
  function name(){
    if(stage.cropDepth||!stage.camera.up.equals(T.Object3D.DEFAULT_UP))return 'Custom'
    const az=orbit.getAzimuthalAngle(),el=Math.PI/2-orbit.getPolarAngle()
    for(const [k,[a,e]] of Object.entries(positions)){
      if(Math.abs(Math.atan2(Math.sin(a-az),Math.cos(a-az)))<.024&&Math.abs(e-el)<.09)return views[k]
    }
    return 'Custom'
  }
  const onStart=()=>{stop();stage.onInteraction?.()}
  orbit.addEventListener('start',onStart)
  return {focus,detail,orient,rotate,pan,zoom,stop,name,turntable,save,restore,get spin(){return spin},dispose(){stop();orbit.removeEventListener('start',onStart)}}
}
