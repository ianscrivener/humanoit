import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {toes} from '../extremities/controls.js'
import {inspectionSurface} from '../extremities/foot-inspection.js'
import {replayFit} from './calf-replay.js'
import {lowerLegMaterials} from './lower-leg-material.js'

export const tissueColors={bone:0xe3d4b8,muscle:0xcc6152,tendon:0x98c6d4,pad:0xefab43,skin:0xe6b8a5}
export const tissueShiftMm=40
const cool=new T.Color(0x355776),warm=new T.Color(0xfbd863),hot=new T.Color(0xff5428)
function heat(color,x){
  const t=T.MathUtils.clamp(x,0,1)
  return t<.5?color.lerpColors(cool,warm,t*2):color.lerpColors(warm,hot,2*t-1)
}

export function footTissueScene(viewport,body,state,pick,refresh){
  const renderer=new T.WebGLRenderer({antialias:true,alpha:true})
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.6))
  renderer.localClippingEnabled=true
  const canvas=renderer.domElement
  viewport.prepend(canvas)
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.01,5)
  const orbit=new OrbitControls(camera,canvas)
  orbit.minZoom=.45;orbit.maxZoom=12
  scene.add(new T.HemisphereLight(0xdbe5ff,0xffebe3,1.4))
  for(const [x,y,z,power] of [[-.7,1.4,1,2.1],[.8,.2,-1,1.65]]){
    const light=new T.DirectionalLight(0xfff7eb,power)
    light.position.set(x,y,z)
    scene.add(light)
  }

  // Only the inspector owns these buffers. No material, light or camera
  // state is shared with the character viewport or exports.
  const clip=new T.Plane(),planes=[clip],bounds=new T.Box3()
  const center=new T.Vector3(),delta=new T.Vector3(),extent=new T.Vector3()
  const footBounds=new T.Box3(),sample=new T.Vector3()
  const tint=new T.Color()
  const draw=()=>renderer.render(scene,camera)
  const parts=[]
  const tissues=state.leg?lowerLegMaterials():null
  const pivots=new T.InstancedMesh(new T.SphereGeometry(.0022,12,8),
    new T.MeshBasicMaterial({color:0x8affdc,depthTest:false,depthWrite:false,transparent:true,clippingPlanes:planes}),2+2*toes.length)
  const move=new T.Matrix4()
  pivots.visible=false
  pivots.renderOrder=10
  pivots.frustumCulled=false
  scene.add(pivots)
  let joints

  let skin,anatomy,mesh,surfaceFrame,controls,ready=false,radius=.16,showCalf=false
  function add(part){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.BufferAttribute(part.positions,3).setUsage(T.DynamicDrawUsage))
    if(part.uv)g.setAttribute('uv',new T.BufferAttribute(part.uv,2))
    if(part.contact)g.setAttribute('color',new T.BufferAttribute(new Float32Array(part.positions.length),3).setUsage(T.DynamicDrawUsage))
    g.setIndex(new T.BufferAttribute(part.indices,1))
    const m=new T.Mesh(g,new T.MeshStandardMaterial({roughness:.65,side:T.DoubleSide,clippingPlanes:planes}))
    m.userData.part=part
    m.frustumCulled=false
    scene.add(m)
    return m
  }
  function remove(m){
    if(!m)return
    scene.remove(m)
    m.geometry.dispose()
    m.material.dispose()
  }
  const fit=refresh&&replayFit(()=>{if(state.mode==='lift')refresh()})
  function clear(){
    fit?.cancel()
    for(const obj of parts)remove(obj)
    parts.length=0
    pivots.visible=false
    remove(mesh)
    mesh=skin=surfaceFrame=null
    anatomy?.dispose?.()
    anatomy=null;ready=false
  }
  function set(model,keepView=false){
    const follow=ready&&keepView
    clear()
    ready=follow
    anatomy=model
    const suffix=state.side==='left'?'_l':'_r'
    joints=(state.leg?['calf','foot']:['foot','ball',...toes.flatMap(id=>[id+'_01',id+'_02'])])
      .map(name=>body.jointNames.indexOf(name+suffix)).filter(i=>i>=0)

    skin=inspectionSurface(body,state.side,model.map)
    mesh=add(skin)
    mesh.geometry.setAttribute('color',new T.BufferAttribute(new Float32Array(skin.positions.length),3))
    Object.assign(mesh.material,{transparent:true,side:T.FrontSide,vertexColors:true,depthWrite:false})
    for(const part of anatomy.parts)parts.push(add(part))
  }
  function resize(){
    const w=viewport.clientWidth,h=viewport.clientHeight
    if(!w||!h)return
    const y=radius*Math.max(1,h/w)
    Object.assign(camera,{left:-y*w/h,right:y*w/h,top:y,bottom:-y})
    camera.updateProjectionMatrix()
    renderer.setSize(w,h,false)
    draw()
  }
  function focus(view='three'){
    showCalf=state.leg||view==='leg'
    const region=showCalf?bounds:footBounds
    region.getCenter(center)
    radius=region.getSize(extent).length()*(state.leg ? .48 : .53)
    const sign=state.side==='left'?-1:1
    const vector={three:state.leg?[-sign*.52,.12,-1]:[sign,.65,.83],rear:[0,0,-1],front:[0,0,1],
      leg:[sign,.2,.8],side:[sign,0,0],sole:[0,-1,.0001],top:[0,1,.0001]}[view]
    camera.position.fromArray(vector).normalize().add(center)
    camera.zoom=1
    orbit.target.copy(center)
    orbit.update()
    resize()
  }
  function upload(m){
    m.geometry.attributes.position.needsUpdate=true
    m.geometry.computeVertexNormals()
    m.geometry.computeBoundingSphere()
  }
  function update(frame,displayed,digits,skinOnly){
    if(!anatomy)return
    surfaceFrame=frame
    controls=digits
    skin.update(displayed)
    upload(mesh)
    if(!skinOnly){
      anatomy.update({...frame,positions:displayed},digits)
      for(const obj of parts)upload(obj)
    }else if(!ready)for(const obj of parts)obj.visible=false
    bounds.setFromArray(skin.positions)
    footBounds.makeEmpty()
    for(const j of skin.foot)footBounds.expandByPoint(sample.fromArray(skin.positions,j*3))
    delta.copy(center)
    const region=showCalf?bounds:footBounds
    region.getCenter(center)
    // Follow translations during play without resetting the user's orbit.
    if(ready){
      delta.subVectors(center,delta)
      orbit.target.add(delta)
      camera.position.add(delta)
    }else{
      ready=true
      focus(state.mode==='pressure'||state.mode==='ground'?'sole':'three')
    }
  }
  // One step of the deferred sleeve fit. True when nothing is left to do.
  function settle(){
    if(!anatomy?.settle)return true
    if(!anatomy.settle())return false
    for(const m of parts){
      const {kind,layer}=m.userData.part
      if(kind==='muscle'&&!layer)upload(m)
    }
    return true
  }
  function paint(){
    if(!ready)return
    const {mode,selected,isolate,layers,axis,cut,opacity}=state
    const scalar=mode==='ground'||mode==='pressure'||mode==='clearance'||mode==='lift'
    const region=showCalf?bounds:footBounds
    const along=axis||'y'
    clip.normal.set(0,0,0)[along]=-1
    clip.constant=axis?T.MathUtils.lerp(region.min[along],region.max[along],cut/100):bounds.max.y+1
    pivots.visible=state.pivots&&!!surfaceFrame.joints&&!isolate
    if(pivots.visible){
      pivots.count=joints.length
      for(const [i,j] of joints.entries()){
        move.makeTranslation(sample.fromArray(surfaceFrame.joints,3*j))
        pivots.setMatrixAt(i,move)
      }
      pivots.instanceMatrix.needsUpdate=true
    }
    mesh.visible=!isolate&&(scalar||opacity>0)
    mesh.material.opacity=scalar?1:opacity/100
    mesh.material.depthWrite=scalar
    const color=mesh.geometry.attributes.color
    const stats=mode==='lift'?anatomy.skinLift(surfaceFrame,controls,skin.map,skin.values,fit?.start):
      scalar?skin.measure(mode,surfaceFrame):null
    const showValues=scalar&&!stats?.pending
    if(!showValues)tint.setHex(tissueColors.skin)
    for(let i=0;i<color.count;i++){
      if(showValues)heat(tint,skin.values[i])
      tint.toArray(color.array,i*3)
    }
    color.needsUpdate=true
    for(const m of parts){
      const part=m.userData.part,active=part===selected
      m.visible=mode!=='lift'&&(isolate?active:layers.has(part.kind))
      if(mode==='lift')continue
      const mat=m.material
      mat.color.setHex(tissueColors[part.kind])
      tissues?.paint(mat,part,mode==='anatomy')
      const shift=mode==='contact'&&!!part.contact
      if(mat.vertexColors!==shift){mat.vertexColors=shift;mat.needsUpdate=true}
      if(shift){
        const attr=m.geometry.attributes.color
        mat.color.setHex(0xffffff)
        for(let i=0;i<attr.count;i++){
          heat(tint,1000*part.contact[i]/tissueShiftMm)
          tint.toArray(attr.array,3*i)
        }
        attr.needsUpdate=true
      }else if(mode==='contact')mat.color.setHex(0x58636b)
      if(mode==='activation')heat(mat.color,part.kind==='pad'?part.pressure:part.activation)
      if(mode==='thickness'){
        if(Number.isFinite(part.thickness))heat(mat.color,1-part.thickness/25)
        else if(anatomy.settle&&part.kind==='muscle')mat.color.setHex(0x58636b)
      }
      mat.emissive.setHex(active?0x38595f:0)
    }
    draw()
    return stats
  }

  const observer=new ResizeObserver(resize)
  observer.observe(viewport)
  orbit.addEventListener('change',draw)
  const ray=new T.Raycaster(),point=new T.Vector2()
  let start
  canvas.onpointerdown=e=>{start=[e.clientX,e.clientY]}
  canvas.onpointerup=e=>{
    if(!start||e.button!==0||Math.hypot(e.clientX-start[0],e.clientY-start[1])>4)return
    const r=canvas.getBoundingClientRect()
    point.set((e.clientX-r.left)*2/r.width-1,1-(e.clientY-r.top)*2/r.height)
    ray.setFromCamera(point,camera)
    const hit=ray.intersectObjects(parts.filter(m=>m.visible),false).find(h=>clip.distanceToPoint(h.point)>=0)
    pick(hit?.object.userData.part)
  }
  function dispose(){
    observer.disconnect()
    orbit.dispose()
    clear()
    remove(pivots)
    tissues?.dispose()
    pivots.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
  }
  return {set,update,settle,paint,focus,clear,dispose}
}
