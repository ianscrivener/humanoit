import {Vector3} from 'three'
import {clamp} from '../math/mesh.js'
import {radius} from './leg-routing.js'

const v=()=>new Vector3()
const {min,max}=Math
const u=v(),w=v(),d=v(),n=v(),turn=v()
const unit=t=>clamp(t,0,1)

// Closest points between two finite segments including the parallel case.
function normal(a,b,c,e,n){
  u.subVectors(b,a);w.subVectors(e,c);d.subVectors(a,c)
  const x=u.lengthSq(),y=w.lengthSq(),z=u.dot(w)
  const r=u.dot(d),s=w.dot(d),den=x*y-z*z
  let i=den>1e-21?unit((z*s-y*r)/den):0,j=y?(z*i+s)/y:0
  if(j<0||j>1){
    j=unit(j)
    if(x)i=unit((z*j-r)/x)
  }
  n.subVectors(c,a).addScaledVector(u,-i).addScaledVector(w,j)
  const size=n.length()
  if(size)n.divideScalar(size)
  return size
}

function clip(q,axis,h){
  const span=h-q.at.dot(axis)
  if(span>=q.limit||span>0&&span*span>=q.limit*q.limit*(1-axis.dot(q.axis)**2))return
  for(let i=0;i<q.rays.length;i++){
    const r=q.rays[i].dot(axis)
    if(r>0&&r*q.caps[i]>span)q.caps[i]=max(.00003,span/r)
  }
}

// Every point between the two rings is in the convex hull of their
// radial endpoints. Split the gap in proportion to each side's support.
// A displaced, under-filled bundle gets more of the next pressure pass.
const support=(q,n)=>q.bundle.pressure*radius(q,n)
function separate(a,b,c,e,n,gap){
  const sa=a.at.dot(n),sb=b.at.dot(n),sc=c.at.dot(n),sd=e.at.dot(n)
  const high=max(sa,sb),low=min(sc,sd)
  const first=max(0,sa+support(a,n)-high,sb+support(b,n)-high)
  const second=max(0,low-sc+support(c,n),low-sd+support(e,n))
  const ratio=clamp(first/(first+second||1),.07,.93)
  const h=high+(low-high)*ratio,pad=min(.00009,.15*gap)
  clip(a,n,h-pad);clip(b,n,h-pad)
  n.negate()
  clip(c,n,-h-pad);clip(e,n,-h-pad)
}

function bounds(q){
  const lo=q.lo3??=v(),hi=q.hi3??=v()
  lo.copy(q.at);hi.copy(q.at)
  for(let i=0;i<q.r.length;i++){
    turn.copy(q.at).addScaledVector(q.rays[i],q.caps[i])
    lo.min(turn);hi.max(turn)
  }
}

function pair(links){
  // A turn can put two spans on the same lower bound. Continue up the
  // shaft, breaking exact ties by material order, not by the previous pose.
  links.sort((a,b)=>a.lo-b.lo||a.mid.y-b.mid.y||a.id-b.id)
  for(let j=0;j<links.length;j++){
    const first=links[j],{a,b}=first
    for(let k=j+1;k<links.length&&links[k].lo<first.hi;k++){
      const second=links[k],{a:c,b:e}=second
      if(a===e||b===c||a===c||b===e)continue
      if((a.web||c.web)&&a.bundle===c.bundle)continue
      const reach=first.size+second.size+.00018
      if(first.mid.distanceToSquared(second.mid)>(reach+first.half+second.half)**2)continue
      const gap=normal(a.at,b.at,c.at,e.at,n)
      if(gap>=reach)continue
      separate(a,b,c,e,n,gap)
    }
  }
}

// The same segments and the same triangle topology survive every seek.
// A digital outlet starts inside the parent ring; its convex hull is
// also tested against other solids, but not against its own junction.
export function partitioner(nodes,paths,field){
  const links=[]
  const connect=(a,b)=>links.push({a,b,mid:v(),id:links.length})
  for(const path of paths){
    for(let i=1;i<path.length;i++)connect(path[i-1],path[i])
    const end=path.at(-1)
    if(end.web)for(const child of end.bundle.paths.slice(1))connect(end,child[0])
  }
  // Leave room for the volume correction in both passes. Only the full
  // fit intersects the bounds of each span with the posed atlas.
  return (preview=false)=>{
    for(const q of nodes){
      const spare=preview?q.bundle.reserve:q.bundle.space
      // The preview restores the already expanded rest bound. Expanding
      // it twice can introduce spurious neighbours even at rest.
      if(!preview)q.limit*=spare
      // Project a transverse disk on the shaft. Bounding it by a sphere
      // would let distant stations pinch a strand even when separated by
      // a whole cross-section on a different axial level.
      q.extent=q.limit*Math.sqrt(max(0,1-q.axis.y**2))
      for(let i=0;i<q.r.length;i++)q.caps[i]=min(q.limit,q.r[i]*spare+(preview?0:.00045))
    }
    for(const link of links){
      const {a,b,mid}=link
      mid.addVectors(a.at,b.at).multiplyScalar(.5)
      link.half=a.at.distanceTo(b.at)*.5
      link.size=max(a.limit,b.limit)
      link.lo=min(a.at.y-a.extent,b.at.y-b.extent)-.00012
      link.hi=max(a.at.y+a.extent,b.at.y+b.extent)+.00012
      // Mitre consecutive rings against one another at a turn.
      if(!a.web)clip(a,b.axis,b.axis.dot(b.at)-.00006)
      clip(b,turn.copy(a.axis).negate(),-a.axis.dot(a.at)-.00006)
    }
    pair(links)
    if(preview)return
    for(const n of nodes)bounds(n)
    for(const {a,b,size} of links){
      field.constrain(a,b,size+.00015,(axis,h,high)=>{
        const bound=h-min(.00014,(h-high)*.21)
        clip(a,axis,bound);clip(b,axis,bound)
      })
    }
  }
}
