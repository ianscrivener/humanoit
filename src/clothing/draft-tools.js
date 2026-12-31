// The draft uses millimetres with positive Y pointing down. Keep the curve,
// its grading marks and interior pins together under each 2D transformation.
import {edgeLength, sampleEdge} from './pattern.js'

export function panelBounds(panel) {
  let x=Infinity,y=Infinity,u=-Infinity,v=-Infinity
  const include=(a,b)=>{x=Math.min(x,a);y=Math.min(y,b);u=Math.max(u,a);v=Math.max(v,b)}
  panel.points.forEach((p,i)=>{
    include(p.x,p.y)
    if(p.cx==null)return
    const q=panel.points[(i+1)%panel.points.length]
    for(const t of [(p.x-p.cx)/(p.x-2*p.cx+q.x),(p.y-p.cy)/(p.y-2*p.cy+q.y)]){
      if(t>0&&t<1){const pt=sampleEdge(panel,i,t);include(pt.x,pt.y)}
    }
  })
  return {x,y,w:u-x,h:v-y}
}

export function transformPanel(panel,pins,{x=0,y=0,dx=0,dy=0,sx=1,sy=1}) {
  const tx=a=>x+dx+(a-x)*sx,ty=a=>y+dy+(a-y)*sy
  if(panel.layout)panel.layout={x:tx(panel.layout.x),y:ty(panel.layout.y)}
  for(const p of panel.points) {
    p.x=tx(p.x);p.y=ty(p.y)
    if(p.cx!=null){p.cx=tx(p.cx);p.cy=ty(p.cy)}
  }
  for(const p of pins||[])if(p.panel===panel.id){p.x=tx(p.x);p.y=ty(p.y)}
}

// Nearest parameter for both line and quadratic edges. Bracket on the whole
// curve first, since the closest point is not always in the middle basin.
export function edgeParameter(panel,i,mouse) {
  const a=panel.points[i],b=panel.points[(i+1)%panel.points.length]
  if(a.cx==null){
    const dx=b.x-a.x,dy=b.y-a.y
    return Math.max(0,Math.min(1,((mouse.x-a.x)*dx+(mouse.y-a.y)*dy)/(dx*dx+dy*dy||1)))
  }
  const dist=t=>{
    const p=sampleEdge(panel,i,t)
    return (p.x-mouse.x)**2+(p.y-mouse.y)**2
  }
  let t=0,best=dist(0)
  for(let j=1;j<=32;j++){
    const d=dist(j/32)
    if(d<best){best=d;t=j/32}
  }
  let lo=Math.max(t-1/32,0),hi=Math.min(t+1/32,1)
  for(let j=0;j<30;j++){
    const left=(2*lo+hi)/3,right=(lo+2*hi)/3
    if(dist(left)<dist(right))hi=right
    else lo=left
  }
  return dist((lo+hi)/2)<best?(lo+hi)/2:t
}

// Scale the selected segment about its start to preserve the curvature ratio.
export function setLength(panel,index,length) {
  const a=panel.points[index],b=panel.points[(index+1)%panel.points.length]
  const scale=length/edgeLength(panel,index)
  if(!Number.isFinite(scale)||scale<=0)throw Error('Choose a positive length.')
  b.x=a.x+(b.x-a.x)*scale;b.y=a.y+(b.y-a.y)*scale
  if(a.cx!=null){a.cx=a.x+(a.cx-a.x)*scale;a.cy=a.y+(a.cy-a.y)*scale}
}

export function seamLength(panel,span) {
  const {edge,start,end}=span
  return edgeLength(panel,edge,start,end)
}

export function nextPanelId(pattern,base='panel') {
  let i=1
  const ids=new Set(pattern.panels.map(p=>p.id))
  while(ids.has(base+'-'+i))i++
  return base+'-'+i
}

export function dropPanel(pattern,id) {
  if(pattern.panels.length<2)throw Error('A garment needs at least one panel.')
  pattern.panels=pattern.panels.filter(p=>p.id!==id)
  pattern.seams=pattern.seams.filter(s=>s.a.panel!==id&&s.b.panel!==id)
  pattern.pins=(pattern.pins||[]).filter(p=>p.panel!==id)
  if(pattern.buttons)pattern.buttons=pattern.buttons.filter(b=>b.panel!==id)
  if(pattern.tacks)pattern.tacks=pattern.tacks.filter(t=>t.a.panel!==id&&t.b.panel!==id)
}

// Compare endpoint directions in the shared anatomical frame. A 2D layout
// translation must never reverse a seam, so compare vectors, not positions.
export function reversedSeam(a,i,b,j) {
  const start=a.points[i],end=a.points[(i+1)%a.points.length]
  const other=b.points[j],last=b.points[(j+1)%b.points.length]
  return (end.x-start.x)*(last.x-other.x)+(end.y-start.y)*(last.y-other.y)<0
}
