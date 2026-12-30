import {bind} from './tailored-bind.js'
import {bodyColliders} from './cloth-contact.js'

// Loose trouser legs nearly touch in the fitting pose. The nearest skin to the
// inside of one leg can then be the other leg, which tears the cloth as soon
// as they part. Find the separate legs of a garment and bind each to its own.
const reach=.06,fade=.04

// Join panels along coincident seam vertices before looking for legs. Keep the
// tolerance at .01 mm, as the two legs can touch without being sewn together.
function weld(p){
  const seen=new Map(),ids=new Uint32Array(p.length/3)
  for(let i=0;i<ids.length;i++){
    const key=[0,1,2].map(k=>Math.round(p[3*i+k]*1e5)).join()
    if(!seen.has(key))seen.set(key,i)
    ids[i]=seen.get(key)
  }
  return ids
}

// Join the mesh from the hem up. The legs end where a joined piece first
// reaches across both sides. Returns null for tops, and for skirts and dresses
// that already join below the knee.
export function garmentLegs(p,indices,hip,knee){
  const n=p.length/3,welded=weld(p),edges=[]
  const height=(a,b)=>Math.max(p[3*a+1],p[3*b+1])
  const add=(a,b)=>{
    const y=height(a,b)
    if(y<hip)edges.push({a,b,y})
  }
  for(let i=0;i<indices.length;i+=3){
    add(indices[i],indices[i+1])
    add(indices[i+1],indices[i+2])
    add(indices[i+2],indices[i])
  }
  for(let i=0;i<n;i++)if(welded[i]!==i)add(i,welded[i])
  edges.sort((a,b)=>a.y-b.y)
  const parent=Int32Array.from({length:n},(_,i)=>i)
  const left=Float32Array.from(parent,i=>p[3*i]),right=left.slice()
  const find=i=>{
    while(parent[i]!==i)i=parent[i]=parent[parent[i]]
    return i
  }
  let top=hip
  for(const {a,b,y} of edges){
    const i=find(a),j=find(b)
    if(i===j)continue
    const min=Math.min(left[i],left[j]),max=Math.max(right[i],right[j])
    if(min<-reach&&max>reach){top=y;break}
    parent[i]=j;left[j]=min;right[j]=max
  }
  if(top<=knee)return null
  // Average each piece, so stitching and pockets go with the leg they lie on.
  const sum=new Float64Array(n),legs={1:[],'-1':[]}
  for(let i=0;i<n;i++)if(p[3*i+1]<top)sum[find(i)]+=p[3*i]
  for(let i=0;i<n;i++)if(p[3*i+1]<top)legs[sum[find(i)]<0?-1:1].push(i)
  return legs[1].length&&legs[-1].length?{top,legs}:null
}

export function bindGarment(body,ref,p,indices){
  const pose=bind(body,ref,p)
  const y=name=>ref.joints?.[3*(body.jointNames?.indexOf(name)??-1)+1]
  const hip=y('thigh_l'),knee=y('calf_l')
  if(!(hip>knee))return pose
  const split=garmentLegs(p,indices,hip,knee)
  if(!split)return pose
  const sides=[]
  for(const side of [1,-1]){
    const ids=split.legs[side]
    const triangles=[],q=ref.positions,t=body.triangles
    for(let i=0;i<t.length;i+=3){
      const a=3*t[i],b=3*t[i+1],c=3*t[i+2]
      const other=side*(q[a]+q[b]+q[c])<0&&Math.min(q[a+1],q[b+1],q[c+1])<split.top
      if(!other)triangles.push(t[i],t[i+1],t[i+2])
    }
    const leg={triangles:Uint32Array.from(triangles)}
    const points=new Float32Array(3*ids.length)
    ids.forEach((id,i)=>{for(let k=0;k<3;k++)points[3*i+k]=p[3*id+k]})
    sides.push({ids,out:points.slice(),follow:bind(leg,ref,points,bodyColliders(leg,ref)[0].tree),
      // Ease in below the crotch, where the legs join.
      blend:Float32Array.from(ids,id=>Math.min(1,(split.top-p[3*id+1])/fade))})
  }
  const follow=(frame,out)=>{
    pose(frame,out)
    for(const {ids,out:own,follow,blend} of sides){
      follow(frame,own)
      for(let i=0;i<ids.length;i++)for(let k=0;k<3;k++){
        const j=3*ids[i]+k
        out[j]+=blend[i]*(own[3*i+k]-out[j])
      }
    }
  }
  return Object.assign(follow,pose)
}
