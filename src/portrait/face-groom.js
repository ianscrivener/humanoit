import {Color} from 'three'

// Stroke points are in the neutral welded head's metre frame. This keeps
// the authored field independent of the current identity, pose and UV seams.
const regions=['brows','beard','mustache','fuzz']
const ranges={clump:[0,1],density:[0,2],length:[0,2],diameter:[.1,2],elevation:[-Math.PI/2,Math.PI/2],gray:[-1,1]}
const color=v=>typeof v==='string'&&/^#[a-f\d]{6}$/i.test(v)
const directional=['guide','comb','part']
const limits={strokes:256,points:8192,perStroke:256}
const inRange=(n,lo,hi)=>Number.isFinite(n)&&n>=lo&&n<=hi
const distance=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])

export function validateFaceGroom(value){
  if(!Array.isArray(value)||value.length>limits.strokes)throw Error('Facial grooming supports up to '+limits.strokes+' strokes.')
  let count=0
  for(const stroke of value){
    const {tool,region,radius,strength,softness,points,value:target}=stroke??{}
    if(typeof tool!=='string'||!regions.includes(region)||!inRange(radius,.2,25)||!inRange(strength,0,1)||
      softness!==undefined&&!inRange(softness,0,1)||
      !(tool==='restore'||directional.includes(tool)||
        tool==='dye'&&color(stroke.dyeColor)&&(stroke.tipColor===undefined||color(stroke.tipColor))||
        Object.hasOwn(ranges,tool)&&inRange(target,...ranges[tool])))
      throw Error('Invalid facial brush settings.')
    if(!Array.isArray(points)||points.length<(directional.includes(tool)?2:1)||points.length>limits.perStroke)
      throw Error('Invalid facial brush path.')
    count+=points.length
    if(count>limits.points)throw Error('Too many facial brush points. Clear a region before adding more.')
    for(let i=0;i<points.length;i++){
      const point=points[i]
      if(!Array.isArray(point)||point.length!==3||!inRange(point[0],-4,4)||!inRange(point[1],-4,4)||!inRange(point[2],-4,4)||
        i&&distance(point,points[i-1])>.04)throw Error('Invalid facial brush coordinates.')
    }
  }
}

export function normalizeFaceGroom(value){
  if(value==null)return []
  try{validateFaceGroom(value)}catch{return []}
  return value.map(({tool,region,radius,strength,softness,value,dyeColor,tipColor,points})=>({
    tool,region,radius,strength,...(softness===undefined?{}:{softness}),
    ...(Object.hasOwn(ranges,tool)?{value}:{}),
    ...(tool==='dye'?{dyeColor,tipColor:tipColor??dyeColor}:{}),points:points.map(p=>p.slice())
  }))
}

// Keep one opacity per stroke, including at corners and overlapping dabs.
// A plateau gives the erase brush a truly bare centre.
function falloff(distance,radius,softness=.65){
  if(distance>=radius)return 0
  if(distance<=radius*(1-softness))return 1
  const u=Math.min(1,(radius-distance)/(softness*radius))
  return u*u*(3-2*u)
}

function blend(previous,direction,keep,w){
  if(!previous||!keep)return direction
  const a=keep*previous[0]+w*direction[0],b=keep*previous[1]+w*direction[1],c=keep*previous[2]+w*direction[2]
  const length=Math.hypot(a,b,c)
  // Exact opposites cancel at half opacity. Prefer the latest stroke
  // at the tie so a full reverse never collapses into a zero vector.
  return length>1e-8?[a/length,b/length,c/length]:direction
}

function steer(result,x,y,z,w,guide){
  const norm=Math.hypot(x,y,z)
  if(norm<1e-10||!w)return
  const previous=result.direction,curve=result.guideDirection,keep=(1-w)*result.weight
  const direction=guide?guide(0):[x/norm,y/norm,z/norm]
  if(guide||curve)result.guideDirection=t=>blend(curve?curve(t):previous,guide?guide(t):direction,keep,w)
  result.direction=blend(previous,direction,keep,w)
  result.weight=keep+w
}

// A hand-drawn guide follows arc length, not pointer event timing. Sample a
// short chord around each station to smooth tablet jitter and corner joins.
function guideCurve(points){
  const marks=[0]
  for(let i=1;i<points.length;i++)marks.push(marks[i-1]+distance(points[i],points[i-1]))
  const length=marks.at(-1)
  function at(t){
    const s=Math.min(1,Math.max(0,t))*length
    let i=1
    while(i<marks.length-1&&marks[i]<s)i++
    const a=points[i-1],b=points[i],u=(s-marks[i-1])/(marks[i]-marks[i-1]||1)
    return a.map((v,j)=>v+(b[j]-v)*u)
  }
  function direction(t){
    const a=at(t-.075),b=at(t+.075)
    if(distance(a,b)<1e-9){
      // At a cusp the symmetric chord vanishes. Use a one-sided tangent.
      const i=points.findIndex((p,j)=>j&&marks[j]>=t*length&&marks[j]>marks[j-1])
      if(i<1)return direction(0)
      const d=marks[i]-marks[i-1]
      return points[i].map((v,j)=>(v-points[i-1][j])/d)
    }
    const d=distance(a,b)
    return b.map((v,j)=>(v-a[j])/d)
  }
  return {lengthMm:length*1000,direction}
}

// Store a composited, premultiplied pair of linear RGB colors. Layering
// strokes costs one blend per affected root, independent of curve resolution.
function dyeRoot(result,pigment,w){
  const dye=result.dye??=[0,0,0,0,0,0,0]
  for(let i=0;i<6;i++)dye[i]+=w*(pigment[i]-dye[i])
  dye[6]+=w*(1-dye[6])
}

export function applyGroomDye(color,dye,t=0){
  if(!dye)return color
  const keep=1-dye[6],u=Math.max(0,Math.min(1,t))
  return color.setRGB(
    keep*color.r+(1-u)*dye[0]+u*dye[3],
    keep*color.g+(1-u)*dye[1]+u*dye[4],
    keep*color.b+(1-u)*dye[2]+u*dye[5])
}

function gather(result,segment,w,dx,dy,dz){
  const take=segment.stroke.value*w,keep=result.clump*(1-w)
  result.clump=keep+take
  if(!take)return
  const prior=result.clumpOffset
  result.clumpOffset=[dx,dy,dz].map((v,j)=>(keep*(prior?.[j]??0)-take*v)/result.clump)
  const norm=Math.sqrt(segment.squared)
  result.clumpDirection=norm?blend(result.clumpDirection,[segment.x/norm,segment.y/norm,segment.z/norm],keep,take):null
}

function apply(result,segment,d,dx,dy,dz,photo){
  const {stroke,radius}=segment,{tool,value,strength}=stroke
  const w=strength*falloff(d,radius,stroke.softness)
  if(tool==='dye')dyeRoot(result,segment.pigment,w)
  else if(tool==='clump')gather(result,segment,w,dx,dy,dz)
  else if(tool==='restore'){
    // Re-evaluate against the current reference, keeping guide overrides and
    // the artist's independent changes to shape, direction and pigment.
    const base=result.guide?2:photo?.density??1
    result.density=w===1?base:result.density+(base-result.density)*w
  }else if(tool==='comb')steer(result,segment.x,segment.y,segment.z,w)
  else if(tool==='part'){
    steer(result,dx,dy,dz,w)
    result.density*=1-strength*falloff(d,radius*.22,stroke.softness)
  }else if(tool==='guide'){
    result.guide=true
    result.density=2
    result.length=1
    result.guideLengthMm=segment.lengthMm
    steer(result,segment.x,segment.y,segment.z,strength,segment.direction)
  }else result[tool]+=(value-result[tool])*w
}

// Screen-independent spatial bins. The XY grid is only a broad phase.
// Distances, tangents and closest-root choice all use the full 3D surface.
const cell=v=>Math.floor(v/.012)
const key=(x,y)=>x+1024*y
function guideCandidate(segment,x,y,z,id,index){
  const {a,best}=segment
  const d=(x-a[0])**2+(y-a[1])**2+(z-a[2])**2
  if(d<best||d===best&&(segment.id==null||id<segment.id)){
    segment.best=d
    segment.id=id
    segment.index=index
  }
}

function indexStroke(grid,stroke,selectGuide){
  const {points,tool}=stroke,radius=stroke.radius*.001
  const pigment=tool==='dye'?[...new Color(stroke.dyeColor).toArray(),...new Color(stroke.tipColor??stroke.dyeColor).toArray()]:null
  for(let i=0;i<Math.max(1,points.length-1);i++){
    const a=points[i],b=points[i+1]??a
    const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2]
    const segment={a,x,y,z,radius,stroke,pigment,squared:x*x+y*y+z*z}
    if(!segment.squared&&directional.includes(tool))continue
    if(tool==='guide'){
      Object.assign(segment,guideCurve(points))
      segment.best=radius*radius
    }
    const x0=cell(Math.min(a[0],b[0])-radius),x1=cell(Math.max(a[0],b[0])+radius)
    const y0=cell(Math.min(a[1],b[1])-radius),y1=cell(Math.max(a[1],b[1])+radius)
    for(let j=y0;j<=y1;j++)for(let k=x0;k<=x1;k++){
      const id=key(k,j)
      if(!grid.has(id))grid.set(id,[])
      grid.get(id).push(segment)
      if(tool==='guide')selectGuide?.(segment,id)
    }
    if(tool==='guide')return segment
  }
}

// The stroke and the invalidation pass must agree even at a hard edge.
function offset(segment,x,y,z,out){
  const {a,squared}=segment
  const u=x-a[0],v=y-a[1],w=z-a[2]
  const t=squared?Math.max(0,Math.min(1,(u*segment.x+v*segment.y+w*segment.z)/squared)):0
  const r=u-t*segment.x,s=v-t*segment.y,h=w-t*segment.z
  if(out){out.x=r;out.y=s;out.z=h}
  return r*r+s*s+h*h
}

// Sample the photo field first so paint can fill its gaps. A guide is a
// single follicle override. Call candidate once per eligible root before
// sampling when guides is true, regardless of rendering order or quality.
export function createGroomSampler(look,region,selectGuide){
  const grid=new Map(),delta={}
  sample.guides=false
  for(const stroke of look.faceGroom??[]){
    if(stroke.region!==region||stroke.strength===0)continue
    indexStroke(grid,stroke,selectGuide)
    if(stroke.tool==='guide')sample.guides=true
  }
  sample.candidate=(position,id)=>{
    const x=position.x??position[0],y=position.y??position[1],z=position.z??position[2]
    const bin=grid.get(key(cell(x),cell(y)))
    if(!bin)return
    for(const segment of bin){
      if(segment.stroke.tool==='guide')guideCandidate(segment,x,y,z,id)
    }
  }
  function sample(position,id,photo){
    const result={density:photo?.density??1,length:1,diameter:1,elevation:0,gray:0,clump:0,
      direction:photo?.direction??null,weight:photo?.weight??0,guide:false}
    if(!grid.size)return result
    const x=position.x??position[0],y=position.y??position[1],z=position.z??position[2]
    const bin=grid.get(key(cell(x),cell(y)))
    if(!bin)return result
    let closest,best,dx,dy,dz
    for(const segment of bin){
      if(closest&&closest.stroke!==segment.stroke){
        apply(result,closest,Math.sqrt(best),dx,dy,dz,photo)
        closest=null
      }
      const {radius,stroke}=segment
      if(stroke.tool==='guide'){
        if(id!=null&&segment.id===id)apply(result,segment,0)
        continue
      }
      const d=offset(segment,x,y,z,delta)
      if(d>=radius*radius||closest&&d>=best)continue
      closest=segment;best=d;dx=delta.x;dy=delta.y;dz=delta.z
    }
    if(closest)apply(result,closest,Math.sqrt(best),dx,dy,dz,photo)
    if(result.guide)result.guideLengthMm*=result.length
    return result
  }
  return sample
}

// Index all eligible candidates, including currently erased or sparse ones.
// Keep immutable stroke keys since live edits can mutate a point in place.
export function createSpatialGroom(candidates,region){
  const bins=new Map()
  for(let i=0;i<candidates.length;i++){
    const {x,y}=candidates[i].position,id=key(cell(x),cell(y))
    if(!bins.has(id))bins.set(id,[])
    bins.get(id).push(i)
  }
  function selectGuide(segment,cellId){
    for(const i of bins.get(cellId)??[]){
      const {position:p,id}=candidates[i]
      guideCandidate(segment,p.x,p.y,p.z,id,i)
    }
  }
  let previous=[]
  return function update(look,full){
    const strokes=(look.faceGroom??[]).filter(s=>s.region===region&&s.strength)
    const next=strokes.map(({tool,radius,strength,softness,value,dyeColor,tipColor,points})=>
      JSON.stringify({tool,radius,strength,softness,value,dyeColor,tipColor,points}))
    const sample=createGroomSampler({faceGroom:strokes},region,selectGuide)
    const dirty=full?null:new Set()
    if(!full){
      // Undo, replacing a path, reordering, and mirrored strokes can all
      // change the old footprint as well as the new one.
      let start=0,a=previous.length,b=next.length
      while(start<a&&start<b&&previous[start]===next[start])start++
      while(a>start&&b>start&&previous[a-1]===next[b-1]){a--;b--}
      const grid=new Map()
      function invalidate(stroke){
        const guide=indexStroke(grid,stroke,selectGuide)
        if(guide?.index!=null)dirty.add(guide.index)
      }
      for(let i=start;i<a;i++)invalidate(JSON.parse(previous[i]))
      for(let i=start;i<b;i++)invalidate(strokes[i])
      for(const [cellId,segments] of grid)for(const i of bins.get(cellId)??[]){
        const {x,y,z}=candidates[i].position
        for(const segment of segments){
          const {radius,stroke}=segment
          if(stroke.tool==='guide'||offset(segment,x,y,z)>=radius*radius)continue
          dirty.add(i)
          break
        }
      }
    }
    previous=next
    return {sample,dirty}
  }
}

// Convert the UI's percentages and degrees only once at the boundary.
// Gaps in a drag (missed skin, silhouettes, other panels) start new paths.
export function groomStrokes(paths,brush){
  const {region,radius,strength,mirror,reverse}=brush
  const tool=brush.tool==='erase'?'density':brush.tool
  const strokes=[]
  for(const path of paths){
    if(!path.length||path.length<2&&directional.includes(tool))continue
    // Keep long, high-frequency tablet strokes editable on release. Include
    // both endpoints so a reversed comb or a guide retains its root and tip.
    const line=path.length<=limits.perStroke?path:Array.from({length:limits.perStroke},
      (_,i)=>path[Math.round(i*(path.length-1)/(limits.perStroke-1))])
    const points=tool==='comb'&&reverse?line.slice().reverse():line
    const stroke={tool,region,radius,strength:strength/100,points}
    if(brush.softness!==undefined&&tool!=='guide')stroke.softness=brush.softness/100
    if(tool==='dye'){
      stroke.dyeColor=brush.dyeColor
      stroke.tipColor=brush.tipColor??brush.dyeColor
    }
    if(Object.hasOwn(ranges,tool))stroke.value=brush.tool==='erase'?0:brush[tool]*(tool==='elevation'?Math.PI/180:.01)
    strokes.push(stroke)
    if(mirror)strokes.push({...stroke,points:points.map(([x,y,z])=>[-x,y,z])})
  }
  return strokes
}
