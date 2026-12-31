import {Vector3} from 'three'

// Reduce private solver data to one label per surface vertex before losing
// access to the neutral anchor and the region masks. Never infer arm identity
// from a posed vertex's proximity to the torso.
export function sectionLabels({anchor,regions},size){
  const masks=['bicep','elbow','forearm','wrist','hand','arms']
    .map(key=>regions?.[key]).filter(Boolean)
  if(anchor?.length!==size*3||!masks.length||masks.some(m=>m.length!==size))return
  let labels=''
  for(let i=0;i<size;i++){
    const x=anchor[3*i],y=anchor[3*i+1],arm=masks.reduce((a,m)=>a+m[i],0)
    if(![x,y,arm].every(Number.isFinite))return
    if(arm>.35)labels+=x>0?'l':x<0?'r':'-'
    else labels+=Math.abs(x)<=.225&&y>=.6&&y<=1.53?'t':'-'
  }
  return labels
}

const torsoFrame=y=>({origin:new Vector3(0,y,0),axis:new Vector3(0,1,0)})
function armPath(joints,side){
  const points=['upperarm','lowerarm','hand'].map(name=>joints.find(j=>j.name===name+'_'+side))
  if(points.some(j=>!j))return
  const [a,b,c]=points.map(j=>new Vector3().fromArray(j.xyz))
  const upper=b.clone().sub(a),lower=c.clone().sub(b)
  const elbow=upper.length(),wrist=elbow+lower.length()
  if(elbow<1||wrist-elbow<1)return
  upper.normalize()
  lower.normalize()
  if(upper.dot(lower)<=0)return
  const blend=.45*Math.min(elbow,wrist-elbow)
  function plane(distance){
    const d=distance-elbow
    const t=Math.max(0,Math.min(1,.5+d/(2*blend)))
    // Turn the cutting plane gradually around the elbow, as in pattern-sleeve.
    const origin=b.clone().addScaledVector(d<0?upper:lower,d)
    const axis=upper.clone().lerp(lower,t).normalize()
    return {origin,axis}
  }
  return {elbow,wrist,plane}
}

// A section must be one closed loop. Join identical geometric seams, then
// reject open ends, branches or additional loops rather than filling holes.
function intersect(faces,{origin,axis}){
  const edges=new Map(),positions=new Map()
  function key(point){
    const id=point.toArray().map(n=>Math.round(n*1e5)).join(',')
    positions.set(id,point)
    if(!edges.has(id))edges.set(id,[])
    return id
  }
  const h=origin.dot(axis)
  for(const [a,b,c] of faces){
    const x=a.dot(axis)-h,y=b.dot(axis)-h,z=c.dot(axis)-h
    if((x>0)===(y>0)&&(y>0)===(z>0))continue
    // Isolate the single vertex on one side. Use the half-open convention
    // from room-packet so a point on the plane always belongs to one side.
    if((x>0)===(y>0))link(c,a,b,z,x,y)
    else if((x>0)===(z>0))link(b,a,c,y,x,z)
    else link(a,b,c,x,y,z)
  }
  function link(a,b,c,x,y,z){
    const i=key(a.clone().lerp(b,x/(x-y))),j=key(a.clone().lerp(c,x/(x-z)))
    if(i===j)return
    edges.get(i).push(j)
    edges.get(j).push(i)
  }
  const path=[]
  for(const [id,neighbors] of edges){
    if(!neighbors.length)edges.delete(id)
    else if(neighbors.length!==2)return
  }
  if(edges.size<3)return
  let prev,id=edges.keys().next().value
  while(edges.has(id)){
    const [a,b]=edges.get(id)
    path.push(positions.get(id))
    edges.delete(id)
    const next=a===prev?b:a
    prev=id
    id=next
  }
  if(!edges.size)return path
}

function contour(faces,plane,torso){
  const path=intersect(faces,plane)
  if(!path)return
  const {origin,axis}=plane
  if(torso){
    const min=path[0].clone(),max=min.clone()
    for(const p of path){min.min(p);max.max(p)}
    origin.copy(min).lerp(max,.5)
  }
  const front=new Vector3(0,0,1).projectOnPlane(axis)
  if(front.lengthSq()<1e-8)return
  front.normalize()
  const across=new Vector3().crossVectors(axis,front)
  // Start at the unique positive front ray crossing. Travel from front
  // towards across, irrespective of mesh winding or the first triangle.
  let index,hit,step
  for(let i=0;i<path.length;i++){
    const p=path[i],q=path[(i+1)%path.length]
    const a=p.dot(across)-origin.dot(across),b=q.dot(across)-origin.dot(across)
    if((a>0)===(b>0))continue
    const point=p.clone().lerp(q,a/(a-b))
    if(point.dot(front)<=origin.dot(front))continue
    if(hit)return
    hit=point
    step=b>0?1:-1
    index=b>0?i+1:i
  }
  if(!hit)return
  const points=[hit],lengths=[0]
  function add(p){
    const d=p.distanceTo(points.at(-1))
    if(!d)return
    lengths.push(lengths.at(-1)+d)
    points.push(p)
  }
  for(let j=0;j<path.length;j++)add(path[(index+step*j+path.length)%path.length])
  add(hit)
  const frame=()=>({origin:origin.toArray(),axis:axis.toArray(),front:front.toArray(),across:across.toArray()})
  function sample(count){
    let i=1
    return Array.from({length:count},(_,k)=>{
      const s=k*lengths.at(-1)/count
      while(lengths[i]<s)i++
      return points[i-1].clone().lerp(points[i],(s-lengths[i-1])/(lengths[i]-lengths[i-1])).toArray()
    })
  }
  return {frame,sample}
}

function surface(faces,plane,low,high,marks){
  if(!faces.length)return null
  const cache=new Map()
  function read(d){
    if(!cache.has(d))cache.set(d,contour(faces,plane(d),plane===torsoFrame))
    return cache.get(d)
  }
  const stations=new Set([low,high,...Object.values(marks)])
  for(let d=Math.ceil(low/10)*10;d<high;d+=10)stations.add(d)
  const ordered=[...stations].sort((a,b)=>a-b)
  const levels=ordered.filter(d=>read(d))
  if(!levels.length)return null
  const missing=ordered.filter(d=>d>levels[0]&&d<levels.at(-1)&&!read(d))
  function section(d){
    const cut=Number.isFinite(d)&&d>=low&&d<=high&&read(d)
    if(!cut)throw Error('Missing, open or ambiguous wearer section at '+d+' mm. Inspect the adjacent levels.')
    return cut
  }
  return {...marks,min:levels[0],max:levels.at(-1),levels,missing,frame:d=>section(d).frame(),
    at(d,count=48){
      if(!Number.isInteger(count)||count<3||count>512)throw Error('Choose 3 to 512 points per section.')
      return section(d).sample(count)
    }}
}

export function orderedSections({sectionLabels:labels,positions,indices,joints,dimensions}){
  if(typeof labels!=='string'||labels.length!==positions.length/3||/[^tlr-]/.test(labels))
    throw Error('Missing or invalid wearer section labels. Regenerate the packet with the full body source.')
  const vertices=Array.from(labels,(_,i)=>new Vector3().fromArray(positions,3*i))
  const groups={t:[],l:[],r:[]}
  let low=Infinity,high=-Infinity
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2]
    const x=labels[a],y=labels[b],z=labels[c]
    // Use the majority of each triangle at a soft region boundary.
    const region=x===y||x===z?x:y===z?y:'-'
    if(region==='-')continue
    const face=[vertices[a],vertices[b],vertices[c]]
    groups[region].push(face)
    if(region==='t')for(const p of face){low=Math.min(low,p.y);high=Math.max(high,p.y)}
  }
  function arm(side){
    const path=armPath(joints,side)
    if(!path)return null
    const {elbow,wrist,plane}=path
    return surface(groups[side],plane,0,wrist,{elbow,wrist})
  }
  return {torso:surface(groups.t,torsoFrame,low,high,{waist:dimensions.waistY}),arm_l:arm('l'),arm_r:arm('r')}
}
