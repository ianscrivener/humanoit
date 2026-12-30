import {scanPoint} from '../conform/custom/anchors.js'
import {contourGuide} from '../conform/scan-constraints.js'
import {viewportCursor} from './viewport-cursor.js'
import {cameraGuides} from './custom-guides.js'
import {captureView} from '../conform/viewpoints.js'
import {pointLabel,selectSection} from '../conform/head-target.js'
import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {customKeypoints} from '../conform/custom/index.js'
import {deltaPreview} from '../conform/custom-target.js'
import {div,span,h,attr,tool,fmt} from './ui.js'

const point=(a,i,anchor)=>new T.Vector3().fromArray(scanPoint(a,i,anchor))
const ramp=['#345589','#2eb9ac','#e2dc6e','#ff7542','#e03243'].map(x=>new T.Color(x))
function heat(a){
  const out=new Float32Array(a.length*3),c=new T.Color()
  for(let i=0;i<a.length;i++){
    const x=Math.min(4,a[i]/2.5),j=Math.min(3,Math.floor(x))
    c.copy(ramp[j]).lerp(ramp[j+1],x-j).toArray(out,i*3)
  }
  return new T.BufferAttribute(out,3)
}
function indexed(p,t){
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(p,3))
  g.setIndex(new T.BufferAttribute(t instanceof Uint32Array?t:new Uint32Array(t),1))
  g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere()
  return g
}
function surface(g,color){
  const m=new T.MeshStandardMaterial({color,roughness:.78,metalness:0,side:T.DoubleSide})
  m.forceSinglePass=true
  const o=new T.Mesh(g,m);o.frustumCulled=false
  return o
}
function clear(scene,o){
  if(!o)return
  scene.remove(o);o.geometry.dispose();o.material.dispose()
}
function tint(o,color,alpha,top=false){
  const m=o.material
  m.color.set(color);m.opacity=alpha;m.transparent=alpha<1
  m.depthWrite=!m.transparent;m.depthTest=!top
  o.visible=alpha>0
  o.renderOrder=top?5:m.transparent?2:0
}
function svgNode(tag,attrs){
  return attr(document.createElementNS('http://www.w3.org/2000/svg',tag),attrs)
}
export function customPreview(b,box,store,hooks){
  const renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'high-performance'})
  const canvas=attr(renderer.domElement,{'aria-label':'Custom mesh viewport',tabindex:0})
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,2))
  const scene=new T.Scene()
  const camera=new T.OrthographicCamera(-90,90,90,-90,1,6000)
  const controls=new OrbitControls(camera,canvas)
  controls.minZoom=.28;controls.maxZoom=80;controls.enableDamping=false
  const direct=new T.DirectionalLight(0xfff2df,2.25),rim=new T.DirectionalLight(0xb7d8ff,2.45)
  direct.position.set(1.6,2.4,2.6);rim.position.set(-1,1,-1.2)
  const fill=new T.HemisphereLight(0xf5f8ff,0xbdc8ee,1.65)
  scene.add(direct,rim,fill)
  const annotation=svgNode('svg',{class:'scan-guides','aria-label':'Mesh key points'})
  const title=span('scan-tag'),sub=span('scan-tag scan-count')
  const legend=div('scan-scale',span('','0'),h('i'),span('','10+ mm'))
  const shortcuts=div('scan-shortcuts',
    tool('Scan','Frame both meshes',()=>frame('front')),
    tool('Rotate3D','View from the side',()=>frame('side')),
    tool('FlipHorizontal2','View from behind',()=>frame('back')),
    tool('ZoomIn','Zoom in',()=>zoom(1.32)),tool('ZoomOut','Zoom out',()=>zoom(1/1.32)))
  box.append(canvas,annotation,title,sub,shortcuts,legend)
  const clearCursor=viewportCursor(controls)
  const pins2d=cameraGuides(b,store,box,annotation,{...hooks,invalidate})
  let data,body,wire,sources=[],live=null,bounds,worldHeight=195,w=1,vh=1,dirty=0,disposed=false
  let guide=null,error=null,colors=null,currentMode=''
  let activeDrag=null,start=null,isPin=false,partIndex=null,headIndex=null
  const ray=new T.Raycaster(),ndc=new T.Vector2()
  function resize(){
    w=box.clientWidth;vh=box.clientHeight
    if(w<1||vh<1||disposed)return
    renderer.setSize(w,vh,false)
    const y=worldHeight*.5
    camera.top=y;camera.bottom=-y
    camera.right=y*w/vh;camera.left=-camera.right
    camera.updateProjectionMatrix();invalidate()
  }
  function zoom(ratio){
    camera.zoom=T.MathUtils.clamp(camera.zoom*ratio,controls.minZoom,controls.maxZoom)
    camera.updateProjectionMatrix();invalidate()
  }
  function focus(v,zoomLevel=7){
    if(!v)return
    const d=camera.position.clone().sub(controls.target)
    controls.target.copy(v);camera.position.copy(v).add(d);camera.zoom=zoomLevel
    camera.updateProjectionMatrix();controls.update();invalidate()
  }
  function frame(dir='front'){
    if(!bounds)return
    const size=bounds.getSize(new T.Vector3()),center=bounds.getCenter(new T.Vector3())
    worldHeight=Math.max(size.y*1.11,(dir==='side'?size.z:size.x)*vh/w*1.16,1)
    const radius=Math.max(300,size.length()*2)
    controls.target.copy(center)
    camera.position.copy(center);camera.position[dir==='side'?'x':'z']+=dir==='back'?-radius:radius
    camera.up.set(0,1,0);camera.zoom=1;controls.update();resize()
  }
  function release(){
    for(const o of sources)clear(scene,o)
    sources=[]
    if(wire){scene.remove(wire);wire.material.dispose();wire=null}
    clear(scene,body);body=null
    bounds=null;live=null;guide=null;error=null;colors=null;lastSource=null
  }
  function setTarget(target){
    release();data=target
    if(data){
      for(const part of [target,target.head].filter(Boolean)){
        const mesh=surface(indexed(part.positionsCm,part.triangles),store.scanColor)
        sources.push(mesh);scene.add(mesh)
      }
      const split=data.variant==='body'&&!data.head
      if(split&&!partIndex)partIndex=selectSection(b.triangles,false)
      if(data.variant==='head'&&!headIndex)headIndex=selectSection(b.triangles,true)
      guide=data.alignment.positionsCm
      body=surface(indexed(guide.slice(),split?partIndex:data.variant==='head'?headIndex:b.triangles),store.guideColor)
      wire=new T.Mesh(body.geometry,new T.MeshBasicMaterial({color:0xffedde,transparent:true,opacity:.145,depthWrite:false,wireframe:true}))
      wire.frustumCulled=false;wire.renderOrder=4
      scene.add(body,wire)
      bounds=new T.Box3()
      for(const mesh of sources)bounds.union(mesh.geometry.boundingBox)
      frame()
    }
    invalidate()
  }
  function screen(point){
    const xy=point.project(camera)
    return [(1+xy.x)*.5*w,(1-xy.y)*.5*vh]
  }
  function labels(){
    const visible=store.points&&currentMode!=='neutral'&&currentMode!=='error'
    const pins=store.pins,r=store.pointSize
    annotation.replaceChildren()
    if(!visible||!guide||r<=0)return
    if(store.space==='2d')return pins2d.labels(guide,data)
    const frag=document.createDocumentFragment()
    const markers=store.showAll?customKeypoints:customKeypoints.filter(p=>p.index===store.selected||pins.has(p.index))
    const dot=(x,y,size,cls,mark)=>{
      const d=svgNode('circle',{cx:x,cy:y,r:size*r,class:cls,'data-point':mark.index})
      const desc=svgNode('title',{});desc.textContent=mark.name+' · '+pointLabel(mark)
      d.append(desc);frag.append(d)
    }
    const selected=store.selected
    for(const p of markers){
      if(p.region==='head'&&data.variant==='body'&&!data.head)continue
      if(p.region!=='head'&&data.variant==='head')continue
      const id=p.index,active=selected===id
      const [x,y]=screen(point(guide,id,p.anchor))
      const pos=activeDrag?.id===id?activeDrag.position:pins.get(id)
      if(pos){
        const [x2,y2]=screen(new T.Vector3().fromArray(pos))
        if(store.lines)frag.append(svgNode('line',{x1:x,y1:y,x2,y2,stroke:store.pinColor,'stroke-width':active?2:1}))
        dot(x2,y2,active?6:4,'scan-pin',p)
      }
      if(active){
        const tx=Math.min(w-94,Math.max(8,x+12)),ty=Math.max(21,y-11)
        const text=svgNode('text',{x:tx,y:ty});text.textContent=p.name+'  '+pointLabel(p)
        frag.append(text)
      }
      dot(x,y,active?6:pos?3.6:2.4,'scan-dot'+(active?' active':''),p)
    }
    annotation.style.setProperty('--scan-pin',store.pinColor)
    annotation.style.setProperty('--scan-dot',store.markerColor)
    annotation.append(frag)
  }
  let lastSource=null,lastWeight=null
  function paint(){
    dirty=0
    if(disposed||w<1||vh<1)return
    const {fit,mode,opacity,guideOpacity,style}=store
    const neutral=mode==='neutral'&&fit
    const assembly=store.showAssembly&&!store.points&&!live&&['result','overlay','coverage','error'].includes(mode)&&store.assembly
    const residual=mode==='error'&&fit&&(assembly?assembly.distances:store.distances)
    const checking=residual||mode==='coverage'
    const delta=checking?1:store.delta
    const onlyFit=!!neutral||!!residual||mode==='result',onlyScan=mode==='scan'
    currentMode=mode
    legend.hidden=!residual
    title.hidden=sub.hidden=!data
    shortcuts.hidden=!data
    if(body){
      title.textContent=live?'Fitting':residual?'Surface distance':neutral?'Neutral pose':onlyScan?'Input surface':mode==='aligned'||!fit?'Initial alignment':onlyFit?'Reconstructed surface':'Fit overlay'
      if(assembly)title.textContent=residual?'Assembled head · Surface distance':'Assembled head'
      if(checking&&store.delta!==1)title.textContent+=' · Checking 100% · Apply '+Math.round(store.delta*100)+'%'
      if(!fit&&!live&&data.alignment.estimate&&mode!=='scan')title.textContent='Bounds preview'
      sub.textContent=fmt(data.cm,1)+' cm'
      const source=live||assembly||(fit&&mode!=='aligned'?fit:data.alignment)
      const key=(neutral?'n':residual?'e':'f')+delta
      if(lastSource!==source||lastWeight!==key){
        lastSource=source;lastWeight=key
        guide=live||assembly?.positionsCm||(source===fit?deltaPreview(fit,delta,neutral):data.alignment.positionsCm)
        const g=body.geometry
        g.attributes.position.array.set(guide)
        g.attributes.position.needsUpdate=true
        g.computeVertexNormals();g.computeBoundingSphere()
      }
      for(const o of sources)tint(o,store.scanColor,onlyFit?0:onlyScan?1:opacity,style==='scan'&&!onlyScan)
      tint(body,residual?'#ffffff':store.guideColor,onlyScan?0:onlyFit?1:guideOpacity,style==='guide'&&!onlyFit)
      if(residual&&error!==residual){
        error=residual;colors=heat(residual.mm)
        body.geometry.setAttribute('color',colors)
      }
      if(body.material.vertexColors!==!!residual){
        body.material.vertexColors=!!residual;body.material.needsUpdate=true
      }
      wire.visible=store.wire&&!residual&&body.visible
      wire.material.depthTest=style!=='guide'||!!onlyFit
      wire.material.opacity=wire.material.depthTest?.145:.075
      canvas.classList.toggle('pinning',store.points&&!onlyFit&&!store.busy)
    }
    const locked=pins2d.prepare(w,vh,renderer)
    controls.enabled=!locked&&!activeDrag
    shortcuts.hidden=!!locked||!data
    title.classList.toggle('locked',!!locked)
    if(locked)title.textContent='View '+(store.cameraIndex+1)+'  ·  Camera locked'
    if(store.space==='2d')canvas.classList.toggle('pinning',!!locked&&!store.busy)
    renderer.render(scene,locked||camera)
    labels()
  }
  function invalidate(){
    if(!dirty&&!disposed)dirty=requestAnimationFrame(paint)
  }
  function hit(e){
    const rect=canvas.getBoundingClientRect()
    ndc.set(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height)
    ray.setFromCamera(ndc,camera)
    const first=ray.intersectObjects(sources,false)[0]
    return first?.point.toArray()
  }
  function down(e){
    if(store.space==='2d')return pins2d.down(e)
    if(store.busy||!store.points||!data||e.button!==0||!['scan','overlay','aligned'].includes(store.mode))return
    const index=e.target.getAttribute('data-point')
    if(index!=null){
      e.stopPropagation();e.preventDefault()
      hooks.select(Number(index))
      if(e.target.classList.contains('scan-pin')){
        activeDrag={id:Number(index),position:store.pins.get(Number(index))}
        canvas.setPointerCapture(e.pointerId);controls.enabled=false
      }
      return
    }
    if(e.target!==canvas)return
    start={x:e.clientX,y:e.clientY,id:e.pointerId};isPin=true
  }
  function move(e){
    if(store.space==='2d')return pins2d.move(e)
    if(activeDrag){
      const pos=hit(e)
      if(pos){activeDrag.position=pos;invalidate()}
      return
    }
    if(start&&Math.hypot(e.clientX-start.x,e.clientY-start.y)>4)isPin=false
  }
  function up(e){
    if(store.space==='2d')return pins2d.up(e)
    if(activeDrag){
      if(e.type!=='pointercancel')hooks.pin(activeDrag.id,activeDrag.position)
      controls.enabled=true;activeDrag=null;invalidate()
    }else if(isPin&&start&&e.pointerId===start.id&&e.type==='pointerup'&&Math.hypot(e.clientX-start.x,e.clientY-start.y)<=4){
      const pos=hit(e)
      if(pos)hooks.pin(store.selected,pos)
    }
    start=null;isPin=false
  }
  box.addEventListener('pointerdown',down,true)
  box.addEventListener('pointermove',move,true)
  box.addEventListener('pointerup',up,true)
  box.addEventListener('pointercancel',up,true)
  controls.addEventListener('change',invalidate)
  const observer=new ResizeObserver(resize)
  observer.observe(box);resize()
  return {setTarget,frame,invalidate,live(p){live=p;invalidate()},
    contour(view,path){return contourGuide(view,path,guide)},
    capture(){return data&&w>0&&vh>0?captureView(camera,w,vh):null},
    focusIndex(i,zoomLevel){if(guide)focus(point(guide,i,customKeypoints.find(p=>p.index===i)?.anchor),zoomLevel)},
    focusGap(positionsCm,i){focus(point(positionsCm,i))},
    dispose(){
      disposed=true;cancelAnimationFrame(dirty);observer.disconnect();clearCursor();controls.dispose();release()
      renderer.dispose();renderer.forceContextLoss()
      lastSource=null;data=null
    }}
}
