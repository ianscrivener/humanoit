import {scanPoint} from '../conform/custom/anchors.js'
import {projectScanPoint} from '../conform/custom/camera.js'
import {moveCurve,curveLabel,markId,markKey,markType,viewPoints,viewCamera,viewportRect,indexedMarks,targetPixel} from '../conform/viewpoints.js'
import {attr,div,clamp} from './ui.js'
import {lockedView} from './custom-views.js'

const node=(tag,attrs)=>attr(document.createElementNS('http://www.w3.org/2000/svg',tag),attrs)
export function cameraGuides(b,s,box,svg,hooks){
  const edge=div('scan-lock-frame')
  svg.before(edge)
  let last=null,locked=null,rect=null,drag=null
  function prepare(w,h,renderer){
    const view=lockedView(s)
    edge.hidden=!view
    if(view!==last){
      last=view
      locked=view?viewCamera(view):null
      drag=null
    }
    if(!view){
      rect=null;renderer.setViewport(0,0,w,h);return null
    }
    rect=viewportRect(view,w,h)
    const {x,y,width,height}=rect
    Object.assign(edge.style,{left:x+'px',top:y+'px',width:width+'px',height:height+'px'})
    renderer.setViewport(x,y,width,height)
    return locked
  }
  function labels(guide,data){
    const view=lockedView(s)
    if(!view||!rect||!guide||s.pointSize<=0)return
    const frag=document.createDocumentFragment(),map=indexedMarks(view)
    const pixel=([x,y])=>[rect.x+x*rect.s,rect.y+y*rect.s]
    const curves=view.curves||[]
    for(let i=0;i<curves.length;i++){
      const c=drag?.ci===i?drag.current:curves[i],active=i===s.cameraCurve
      const shape=c.points.map(p=>pixel(p))
      const line=node('polyline',{'data-contour':i,class:'scan-contour'+(active?' selected':''),opacity:c.confidence>0?1:.3,
        points:shape.map(xy=>xy.join(',')).join(' ')})
      const title=node('title',{});title.textContent=curveLabel(c.name);line.append(title)
      frag.append(line)
      if(active)shape.forEach(([cx,cy],j)=>{
        frag.append(node('circle',{'data-contour':i,'data-vertex':j,class:'scan-knot',cx,cy,r:(j%3===0?3.3:2.3)*s.pointSize}))
      })
    }
    const current=markKey(s.cameraPoint,s.cameraMark)
    const layers=new Map()
    const points=type=>{
      if(!layers.has(type))layers.set(type,viewPoints(b,type,data.variant,data.variant!=='body'||!!data.head))
      return layers.get(type)
    }
    const markers=new Map()
    for(const m of map.values())markers.set(markId(m),[markType(m),m.index])
    if(s.showAll)for(const p of points(s.cameraPoint))markers.set(markKey(s.cameraPoint,p.index),[s.cameraPoint,p.index])
    markers.delete(current);markers.set(current,[s.cameraPoint,s.cameraMark])
    const {alignment:a}=data
    for(const [id,[type,index]] of markers){
      const p=points(type).find(k=>k.index===index)
      if(!p)continue
      const active=id===current,m=map.get(id)
      const q=3*index
      let xyz
      if(type==='joint'){
        const joints=s.fit?.posedJointsCm
        xyz=joints&&s.mode!=='aligned'?joints.subarray(q,q+3):
          [0,1,2].map(k=>b.jointBase[q+k]*a.scale+a.translationCm[k])
      }else xyz=scanPoint(guide,index,p.anchor)
      const projected=projectScanPoint(view,xyz)
      if(!projected)continue
      const [x,y]=pixel(projected.position)
      const pos=drag?.id===id?drag.xy:m?targetPixel(view,m):null
      const dot=(cx,cy,r,cls)=>{
        const circle=node('circle',{cx,cy,r:r*s.pointSize,class:cls,'data-image-key':id})
        const title=node('title',{});title.textContent=p.label
        circle.append(title);frag.append(circle)
      }
      if(pos){
        const [x2,y2]=pixel(pos)
        if(s.lines)frag.append(node('line',{x1:x,y1:y,x2,y2,stroke:s.pinColor,'stroke-width':active?1.8:1.15}))
        dot(x2,y2,active?5.5:3.8,'scan-pin')
      }
      if(active){
        const text=node('text',{x:clamp(x+10,rect.x+6,rect.x+rect.width-135),y:clamp(y-12,rect.y+20,rect.y+rect.height-6),class:'scan-label'})
        text.textContent=p.label;frag.append(text)
      }
      if(!pos||active)dot(x,y,active?7:3,active?'scan-dot active':'scan-muted')
    }
    svg.style.setProperty('--scan-dot',s.markerColor)
    svg.style.setProperty('--scan-pin',s.pinColor)
    svg.append(frag)
  }
  function cursor(e,clip){
    const el=box.getBoundingClientRect()
    const x=(e.clientX-el.left-rect.x)/rect.s,y=(e.clientY-el.top-rect.y)/rect.s
    if(!clip&&(x<0||y<0||x>last.width||y>last.height))return null
    return [clamp(x,0,last.width),clamp(y,0,last.height)]
  }
  function down(e){
    if(!lockedView(s)||!rect||s.busy||e.button!==0)return
    const id=e.target.getAttribute('data-image-key'),xy=cursor(e)
    const path=e.target.getAttribute('data-contour')
    if(path!=null&&xy){
      const ci=+path,j=e.target.getAttribute('data-vertex')
      e.preventDefault();e.stopPropagation()
      if(j==null){hooks.curve(ci);return}
      drag={ci,j:+j,pointer:e.pointerId,current:last.curves[ci]}
      box.setPointerCapture(e.pointerId);return
    }
    if(!xy||(!id&&e.target.nodeName!=='CANVAS'))return
    e.preventDefault();e.stopPropagation()
    const [type,index]=id?id.split('/'):[s.cameraPoint,s.cameraMark]
    if(id)hooks.select2d(type,+index)
    if(id&&!e.target.classList.contains('scan-pin'))return
    drag={pointer:e.pointerId,id:markKey(type,index),type,index:+index,xy}
    box.setPointerCapture(e.pointerId);hooks.invalidate()
  }
  function move(e){
    if(drag?.pointer!==e.pointerId)return
    if(drag.ci!=null)drag.current=moveCurve(last,last.curves[drag.ci],drag.j,cursor(e,true),e.shiftKey?1:4)
    else drag.xy=cursor(e,true)
    hooks.invalidate()
  }
  function up(e){
    if(drag?.pointer!==e.pointerId)return
    if(e.type==='pointerup'){
      if(drag.ci!=null)hooks.curve(drag.ci,drag.current)
      else hooks.put2d(drag.type,drag.index,cursor(e,true))
    }
    drag=null;hooks.invalidate()
  }
  return {prepare,labels,down,move,up}
}
