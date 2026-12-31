// Pattern coordinates are millimetres in the drafting plane (+y down). An
// outgoing edge owns its quadratic control, elastic and pinned-edge settings.
// Sewing references parametric spans, never indices in the simulation mesh.
import {armPanel} from './pattern-sleeve.js'
import {trouserSettings} from './trousers.js'
import {shirtSettings} from './shirt-settings.js'
import {copyButtons,validateButtons} from './pattern-buttons.js'
import {attachmentPoints,copyTacks,validateTacks} from './pattern-tacks.js'
export {meshPattern} from './pattern-mesh.js'
export {updateAnchors,waistHeight} from './pattern-fit.js'

const clamp=(n,a,b)=>Math.min(b,Math.max(a,n))
const num=(n,def=0,a=-50000,b=50000)=>Number.isFinite(n)?clamp(n,a,b):def
const kinds=['skirt','shirt','dress','custom']
const mix=(a,b,t)=>a+(b-a)*t
const lerp=(a,b,t)=>({x:mix(a.x,b.x,t),y:mix(a.y,b.y,t)})
const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y)
const control=p=>Number.isFinite(p.cx)&&Number.isFinite(p.cy)
const validId=id=>typeof id==='string'&&id.length&&id.length<=80&&!(id in Object.prototype)&&!['whole','prototype'].includes(id)
const point=(x,y,cx,cy)=>cx==null?{x,y}:{x,y,cx,cy}
const elastic=()=>({enabled:true,ratio:.95,strength:.7})

export function createPattern(kind='skirt'){
  if(!kinds.includes(kind))kind='skirt'
  const skirt=kind==='skirt',custom=kind==='custom',dress=kind==='dress'
  const pattern={kind,panels:[],seams:[],pins:[],spacing:dress?34:30}
  for(const id of custom?['front']:['front','back']){
    const front=id==='front',x=365,y=front?30:dress?1055:660
    const p=(a,b,c,d)=>point(x+a,y+b,c==null?null:x+c,y+d)
    const points=skirt?[
      {...p(-180,0),pin:true,elastic:elastic()},p(180,0,243,74),p(250,195),
      p(331,488,0,524),p(-331,488),p(-250,195,-243,74)
    ]:custom?[{...p(-150,0),pin:true},p(150,0),p(150,320),p(-150,320)]:[
      {...p(-142,18),pin:true},p(-79,0,0,front?160:108),{...p(79,0),pin:true},
      p(142,18,124,147),p(225,198,215,275),p(184,363,235,430),
      ...(dress?[p(254,555),p(342,905,0,938),p(-342,905),p(-254,555,-235,430)]:[p(235,519,0,543),p(-235,519,-235,430)]),
      p(-184,363,-215,275),p(-225,198,-124,147)
    ]
    pattern.panels.push({id,name:front?'Front':'Back',placement:id,grain:0,points})
  }
  // Back stays in anatomical x, as seen through the front. Both contours
  // therefore use the same edge direction even though their normals oppose.
  if(!custom)for(const edge of skirt?[1,2,4,5]:dress?[0,2,4,5,6,8,9,10]:[0,2,4,5,7,8]){
    const span=panel=>({panel,edge,start:0,end:1})
    pattern.seams.push({a:span('front'),b:span('back')})
  }
  return pattern
}

export function sampleEdge(panel,edge,t){
  const points=panel.points,a=points[edge],b=points[(edge+1)%points.length]
  if(!control(a))return lerp(a,b,t)
  const s=1-t
  return {x:s*s*a.x+2*t*s*a.cx+t*t*b.x,y:s*s*a.y+2*t*s*a.cy+t*t*b.y}
}

export function edgeLength(panel,edge,start=0,end=1){
  let p=sampleEdge(panel,edge,start),sum=0
  const n=control(panel.points[edge])?32:1
  for(let i=1;i<=n;i++){
    const q=sampleEdge(panel,edge,mix(start,end,i/n))
    sum+=distance(p,q);p=q
  }
  return sum
}

// A missing override continues to track the garment setting after edits.
export function panelSpacing(pattern,panel){
  return panel.spacing??clamp(pattern.spacing||30,5,100)
}

// Join both ends and sample at the higher of the two requested densities.
// Dividing before comparing matters for unequal lengths (gathers or ease).
export function seamIntervals(pattern,seam,a,b){
  const count=(panel,s)=>edgeLength(panel,s.edge,s.start,s.end)/panelSpacing(pattern,panel)
  return Math.max(1,Math.round(Math.max(count(a,seam.a),count(b,seam.b))))
}

// Equal distances along a directed curve give even gathers. Use the same
// conversion to split the opposite side at the corresponding stitch.
export function arcSamples(panel,{edge,start=0,end=1}){
  if(!control(panel.points[edge]))return null
  const arc=[0]
  let p=sampleEdge(panel,edge,start)
  for(let k=1;k<=64;k++){
    const q=sampleEdge(panel,edge,mix(start,end,k/64))
    arc.push(arc.at(-1)+distance(p,q))
    p=q
  }
  return {
    fraction(t){
      const i=Math.min(63,Math.floor(t*64))
      return mix(arc[i],arc[i+1],t*64-i)/arc[64]
    },
    at(f){
      const d=f*arc[64]
      let i=1
      while(i<64&&arc[i]<d)i++
      return (i-1+(d-arc[i-1])/(arc[i]-arc[i-1]||1))/64
    }
  }
}

export function outline(panel,steps=10){
  const path=[]
  panel.points.forEach((p,i)=>{
    const n=control(p)?steps:1
    for(let j=0;j<n;j++)path.push(sampleEdge(panel,i,j/n))
  })
  return path
}
// A mark can lie exactly on the quadratic, between any two preview samples.
// Subdivide only the branches that can intersect the ray or touch the mark.
export function insidePanel(panel,p,includeBoundary=false){
  const epsilon=1e-5
  let inside=false,boundary=false
  function segment(a,b,c){
    if(boundary)return
    if(c){
      if(p.y<Math.min(a.y,b.y,c.y)-epsilon||p.y>Math.max(a.y,b.y,c.y)+epsilon||
        p.x>Math.max(a.x,b.x,c.x)+epsilon)return
      if(p.x<Math.min(a.x,b.x,c.x)-epsilon){
        if((a.y>p.y)!==(b.y>p.y))inside=!inside
        return
      }
      const chord=lerp(a,b,.5)
      if(distance(chord,c)>epsilon){
        const mid=lerp(chord,c,.5)
        segment(a,mid,lerp(a,c,.5))
        segment(mid,b,lerp(c,b,.5))
        return
      }
    }
    const dx=b.x-a.x,dy=b.y-a.y
    if(includeBoundary){
      const t=clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1),0,1)
      if(distance(p,lerp(a,b,t))<epsilon){boundary=true;return}
    }
    if((a.y>p.y)!==(b.y>p.y)&&p.x<a.x+dx*(p.y-a.y)/dy)inside=!inside
  }
  const {points}=panel
  for(let i=0;i<points.length&&!boundary;i++){
    const a=points[i]
    segment(a,points[(i+1)%points.length],control(a)?{x:a.cx,y:a.cy}:null)
  }
  return boundary||inside
}
// Millimetres from a point to the closest edge of the outline.
function outlineDistance(panel,p){
  const path=outline(panel)
  return Math.min(...path.map((a,i)=>{
    const b=path[(i+1)%path.length],dx=b.x-a.x,dy=b.y-a.y
    return distance(p,lerp(a,b,clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1),0,1)))
  }))
}
const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)
function crosses(a,b,c,d){
  if(Math.min(a.x,b.x)>Math.max(c.x,d.x)||Math.min(c.x,d.x)>Math.max(a.x,b.x)||
    Math.min(a.y,b.y)>Math.max(c.y,d.y)||Math.min(c.y,d.y)>Math.max(a.y,b.y))return false
  return cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0
}
export function validatePattern(pattern){
  const bad=msg=>{throw new Error(msg)}
  if(!Array.isArray(pattern?.panels)||!pattern.panels.length||pattern.panels.length>64)bad('A pattern needs 1–64 panels.')
  const sizes=new Map()
  for(const panel of pattern.panels){
    if(!validId(panel?.id)||sizes.has(panel.id))bad('Each panel needs its own unique ID.')
    if(panel.spacing!==undefined&&(!Number.isFinite(panel.spacing)||panel.spacing<5||panel.spacing>100))
      bad('Panel particle distance must be 5–100 mm.')
    if(armPanel(panel)&&(pattern.kind==='skirt'||pattern.trousers))
      bad('Use a shirt, dress or custom pattern for arm placement.')
    const points=panel.points
    if(!Array.isArray(points)||points.length<3||points.length>256)bad('Use 3–256 points per panel.')
    const valid=n=>Number.isFinite(n)&&Math.abs(n)<=50000
    for(let i=0;i<points.length;i++){
      const p=points[i],q=points[(i+1)%points.length]
      if(!valid(p?.x)||!valid(p?.y)||((p.cx!=null||p.cy!=null)&&(!valid(p.cx)||!valid(p.cy))))bad('Invalid pattern coordinates.')
      if(!q||distance(p,q)<.1)bad('Separate adjacent points by at least 0.1 mm.')
    }
    sizes.set(panel.id,points.length)
    const path=outline(panel),n=path.length
    let area=0
    for(let i=0;i<n;i++){
      const a=path[i],b=path[(i+1)%n]
      area+=a.x*b.y-a.y*b.x
      for(let j=i+2;j<n-(i===0?1:0);j++){
        if(crosses(a,b,path[j],path[(j+1)%n]))bad('Panel outline crosses itself.')
      }
    }
    if(Math.abs(area)<2)bad('Panel area must be at least 1 mm².')
  }
  if(!Array.isArray(pattern.seams)||pattern.seams.length>1024)bad('Invalid seam list.')
  for(const seam of pattern.seams){
    for(const e of [seam?.a,seam?.b]){
      if(!sizes.has(e?.panel)||!Number.isInteger(e.edge)||e.edge<0||e.edge>=sizes.get(e.panel)||
          ![e.start??0,e.end??1].every(t=>Number.isFinite(t)&&t>=0&&t<=1)||Math.abs((e.start??0)-(e.end??1))<1e-6)bad('Seam span is missing or empty.')
    }
  }
  validateGathers(pattern)
  validateTacks(pattern,(panel,p)=>insidePanel(panel,p,true))
  validateButtons(pattern,(panel,p)=>insidePanel(panel,p,true))
  if(!Array.isArray(pattern.pins)||pattern.pins.length>4096||
    pattern.pins.some(p=>!sizes.has(p?.panel)||!Number.isFinite(p.x)||!Number.isFinite(p.y)))bad('Invalid pattern pin.')
  return true
}

// Density changes can invalidate a gather even when the garment is hidden
// and no mesh is built. This check needs just the affected seam lengths.
export function validateGathers(pattern){
  const bad=msg=>{throw new Error(msg)}
  for(const seam of pattern.seams){
    if(seam.ease!=null){
      const {side,count,reach,profile='soft',press=0}=seam.ease
      if(!['a','b'].includes(side)||!['soft','pleat'].includes(profile)||!Number.isInteger(count)||count<1||count>64||
        !Number.isFinite(reach)||reach<5||reach>500||!Number.isFinite(press)||press<0||press>100)bad('Invalid seam ease.')
      if(pattern.pleats)bad('Remove skirt block pleats before adding seam ease.')
      if(seam.strength===0)continue
      const full=seam[side],support=seam[side==='a'?'b':'a']
      const panel=s=>pattern.panels.find(p=>p.id===s.panel)
      const length=s=>edgeLength(panel(s),s.edge,s.start,s.end)
      const mm=length(full),step=panelSpacing(pattern,panel(full))
      if(full.panel===support.panel||mm<=length(support))bad('Gather the longer span onto a shorter span on another panel.')
      if(mm<4*count*step||reach<2*step)bad('Reduce spacing on the gathered panel. Allow four steps per fold and two across its reach.')
    }
  }
}

// Explicit allowlist keeps transient triangulation buffers out of saves.
export function normalizePattern(value,kind='skirt',strict=false){
  try{
    validatePattern(value)
    const panels=value.panels.map(p=>{
      const panel={id:p.id,name:String(p.name||p.id).slice(0,96),placement:armPanel(p)||p.placement==='back'?p.placement:'front',
        grain:num(p.grain,0,-360,360),points:p.points.map(q=>{
          const v=point(q.x,q.y,q.cx,q.cy)
          if(q.pin)v.pin=true
          if(q.elastic)v.elastic={enabled:!!q.elastic.enabled,ratio:num(q.elastic.ratio,.95,.1,2),strength:num(q.elastic.strength,.7,0,1)}
          return v
        })}
      for(const key of ['offsetX','offsetY','offsetZ','rotation'])if(Number.isFinite(p[key]))panel[key]=num(p[key],0,-5000,5000)
      if(p.layout)panel.layout={x:num(p.layout.x),y:num(p.layout.y)}
      if(p.spacing!==undefined)panel.spacing=p.spacing
      return panel
    })
    const span=e=>({panel:e.panel,edge:e.edge,start:e.start??0,end:e.end??1})
    const seams=value.seams.map(s=>{
      const seam={a:span(s.a),b:span(s.b)}
      if(s.strength!=null)seam.strength=num(s.strength,1,0,1)
      if(s.tear!=null)seam.tear=num(s.tear,1.5,1,10)
      if(s.ease){
        const {side,count,reach,profile='soft',press=0}=s.ease
        seam.ease={side,count,reach,profile,press}
      }
      return seam
    })
    const pattern={kind:kinds.includes(value.kind)?value.kind:kind,panels,seams,pins:value.pins.map(p=>({panel:p.panel,x:num(p.x),y:num(p.y)})),spacing:num(value.spacing,30,5,100)}
    if(pattern.kind==='custom'&&value.trousers)pattern.trousers=trouserSettings(value.trousers)
    if(pattern.kind==='custom'&&value.shirt)pattern.shirt=shirtSettings(value.shirt)
    if(value.tacks?.length)pattern.tacks=copyTacks(value.tacks)
    if(value.buttons?.length&&!value.pleats)pattern.buttons=copyButtons(value.buttons)
    if(pattern.kind==='skirt'&&value.block==='knife')pattern.block='knife'
    if(pattern.kind==='skirt'&&value.pleats){
      const p=value.pleats
      pattern.pleats={count:2*Math.round(num(p.count,16,8,32)/2),depth:num(p.depth,28,3,45),press:num(p.press,85,0,100),
        stitch:num(p.stitch,105,0,250),hem:num(p.hem,22,0,60)}
    }
    return pattern
  }catch(error){if(strict)throw error;return createPattern(kind)}
}

export function mirrorPanel(panel,id){
  const copy=structuredClone(panel),xs=copy.points.map(p=>p.x),axis=Math.min(...xs)+Math.max(...xs)
  copy.id=id;copy.name=(copy.name||panel.id)+' mirror'
  if(armPanel(copy))copy.placement=panel.placement==='leftArm'?'rightArm':'leftArm'
  if(copy.layout)copy.layout.x=axis-copy.layout.x
  copy.grain=copy.grain?-copy.grain:0
  if(copy.offsetX)copy.offsetX=-copy.offsetX
  if(copy.rotation)copy.rotation=-copy.rotation
  for(const p of copy.points){p.x=axis-p.x;if(control(p))p.cx=axis-p.cx}
  return copy
}

function getPanel(pattern,id){
  const panel=pattern.panels.find(p=>p.id===id)
  if(!panel)throw new Error('Unknown panel.')
  return panel
}

// Split a directed seam into as many directed seam pairs as the edit requires;
// the opposite edge keeps its original arc, including reversed sewing.
function outOfSpan({start=0,end=1},t){return t<=Math.min(start,end)||t>=Math.max(start,end)}
function splitSeams(pattern,id,edge,t){
  const all=[]
  for(const seam of pattern.seams){
    const cuts=new Set([0,1])
    const arcs=new Map()
    for(const s of [seam.a,seam.b]){
      const arc=seam.ease&&seam.strength!==0?arcSamples(getPanel(pattern,s.panel),s):null
      if(arc)arcs.set(s,arc)
      if(s.panel===id&&s.edge===edge&&!outOfSpan(s,t)){
        const f=(t-(s.start??0))/((s.end??1)-(s.start??0))
        cuts.add(arc?arc.fraction(f):f)
      }
    }
    const times=[...cuts].sort((a,b)=>a-b)
    const span=(s,l,r)=>{
      const arc=arcs.get(s)
      if(arc){l=arc.at(l);r=arc.at(r)}
      const start=mix(s.start??0,s.end??1,l),end=mix(s.start??0,s.end??1,r)
      const e={...s,start,end}
      if(s.panel!==id||s.edge<edge)return e
      if(s.edge>edge)return {...e,edge:s.edge+1}
      const first=(start+end)*.5<t,remap=v=>clamp(first?v/t:(v-t)/(1-t),0,1)
      return {...e,edge:edge+Number(!first),start:remap(start),end:remap(end)}
    }
    const count=seam.ease?.count
    if(count!=null&&count<times.length-1)throw Error('Each gathered span needs a fold. Move the split or increase the fold count first.')
    let assigned=0
    for(let i=1;i<times.length;i++){
      const l=times[i-1],r=times[i]
      if(r-l>1e-7){
        const part={...seam,a:span(seam.a,l,r),b:span(seam.b,l,r)}
        if(seam.ease){
          const end=clamp(Math.round(count*r),assigned+1,count-(times.length-1-i))
          part.ease={...seam.ease,count:end-assigned}
          assigned=end
        }
        all.push(part)
      }
    }
  }
  pattern.seams=all
}

export function splitEdge(pattern,panelId,edge,t=.5){
  const panel=getPanel(pattern,panelId),points=panel.points
  if(!(t>0&&t<1&&points[edge]))throw new Error('Split inside an existing edge.')
  const a=points[edge],b=points[(edge+1)%points.length],p={...structuredClone(a),...sampleEdge(panel,edge,t)}
  if(distance(a,p)<.1||distance(p,b)<.1)throw new Error('Too close to an existing point.')
  splitSeams(pattern,panelId,edge,t)
  if(control(a)){
    p.cx=mix(a.cx,b.x,t);p.cy=mix(a.cy,b.y,t)
    a.cx=mix(a.x,a.cx,t);a.cy=mix(a.y,a.cy,t)
  }
  points.splice(edge+1,0,p)
  return edge+1
}

export function removePoint(pattern,panelId,index){
  const panel=getPanel(pattern,panelId),points=panel.points
  if(!points[index]||points.length<=3)throw new Error('Keep at least three points.')
  const prev=(index+points.length-1)%points.length
  const a=edgeLength(panel,prev),b=edgeLength(panel,index),split=a/(a+b)
  delete points[prev].cx;delete points[prev].cy
  for(const seam of pattern.seams)for(const s of [seam.a,seam.b]){
    if(s.panel!==panelId)continue
    if(s.edge===prev||s.edge===index){
      const t=s.edge===prev?0:split,r=s.edge===prev?split:1
      s.start=mix(t,r,s.start??0);s.end=mix(t,r,s.end??1)
      s.edge=prev
    }
    if(s.edge>index)s.edge--
  }
  points.splice(index,1)
}

export function cutPanel(pattern,panelId,a,b){
  if(a.edge===b.edge)throw new Error('Choose two different edges for the cut.')
  const draft=structuredClone(pattern),panel=getPanel(draft,panelId)
  const cuts=[a,b].sort((u,v)=>v.edge-u.edge).map(({edge,t})=>{
    const i=t<=1e-6?edge:t>=1-1e-6?(edge+1)%panel.points.length:splitEdge(draft,panelId,edge,t)
    return panel.points[i]
  })
  const all=panel.points,[i,j]=cuts.map(p=>all.indexOf(p)).sort((u,v)=>u-v)
  if(j-i<2||all.length-j+i<2)throw new Error('Cut across the inside of the panel.')
  const midpoint=lerp(all[i],all[j],.5)
  if(!insidePanel(panel,midpoint))throw new Error('The cut must stay inside the panel.')
  let n=2
  while(draft.panels.some(p=>p.id===panelId+'-'+n))n++
  const other={...panel,id:panelId+'-'+n,name:panel.name+' '+n}
  // Retain the original arrangement frame on both pieces.
  const center={x:(Math.min(...all.map(p=>p.x))+Math.max(...all.map(p=>p.x)))/2,y:Math.min(...all.map(p=>p.y))}
  panel.layout=other.layout=panel.layout||center
  panel.points=[...all.slice(i,j),point(all[j].x,all[j].y)]
  other.points=[...all.slice(j),...all.slice(0,i),point(all[i].x,all[i].y)]
  draft.panels.push(other)
  for(const s of draft.seams)for(const span of [s.a,s.b]){
    if(span.panel!==panelId)continue
    if(span.edge>=i&&span.edge<j)span.edge-=i
    else{span.panel=other.id;span.edge=(span.edge+all.length-j)%all.length}
  }
  // Keep marks on a curved boundary with the piece whose edge they touch.
  for(const pin of attachmentPoints(draft))if(pin.panel===panelId&&!insidePanel(panel,pin,true)&&
    (insidePanel(other,pin,true)||outlineDistance(other,pin)<outlineDistance(panel,pin)+1e-6))pin.panel=other.id
  validatePattern(draft)
  Object.assign(pattern,draft)
  return other.id
}
