import {Raycaster,Vector3} from 'three'
import {landmarkPosition} from '../head/landmark-support.js'

// Ctrl toggles the marker layout. Dragging without Ctrl edits the shape.
// Keep the temporary normal and deletion cue separate from the undo state.
export function landmarkPicker(ctx,root,isDragging){
  const ns='http://www.w3.org/2000/svg'
  const svg=document.createElementNS(ns,'svg'),line=document.createElementNS(ns,'line'),tip=document.createElementNS(ns,'circle')
  const ray=new Raycaster(),p=new Vector3()
  svg.setAttribute('class','landmark-probe')
  svg.setAttribute('aria-hidden','true')
  svg.append(line,tip)
  root.append(svg)
  const events=new AbortController(),capture={capture:true,signal:events.signal}
  let x,y,inside=false,key=false,armed=null,over=null,frame
  const active=()=>!ctx.loading&&!ctx.fullImage&&!ctx.comparing&&!ctx.dom.references.active&&!ctx.s?.rig&&
    ctx.tab==='Face'&&ctx.sub==='Sculpt'&&ctx.body.head?.picker&&!isDragging()
  function clear(){
    svg.style.display='none'
    if(over){over.classList.remove('remove-candidate');over=null}
  }
  function pick(clientX,clientY){
    const r=root.getBoundingClientRect()
    ray.setFromCamera({x:2*(clientX-r.left)/r.width-1,y:1-2*(clientY-r.top)/r.height},ctx.stage.camera)
    return ctx.body.head.picker?.query(ctx.model,ray.ray,ctx.stage.figure.group.position)
  }
  function occluded(e,mark){
    // IsManipulatorOccluded uses a 1 cm depth allowance. A hit on an eye
    // or tooth is excluded by the source SelectFaceVertex filter.
    const h=pick(e.clientX,e.clientY)
    if(!h?.face)return false
    landmarkPosition(p,ctx.model.positions,mark).add(ctx.stage.figure.group.position)
    return h.distance+.01<ray.ray.origin.distanceTo(p)
  }
  function endpoint(v,r){
    p.copy(v).project(ctx.stage.camera)
    return [(1+p.x)*r.width*.5,(1-p.y)*r.height*.5]
  }
  function draw(){
    frame=null
    clear()
    if(!inside||!active()||!ctx.adding&&!key&&!armed)return
    const el=document.elementFromPoint(x,y)
    if(!el||!root.contains(el))return
    if(el.dataset.mark&&(key||armed)){
      el.classList.add('remove-candidate')
      over=el
      return
    }
    if(el.tagName!=='CANVAS')return
    const hit=pick(x,y)
    if(!hit?.face)return
    const r=root.getBoundingClientRect()
    const [a,b]=endpoint(hit.point,r)
    const [c,d]=endpoint(hit.point.clone().addScaledVector(hit.normal,.05),r)
    for(const [attr,value] of Object.entries({x1:a,y1:b,x2:c,y2:d}))line.setAttribute(attr,value)
    tip.setAttribute('cx',a);tip.setAttribute('cy',b);tip.setAttribute('r',3.5)
    svg.dataset.vertex=String(hit.id)
    svg.style.display='block'
  }
  function refresh(){
    if(!inside||!active()||!ctx.adding&&!key&&!armed){clear();return}
    if(frame==null)frame=requestAnimationFrame(draw)
  }
  function track(e){
    inside=true;x=e.clientX;y=e.clientY;key=e.ctrlKey||e.metaKey
    refresh()
  }
  function stop(){
    if(armed){ctx.stage.orbit.enabled=armed.orbit;armed=null}
    clear()
  }
  function press(e){
    if(e.button!==0||!active()||armed)return
    const toggle=e.ctrlKey||e.metaKey
    const mark=toggle&&e.target.dataset.mark
    if(!mark&&(!(ctx.adding||toggle)||e.target.tagName!=='CANVAS'))return
    e.preventDefault();e.stopPropagation()
    const vertex=mark?ctx.markerList().find(m=>m.id===mark)?.vertex:pick(e.clientX,e.clientY)?.id
    if(vertex==null||vertex>=24049){ctx.notify('Choose a point on the face');return}
    armed={id:e.pointerId,vertex,add:!mark,orbit:ctx.stage.orbit.enabled,state:ctx.s}
    ctx.stage.orbit.enabled=false
    track(e)
  }
  function release(e){
    if(!armed||armed.id!==e.pointerId)return
    const {vertex,add,state}=armed
    stop()
    if(e.type!=='pointerup'||!active()||ctx.s!==state)return
    ctx.changeLandmark(vertex,add)
    refresh()
  }
  function keys(e){
    if(e.key==='Escape'&&armed){
      e.preventDefault();e.stopImmediatePropagation()
      stop();return
    }
    if(e.key!=='Control'&&e.key!=='Meta')return
    key=e.ctrlKey||e.metaKey
    refresh()
  }
  root.addEventListener('pointermove',track,capture)
  root.addEventListener('pointerleave',()=>{inside=false;clear()},capture)
  root.addEventListener('pointerdown',press,capture)
  root.addEventListener('contextmenu',e=>{if(active()&&(e.ctrlKey||e.metaKey))e.preventDefault()},capture)
  window.addEventListener('pointerup',release,capture)
  window.addEventListener('pointercancel',release,capture)
  window.addEventListener('keydown',keys,capture)
  window.addEventListener('keyup',keys,capture)
  window.addEventListener('blur',()=>{inside=key=false;stop()},capture)
  return {occluded,refresh,dispose(){
    stop();events.abort();svg.remove()
    if(frame!=null)cancelAnimationFrame(frame)
  }}
}
