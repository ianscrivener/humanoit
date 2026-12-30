import {viewportCursor} from './viewport-cursor.js'
import {smoothingStroke,smoothZone} from '../head/smoothing.js'
import {pickFaceVertex,trackFaceBrush} from './face-brush.js'
import {applyFaceRelax,createFaceRelax} from './face-relax.js'
import {pairedDrag,regionDrag} from './dual-blend.js'
import {poseGizmo,posing} from './pose-gizmo.js'
import {blocksRigEdit} from '../rig/schema.js'
import {pointGuides,offset,movePoint,addPoint,selectPoint} from './precision-points.js'
import {photoGuide} from './precision-reference.js'
import {digitSamples} from './digit-measure.js'
import {handles,handleDrag,screenMove} from './face-gizmo.js'
import {landmarkPicker} from './landmark-picker.js'
import {landmarkPosition} from '../head/landmark-support.js'
import {readStroke} from '../head/strokes.js'
import {regionName} from './blend.js'
import * as T from 'three'
import {samplePoints} from '../epic/tapes.js'
import {epicPoseControls} from './models.js'
import {clamp,fmt} from './ui.js'
const NS='http://www.w3.org/2000/svg'
const fixed=n=>Math.round(n*10)*.1
const esc=s=>String(s).replace(/[&<>"']/g,v=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[v]))
const path=(d,cls,attr='')=>'<path d="'+d+'" class="'+cls+'" '+attr+'/>'
const text=(x,y,t,cls='')=>'<text x="'+fixed(x)+'" y="'+fixed(y)+'" class="'+cls+'">'+esc(t)+'</text>'
const circle=(x,y,r,cls,attr='',title='')=>'<circle cx="'+fixed(x)+'" cy="'+fixed(y)+'" r="'+r+'" class="'+cls+'" '+attr+'>'+(title?'<title>'+esc(title)+'</title>':'')+'</circle>'
const pt=a=>fixed(a[0])+','+fixed(a[1])
const labels=new Map(epicPoseControls)
const mainRig=new Set([...epicPoseControls.map(a=>a[0]),'spine_01','spine_03','spine_05','neck_02','ball_l','ball_r'])
const fingerPattern=/^(thumb|index|middle|ring|pinky|bigtoe|indextoe|middletoe|ringtoe|littletoe)_(metacarpal|0[123])_[lr]$/
export function overlay(ctx,root){
  const svg=document.createElementNS(NS,'svg')
  svg.setAttribute('class','overlay');svg.setAttribute('aria-label','Viewport guides')
  root.append(svg)
  const pose=poseGizmo(ctx,root)
  const v=new T.Vector3(),p=new T.Vector3(),facing=new T.Vector3(),cam=new T.Vector3(),normal=new T.Vector3(),rc=new T.Raycaster()
  let width,height,position,dragging=false,hover=null,wheel=''
  let dragKey,brushCursor,brushRadius,brushPointer,brushVertex,brushMessage,cancelBrush
  const clearCursor=viewportCursor(ctx.stage.orbit,ctx)
  const pick=landmarkPicker(ctx,root,()=>dragging)
  function pos(x,y,z){
    v.set(x,y,z).add(position).project(ctx.stage.camera)
    return [(v.x+1)*.5*width,(1-v.y)*.5*height,v.z]
  }
  function point(buffer,id){
    const j=id*3;return pos(buffer[j],buffer[j+1],buffer[j+2])
  }
  function visible([x,y,z],w=width,h=height){return z<1&&z>-1&&x>-6&&y>-6&&x<w+6&&y<h+6}
  const units=()=>ctx.units==='mm'?10:ctx.units==='in'?1/2.54:1
  function ruler(){
    if(!ctx.ruler||width<375||['head','eyes','mouth'].includes(ctx.crop)||ctx.fullImage)return ''
    // Keep the body-height scale off the close-up. Digit guides draw separately.
    if(ctx.isolatedHands&&ctx.stage.cropGate)return ''
    const h=ctx.stage.figure.geometry.boundingBox.max.y
    if(!Number.isFinite(h)||h<.2||h>3.5)return ''
    const bottom=pos(0,0,0),top=pos(0,h,0),factor=units()
    const scale=(bottom[1]-top[1])/h
    if(scale<74)return ''
    const step=ctx.units==='in'?2:5
    const n=Math.round(h*100*factor/(step*factor/(ctx.units==='in'?1/2.54:1)))
    let d='',l=''
    for(let j=0;j<=n;j++){
      const cm=j*step*(ctx.units==='in'?2.54:1)
      if(cm>h*100-.5&&j)continue
      const y=pos(0,cm*.01,0)[1]
      if(y<18||y>height-18)continue
      const label=j%(scale>650?2:4)===0
      d+='M17 '+fixed(y)+'h'+(label?12:6)
      if(label&&y>top[1]+18)l+=text(36,y+3.5,Math.round(cm*factor),'tick-number')
    }
    if(top[1]>18&&top[1]<height-18){
      d+='M17 '+fixed(top[1])+'h13'
      l+=text(37,top[1]+3.5,fmt(h*100*factor,ctx.units==='mm'?0:1)+' '+ctx.units,'tick-total')
    }
    return '<g class="ruler">'+path(d,'ticks')+l+'</g>'
  }
  function label(x,y,title,cls=''){
    const w=title.length*6.32+20
    const a=fixed(clamp(x-w/2,6,Math.max(6,width-w-6))),b=fixed(clamp(y-12,4,height-29))
    return '<g class="callout '+cls+'"><rect rx="6" x="'+a+'" y="'+b+'" width="'+w+'" height="24"/>'+text(a+w*.5,b+16,title)+'</g>'
  }
  function tapes(){
    const m=ctx.model
    if(ctx.tab!=='Body'||ctx.s.engine!=='epic'||!ctx.s.ranges.showMeasurements||ctx.sub!=='Params')return ''
    let lines='',labels=''
    const rows=Object.keys(ctx.s.targets).map(Number).filter(id=>id<27)
    if(hover!==null&&hover<27&&!rows.includes(hover))rows.push(hover)
    for(const id of rows){
      const tape=m.samples?.[id]
      if(!tape?.length)continue
      const a=samplePoints(tape,ctx.stage.model.positions),def=ctx.body.contours[id]
      const points=[]
      for(let j=0;j<a.length;j+=3)points.push(pos(a[j],a[j+1],a[j+2]))
      if(def.type==='Axis'){
        const top=points[1],bottom=points[0]
        const x=clamp(width*.5-ctx.stage.figure.geometry.boundingBox.max.x*height*.48-28,90,width-60)
        points.unshift([x+7,top[1],top[2]])
        points.splice(1,2,[x,top[1],top[2]],[x,bottom[1],bottom[2]],[x+7,bottom[1],bottom[2]])
      }
      if(!points.some(p=>visible(p)))continue
      const d='M'+points.map(pt).join('L')
      const on=hover===id
      lines+=path(d,'tape-shadow')+path(d,'tape'+(on?' hover':''))
      if(!on&&rows.length>3)continue
      const left=id%2===0
      const extreme=points.reduce((a,b)=>left?a[0]<b[0]?a:b:a[0]>b[0]?a:b)
      let x=extreme[0]+(left?-74:74),y=extreme[1]
      if(def.type==='Axis'){x=extreme[0]-22;y=(points[0][1]+points[2][1])/2}
      const value=(ctx.s.detail.breasts||ctx.s.detail.glutes?ctx.stage.model.values:m.creatorValues||m.values)[id]*units()
      const t=ctx.body.controls.find(c=>c.id===id).label+' '+fmt(value,1)+' '+ctx.units
      lines+=path('M'+pt(extreme)+'L'+pt([x,y]),'guide-link')
      labels+=label(x,y,t,on?'active':'')
    }
    return lines+labels
  }
  function skeleton(project=point,layer=pose,showControls=true,cell=null){
    const m=ctx.stage.model||ctx.model,b=ctx.body
    const edit=layer&&posing(ctx)
    if(!m.joints||(edit?ctx.poseBones===false:ctx.s.look.shade!=='rig')){
      layer?.draw(false)
      return ''
    }
    const settings=!edit&&ctx.stage.pipeline?.look.rigOverlay
    const names=b.jointNames,chosen=ctx.joint,end=edit&&ctx.boneEnd,all=ctx.allBones
    const momentum=b.engine==='momentum'
    const main=k=>momentum?!/(_proc|_null|_twist|_teeth|_tongue\d|_talocrural|_subtalar|_transversetarsal)$/.test(k):mainRig.has(k)||fingerPattern.test(k)
    const isDigit=k=>fingerPattern.test(k)||momentum&&/(pinky|thumb|ring|index|middle)/.test(k)
    const enabled=k=>(settings?.fingers!==false||!isDigit(k))&&(all||main(k)||k===chosen)
    const points=names.map((_,id)=>project(m.joints,id))
    const parents=b.parents
    const targets=[],bones=[]
    let links='',dots='',selected='',picked=false
    for(let i=all||names[0]===chosen?0:1;i<names.length;i++){
      const name=names[i],digit=isDigit(name)
      if(!enabled(name))continue
      const a=points[i]
      const attr='data-joint="'+esc(name)+'"'
      let j=parents[i]
      while(j>0&&!enabled(names[j]))j=parents[j]
      const active=!end&&name===chosen
      const cls=/(_l$|^l_)/.test(name)?' left':/(_r$|^r_)/.test(name)?' right':''
      if(j>0&&a[2]<1&&points[j]?.[2]<1){
        const from=points[j],d='M'+pt(from)+'L'+pt(a)
        const selectedBone=end===name&&names[j]===chosen
        if(edit&&Math.hypot(from[0]-a[0],from[1]-a[1])>1){
          bones.push({start:names[j],end:name})
          links+=path(d,'bone-hit','data-start="'+esc(names[j])+'" data-bone="'+esc(name)+'"')
          if(selectedBone)picked=visible([(a[0]+from[0])/2,(a[1]+from[1])/2,0],cell?.[0],cell?.[1])
        }
        links+=path(d,'bone'+cls+(digit||!main(name)?' digit':'')+(selectedBone?' selected':''))
      }
      if(!visible(a,cell?.[0],cell?.[1]))continue
      const small=digit||!main(name)
      const radius=(active?5.5:small?2.4:4.5)*(settings?.joints??100)/100
      const hit=small&&!active?4:9
      if(edit)targets.push({name,a,radius:hit})
      const title=labels.get(name)||name
      const dot=(edit?circle(a[0],a[1],hit,'joint-hit','',title):'')+circle(a[0],a[1],radius,'joint'+(active?' selected':cls),attr,title)
      if(active){
        picked=true;selected=dot
        if(!edit&&project===point)selected+=label(a[0],a[1]-25,name.replaceAll('_',' '),'active')
      }else dots+=dot
    }
    const controls=layer?.draw(edit&&picked&&showControls,targets,labels.get(chosen),bones)||''
    const style=settings?' opacity="'+settings.opacity/100+'" style="--bone-scale:'+settings.width/100+'"':''
    return '<g class="rig"'+style+'>'+links+controls+dots+selected+'</g>'
  }
  function bodyRegions(){
    if(ctx.tab!=='Body'||ctx.sub!=='Blend'||ctx.bodyMarkers===false||!ctx.library||!ctx.pickRegion)return ''
    const m=ctx.stage.model
    const selected=ctx.s.layers.at(-1)
    const current=selected&&!selected.sealed?selected.region:'Whole'
    let out='',focus=''
    for(const [name,i] of Object.entries(ctx.library.landmarks||{})){
      if(i<0)continue
      const a=point(m.positions,i)
      if(!visible(a))continue
      const active=current===name
      p.fromArray(m.positions,3*i)
      cam.copy(ctx.stage.camera.position).sub(position)
      facing.copy(cam).sub(p).normalize()
      if(!active&&normal.fromArray(m.normals,3*i).dot(facing)<-.3)continue
      const attrs='data-body-region="'+esc(name)+'"'
      const dot=circle(a[0],a[1],(active?6:4.8)*(ctx.markerSize||1),'head-point'+(active?' chosen':''),attrs,regionName(name))
      if(active)focus=dot+label(a[0],a[1]-25,regionName(name),'active')
      else out+=dot
    }
    return out+focus
  }
  function head(){
    if(ctx.tab!=='Face')return ''
    const m=ctx.model,b=ctx.body
    if((ctx.sub==='Shape'||ctx.sub==='Precision')&&!ctx.comparing){
      const project=id=>point(m.positions,id)
      const balance=ctx.balance?.active?ctx.balance.overlay((id,p)=>point(p??ctx.stage.model.positions,id),ctx.stage.model.positions):''
      if(!ctx.precision)return balance
      const j=b.jointNames.indexOf('head')
      const center=new T.Vector3().fromArray(m.joints,3*j).add(position)
      center.y+=.052;center.z+=.024
      const camera=ctx.stage.camera,ndc=center.clone().project(camera)
      const unit=ndc.clone();unit.y+=2/height
      const px=.001/unit.unproject(camera).distanceTo(center)
      const photo=photoGuide(ctx,[(ndc.x+1)*width/2,(1-ndc.y)*height/2],px)
      if(ctx.sub==='Precision'&&ctx.precision.mode==='Smooth'&&ctx.adding&&brushCursor){
        const [x,y]=brushCursor
        const brush=ctx.precision.brush
        const paused=dragging&&brushVertex==null
        const cls=(paused?' paused':dragging?' working':'')+(brush.mode==='Restore'?' restore':'')
        // At a close perspective zoom, the skin can be well in front of
        // the head pivot. Project the ring at the actual surface depth.
        const depth=camera.isPerspectiveCamera&&brushVertex!=null?
          -p.fromArray(ctx.stage.model.positions,3*brushVertex).add(position).applyMatrix4(camera.matrixWorldInverse).z:0
        brushRadius=brush.radius*(depth>0?.0005*height*camera.projectionMatrix.elements[5]/depth:px)
        return photo+balance+circle(x,y,brushRadius,'precision-radius face-brush'+cls)+
          (paused?label(x,y-brushRadius-17,'Move onto editable skin'):'')
      }
      const front=id=>{
        p.fromArray(m.positions,3*id)
        facing.copy(camera.position).sub(position).sub(p).normalize()
        return normal.fromArray(m.normals,3*id).dot(facing)>-.18
      }
      return photo+balance+(ctx.sub==='Precision'&&ctx.precision.mode==='Points'?pointGuides(ctx,project,front,px):'')
    }
    if(ctx.sub==='Measure'){
      const g=b.head.measure(m).find(x=>x.id===ctx.gauge)
      if(!g)return ''
      const a=point(m.positions,g.a),z=point(m.positions,g.b)
      return path('M'+pt(a)+'L'+pt(z),'gauge')+circle(...a.slice(0,2),4,'gauge-tip')+circle(...z.slice(0,2),4,'gauge-tip')+label((a[0]+z[0])/2,(a[1]+z[1])/2-26,fmt(g.value,2)+' mm','active')
    }
    if(!ctx.markers||!['Sculpt','Transform','Blend'].includes(ctx.sub))return ''
    const markers=ctx.markerList()
    const sculpt=ctx.sub==='Sculpt'
    cam.copy(ctx.stage.camera.position).sub(position)
    let out='',selected=''
    for(const mark of markers){
      const {id,vertex,mirror}=mark
      landmarkPosition(p,m.positions,mark)
      const a=pos(p.x,p.y,p.z)
      if(!visible(a))continue
      normal.fromArray(m.normals,3*vertex)
      facing.copy(cam).sub(p).normalize()
      const active=id===ctx.marker,paired=ctx.s.head.symmetry&&mirror===ctx.marker
      if(!active&&(normal.dot(facing)<-.04||dragging&&ctx.s.head.hideDuringDrag!==false))continue
      const pinned=ctx.s.head.pins.includes(id)
      const cls='head-point'+(active?' chosen':paired?' paired':'')+(pinned?' pinned':'')+(sculpt?' sculpt':'')
      const attr='data-mark="'+esc(id)+'"'
      const dot=circle(a[0],a[1],(active?6:sculpt?3.25:5)*clamp(ctx.s.head.markerSize??1,0,5),cls,attr,mark.label)
      if(active){
        const widget=handles(ctx,mark,width,height,dragKey)
        const distance=widget?(ctx.faceTool==='rotate'?128:ctx.faceTool==='scale'?34:110):27
        selected=(widget&&ctx.faceTool==='scale'?widget:widget+dot)+label(a[0],a[1]-distance,mark.label,'active')
      }
      else out+=dot
    }
    return out+selected
  }
  function digitMeasure(){
    let lines='',labels=''
    for(const row of digitSamples(ctx)){
      const points=row.points.map(p=>pos(...p))
      if(!points.some(p=>visible(p)))continue
      const last=points.at(-1)
      const x=points.reduce((sum,p)=>sum+p[0],0)/points.length
      const y=Math.min(...points.map(p=>p[1]))
      lines+=path('M'+points.map(pt).join('L'),'digit-path '+row.side)
      for(const p of points)lines+=circle(p[0],p[1],p===last?4:3,'digit-sample')
      const title=row.side[0].toUpperCase()+' · '+fmt(row.mm,2)+' mm'
      labels+=label(x,y-25,title,'active')
    }
    return lines+labels
  }
  function paint(){
    if(!canBrush()){
      brushCursor=null
      cancelBrush?.()
    }
    pick.refresh()
    if(ctx.dom.references.active||ctx.fullImage||!posing(ctx)||ctx.poseBones===false)pose.draw(false)
    if(!ctx.stage?.model||!ctx.model)return
    if(ctx.dom.references.active)return ctx.dom.references.paintRig()
    width=svg.clientWidth;height=svg.clientHeight;position=ctx.stage.figure.group.position
    svg.innerHTML=ctx.fullImage||blocksRigEdit(ctx.s,ctx.tab,ctx.sub)?'':ruler()+tapes()+skeleton()+bodyRegions()+head()+digitMeasure()+wheel
    root.classList.toggle('adding',ctx.tab==='Face'&&['Sculpt','Precision'].includes(ctx.sub)&&ctx.adding)
  }
  function blendDrag(event,region=null){
    const both=event.shiftKey&&(event.ctrlKey||event.metaKey)
    const drag=both?pairedDrag(ctx,ctx.blendDrag?.keys):region?regionDrag(ctx,region):ctx.blendDrag
    if(!drag)return
    const orbit=ctx.stage.orbit,enabled=orbit.enabled
    const rect=root.getBoundingClientRect()
    const x=event.clientX-rect.left,y=event.clientY-rect.top
    const radius=ctx.tab==='Face'?clamp(ctx.s.head.markerSize??1,.01,5):ctx.markerSize||1
    const r=83*radius
    let updated=false
    const move=e=>{
      if(e.pointerId!==event.pointerId)return
      const dx=(e.clientX-event.clientX)/r,dy=(e.clientY-event.clientY)/r
      const length=Math.hypot(dx,dy)
      if(!updated&&length*r<3)return
      updated=true
      const w=ctx.body.native.blendWeights(dx,dy,radius)
      const d=Math.max(1,length)
      wheel=circle(x,y,r,'blend-orbit')+path('M'+pt([x,y])+'L'+pt([x+r*dx/d,y+r*dy/d]),'gauge')
      for(let i=0;i<drag.labels.length;i++){
        const a=i*Math.PI*2/3
        wheel+=label(x-r*Math.sin(a),y-r*Math.cos(a),drag.labels[i]+' '+Math.round(w[i]*100)+'%',w[i]>.01?'active':'')
      }
      wheel+=circle(x+r*dx/d,y+r*dy/d,6,'gauge-tip')
      drag.apply(w,'drag')
    }
    const end=e=>{
      if(e.pointerId!=null&&e.pointerId!==event.pointerId)return
      if(e.type==='keydown'){
        if(e.key!=='Escape')return
        e.preventDefault();e.stopImmediatePropagation()
      }
      window.removeEventListener('pointermove',move)
      window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end)
      window.removeEventListener('blur',end);window.removeEventListener('keydown',end,true)
      orbit.enabled=enabled;dragging=false;wheel=''
      if(e.type!=='pointerup')drag.cancel?.()
      else if(updated)drag.apply(drag.read(),'end')
      else if(region&&!both)ctx.pickRegion?.(region)
      paint()
    }
    dragging=true;orbit.enabled=false
    window.addEventListener('pointermove',move);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end)
    window.addEventListener('blur',end);window.addEventListener('keydown',end,true)
  }
  function markerDrag(event){
    if(event.button!==0)return
    if(event.target.dataset.poseHandle||event.target.dataset.bone||event.target.dataset.joint||event.target.classList.contains('joint-hit'))return pose.pointerDown(event)
    // A zero point offset is a pin. Reapplying an initial transform can
    // also mirror an asymmetric partner. Restore the entire press state.
    const fidelity=ctx.s.look.faceFidelity===true
    const restore=s=>{s.head=structuredClone(ctx.pending.s.head)}
    const returned=e=>{
      if(!fidelity||e.clientX!==event.clientX||e.clientY!==event.clientY)return false
      if(ctx.pending)ctx.edit(restore,'drag')
      return true
    }
    if(event.target.dataset.precision){
      event.preventDefault();event.stopPropagation()
      const vertex=+event.target.dataset.precision
      selectPoint(ctx,vertex)
      ctx.panel(true);paint()
      const start=offset(ctx,vertex).slice()
      const delta=screenMove(ctx,{vertex},root,event,1)
      const orbit=ctx.stage.orbit
      const enabled=orbit.enabled
      orbit.enabled=false;dragging=true
      const drag=e=>{
        if(e.pointerId!==event.pointerId||returned(e))return
        const d=delta(e)
        if(ctx.pending||Math.hypot(...d)>.025)movePoint(ctx,start,d)
      }
      const finish=e=>{
        if(e.pointerId!=null&&e.pointerId!==event.pointerId)return
        if(e.type==='keydown'){
          if(e.key!=='Escape')return
          e.preventDefault();e.stopImmediatePropagation()
        }
        window.removeEventListener('pointermove',drag)
        window.removeEventListener('pointerup',finish)
        window.removeEventListener('pointercancel',finish)
        window.removeEventListener('blur',finish)
        window.removeEventListener('keydown',finish,true)
        orbit.enabled=enabled;dragging=false
        if(ctx.pending)ctx.edit(fidelity&&e.type!=='pointerup'?restore:()=>{},'end')
      }
      window.addEventListener('pointermove',drag)
      window.addEventListener('pointerup',finish)
      window.addEventListener('pointercancel',finish)
      window.addEventListener('blur',finish)
      if(fidelity)window.addEventListener('keydown',finish,true)
      return
    }
    const region=event.target.dataset.bodyRegion
    if(region){
      event.preventDefault();event.stopPropagation()
      if(!ctx.loading)blendDrag(event,event.shiftKey?'Whole':region)
      return
    }
    const handle=event.target.dataset.handle
    const id=handle?ctx.marker:event.target.dataset.mark
    if(!id)return
    event.preventDefault();event.stopPropagation()
    const mark=ctx.markerList().find(x=>x.id===id)
    if(!mark||ctx.loading)return
    if(!handle&&(ctx.sub==='Blend'||ctx.sub==='Transform'&&ctx.faceTool&&ctx.faceTool!=='screen')&&pick.occluded(event,mark))return
    if(event.altKey&&ctx.sub==='Sculpt'){ctx.toggleMarkerPin(id);return}
    if(!(ctx.sub==='Blend'&&event.shiftKey&&(event.ctrlKey||event.metaKey)))ctx.selectMarker(event.shiftKey&&ctx.sub==='Blend'?'global':id,false)
    if(ctx.sub==='Blend'){blendDrag(event);return}
    const sculpt=ctx.sub==='Sculpt'
    if(!sculpt&&ctx.faceTool&&ctx.faceTool!=='screen'&&!handle)return
    const h=ctx.s.head
    const vector=[...(sculpt?readStroke(h,id):ctx.body.head.transformInfo(h,id)?.translation||[0,0,0])]
    const {orbit}=ctx.stage
    const screen=screenMove(ctx,mark,root,event)
    const axis=handle?handleDrag(ctx,root,mark,event,handle):null
    dragKey=handle
    const enabled=orbit.enabled
    let edited=false
    dragging=true;orbit.enabled=false
    if(dragKey)paint()
    const move=e=>{
      if(e.pointerId!==event.pointerId||returned(e))return
      if(axis){edited=!!axis(e)||edited;return}
      const d=screen(e)
      if(!edited&&Math.hypot(...d)<.025)return
      edited=true
      const next=vector.map((a,i)=>sculpt?clamp(a+d[i],...ctx.markerLimits(mark,'translation',i)):a+d[i])
      ctx.edit(s=>ctx.setMarker(s,mark,'translation',next,true),'drag')
    }
    const end=e=>{
      if(e.pointerId!=null&&e.pointerId!==event.pointerId)return
      if(e.type==='keydown'){
        if(e.key!=='Escape')return
        e.preventDefault();e.stopImmediatePropagation()
      }
      window.removeEventListener('pointermove',move)
      window.removeEventListener('pointerup',end)
      window.removeEventListener('pointercancel',end)
      window.removeEventListener('blur',end);window.removeEventListener('keydown',end,true)
      orbit.enabled=enabled;dragging=false;dragKey=undefined
      if(edited&&e.type!=='pointerup'&&ctx.pending){
        // Undo entries share the press state. Live edits need their own copy.
        ctx.s.head=structuredClone(ctx.pending.s.head);ctx.pending=null
        ctx.draw();ctx.panel(true);ctx.repaint()
      }
      else if(edited)ctx.edit(()=>{},'end',{panel:!sculpt})
      else paint()
    }
    window.addEventListener('pointermove',move);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end)
    window.addEventListener('blur',end);window.addEventListener('keydown',end,true)
  }
  svg.addEventListener('pointerdown',markerDrag)
  function canBrush(){
    return ctx.adding&&ctx.tab==='Face'&&ctx.sub==='Precision'&&ctx.precision?.mode==='Smooth'&&
      !ctx.loading&&!ctx.fullImage&&!ctx.comparing&&!ctx.dom.references.active&&!blocksRigEdit(ctx.s,ctx.tab,ctx.sub)
  }
  function brushPick(x,y,r=root.getBoundingClientRect()){
    return pickFaceVertex(ctx,{x:2*(x-r.left)/r.width-1,y:1-2*(y-r.top)/r.height})
  }
  function brushHover(event){
    if(!canBrush()||brushPointer!=null&&event.pointerId!==brushPointer)return
    const rect=root.getBoundingClientRect()
    brushCursor=event.type==='pointerleave'||!dragging&&(event.buttons||event.altKey)?null:[event.clientX-rect.left,event.clientY-rect.top]
    if(brushCursor&&!dragging)brushVertex=brushPick(event.clientX,event.clientY,rect)
    paint()
  }
  function faceVertex(event){
    const rect=root.getBoundingClientRect()
    rc.setFromCamera({x:2*(event.clientX-rect.left)/rect.width-1,y:1-2*(event.clientY-rect.top)/rect.height},ctx.stage.camera)
    const hit=rc.intersectObject(ctx.stage.figure.mesh,false)[0]
    if(!hit)return
    const weld=hit.object.geometry.userData.toWelded
    const candidates=[hit.face.a,hit.face.b,hit.face.c].map(i=>weld?weld[i]:i).filter(i=>i<24049)
    if(!candidates.length)return
    const distance=i=>p.fromArray(ctx.model.positions,3*i).add(position).distanceToSquared(hit.point)
    return candidates.sort((a,b)=>distance(a)-distance(b))[0]
  }
  function brushDrag(event){
    if(ctx.pending)return
    const notify=(message,error)=>{brushMessage=message;ctx.notify(message,error)}
    if(!ctx.body.head.picker)return notify('The face brush is still loading.')
    ctx.eyes.set('off')
    const brush=ctx.precision.brush,{mode}=brush,local=mode==='Smooth'||mode==='Restore'
    let stroke,vertex
    try{
      vertex=brushPick(event.clientX,event.clientY)
      if(vertex==null)return notify('Choose a spot on the face.')
      stroke=local?createFaceRelax(ctx,brush):{
        canDab:id=>ctx.body.head.canDetail(id)&&smoothZone(ctx.body.anchor,id),
        dab:smoothingStroke(ctx.body,ctx.s.head.smoothing,brush)
      }
      if(!stroke.canDab(vertex))return notify(local?
        'Choose exposed facial skin, away from the eyelid or lip opening.':'Brush the cheeks, chin or forehead.')
    }catch(error){return notify(error.message,true)}
    dragging=true;brushPointer=event.pointerId;brushVertex=vertex;brushHover(event)
    cancelBrush=trackFaceBrush(ctx,event,{
      vertex,stroke,local,notify,pick:brushPick,spacing:Math.max(2,brushRadius*.32),
      write:(s,result)=>{
        if(ctx.dom.toast.textContent===brushMessage)ctx.dom.toast.classList.remove('show')
        brushMessage=undefined
        if(local)applyFaceRelax(s,result)
        else (s.head.smoothing??={}).paint=result
      },
      active:()=>canBrush()&&ctx.precision.brush.mode===mode,
      cursor:id=>{
        const redraw=(brushVertex==null)!==(id==null)
        brushVertex=id
        if(redraw)paint()
      },
      done:cancel=>{
        dragging=false;brushPointer=cancelBrush=null
        if(cancel||event.pointerType==='touch')brushCursor=null
      }
    })
  }
  function add(event){
    if(!ctx.adding||ctx.tab!=='Face'||ctx.sub!=='Precision'||dragging||event.button!==0||event.target.tagName!=='CANVAS')return
    if(ctx.loading||ctx.fullImage||ctx.comparing||ctx.dom.references.active||blocksRigEdit(ctx.s,ctx.tab,ctx.sub))return
    const brush=ctx.precision.mode==='Smooth'
    if(brush&&(event.altKey||event.isPrimary===false))return
    event.preventDefault();event.stopPropagation()
    if(brush)return brushDrag(event)
    const vertex=faceVertex(event)
    if(vertex==null)return
    if(!ctx.body.head.canDetail(vertex))return ctx.notify('Choose a point on the editable face.')
    return addPoint(ctx,vertex)
  }
  root.addEventListener('pointerdown',add,true)
  root.addEventListener('pointermove',brushHover)
  root.addEventListener('pointerleave',brushHover)
  return {paint,skeleton,pose,hover(id,redraw=true){hover=id;if(redraw)paint()},dispose(){
    cancelBrush?.()
    clearCursor();pick.dispose();pose.dispose();svg.remove();root.removeEventListener('pointerdown',add,true)
    root.removeEventListener('pointermove',brushHover);root.removeEventListener('pointerleave',brushHover)
  }}
}
