import {Vector3} from 'three'
import {clamp,smooth} from '../math/mesh.js'

const v=()=>new Vector3(),diff=v()
const unit=x=>clamp(x,0,1)

export function radius(node,n){
  const x=n.dot(node.x),z=n.dot(node.z)
  return Math.sqrt(Math.max(0,node.xx*x*x+2*node.xz*x*z+node.zz*z*z))*node.scale
}

// Only the bind pose pays for packing the whole cross-section. Move the
// two paths equally and keep the correction transverse to their fibres.
function pack(nodes,paths,field){
  const sorted=nodes.slice()
  for(let round=0;round<18;round++){
    const frac=.9
    const bound=round===0?.018:.003
    for(const n of nodes){
      const r=frac*n.radius
      n.move.subVectors(n.target,n.at).multiplyScalar(.1)
      field.clear(n.at,Math.max(bound,1.28*r+.0008),(gap,d)=>{
        const aim=Math.max(.35*r,frac*radius(n,d))+.00035
        if(gap>=aim)return
        const travel=Math.min(.008,aim-gap)
        n.move.addScaledVector(d,travel)
      })
      n.level=0
    }
    sorted.sort((a,b)=>a.at.y-b.at.y)
    for(let j=0;j<sorted.length;j++){
      const a=sorted[j],a0=a.at
      for(let k=j+1;k<sorted.length;k++){
        const b=sorted[k]
        if(b.at.y-a0.y>.038)break
        if(b.path===a.path)continue
        const reach=1.4*(a.radius+b.radius)+.0008
        const s=diff.subVectors(b.at,a0).lengthSq()
        if(s>reach*reach||s<1e-16)continue
        const l=Math.sqrt(s);diff.divideScalar(l)
        const aim=frac*(radius(a,diff)+radius(b,diff))+.00048
        if(l>=aim)continue
        const slip=(aim-l)*.5
        a.move.addScaledVector(diff,-slip);b.move.addScaledVector(diff,slip)
        a.level++;b.level++
      }
    }
    for(const n of nodes){
      const h=n.move.dot(n.axis)
      n.move.addScaledVector(n.axis,-.85*h)
      n.shift.subVectors(n.at,n.target).addScaledVector(n.move,.74/(1+.31*n.level))
    }
    for(const path of paths){
      const end=path.length-1
      for(const [i,n] of path.entries()){
        const a=path[Math.max(0,i-1)],b=path[Math.min(end,i+1)]
        n.move.copy(n.shift).multiplyScalar(.44).addScaledVector(a.shift,.28).addScaledVector(b.shift,.28)
      }
      for(const n of path)n.at.addVectors(n.target,n.move)
    }
  }
}

// A straight blend of thigh and shank can turn a proximal strand back
// through the gastrocnemius. When the endpoints approach one another,
// carry the short belly over the condyles and retain both attachments.
export function turn(path,length,preview=false){
  const start=path[0]
  if(!start.plateau)return
  const weight=smooth(.095,.214,(start.plateau.y-start.at.y)/length)
  if(!weight)return
  const end=path.findIndex(n=>-n.u<.805*length)
  if(end<=3)return
  const a=start.at,b=path[end].at
  const out=new Vector3(Math.max(a.x+.036*length,length*.084),1.008*length,-.066*length)
  const back=new Vector3(-.107*length,1.013*length,-.056*length)
  // No triangle guard during playback. Keep the sparse guides from
  // doubling back behind the outgoing control point as the fold closes.
  if(preview)for(let i=0;i<end;i++){
    const {at}=path[i]
    at.z+=weight*Math.max(0,out.z-at.z)
  }
  for(let i=1;i<end;i++){
    const n=path[i],t=(n.u-start.u)/(path[end].u-start.u)
    n.move.copy(a).multiplyScalar((1-t)**3).addScaledVector(out,3*t*(1-t)**2)
      .addScaledVector(back,3*t*t*(1-t)).addScaledVector(b,t**3)
    n.at.lerp(n.move,weight)
  }
}

// Fraction of the measured lateral expansion of soleus. These are
// animation gains, not tendon excursion or in-vivo pressure data.
const drift={plantaris:0,popliteus:-.4,posterior:0,flexorHallucis:-.16,
  flexorDigitorum:-.25,fibularisLongus:0,fibularisBrevis:.125}

function corridor(path,field,length){
  const id=path[0].bundle.id
  if(!Object.hasOwn(drift,id))return
  const between=id==='plantaris'
  if(between)turn(path,length)
  for(const n of path){
    const a=n.at,t=a.y/length
    a.x+=drift[id]*field.spread*smooth(.13,.39,t)*smooth(.965,.765,t)
    n.floor=null
    const ankle=id==='flexorHallucis'||id==='posterior'
    if((!between&&t>.936)||t<-.01||n.u>length*.033||(!ankle&&t<.15))continue
    const cut=field.profile(a)
    const near=k=>cut[k]?.[0]??Infinity,far=k=>cut[k]?.at(-1)??-Infinity
    // Plantaris runs between the heads and soleus, not through them.
    // The deep flexors pass on the opposite side of soleus.
    const low=Math.max(far('medial'),far('lateral'),between?-Infinity:far('soleus'))
    let high=between?near('soleus'):Infinity
    if(ankle&&t<.15)high=near('tibia')
    if(low>-Infinity&&low<a.z-.02&&high===Infinity)continue
    for(const k of ['tibia','fibula']){
      const edge=near(k)
      if(edge>low&&edge>Math.min(a.z-.005,low+.001)&&edge<high&&a.z<far(k))high=edge
    }
    if(low>high)continue
    n.floor=low;n.roof=high
  }
  // Extend the edge across a missing ray at a thin lip, then smooth
  // inside the admissible interval. Otherwise a chord can pierce a lip
  // even if both of its endpoints lie outside the muscle.
  for(const dir of [-1,1]){
    for(let i=dir===1?1:path.length-2;i>=0&&i<path.length;i+=dir){
      const n=path[i],p=path[i-dir]
      if(n.floor==null||!Number.isFinite(p.floor))continue
      const dz=Math.max(.00025,.7*Math.hypot(n.at.x-p.at.x,n.at.y-p.at.y))
      if(n.floor<p.floor-dz)n.floor=Math.min(n.roof-.002,p.floor-dz)
    }
  }
  for(const n of path){
    if(n.floor==null)continue
    const r=Math.min(.45*(n.roof-n.floor),Math.max(.002,n.radius*(between?.94:.7)))
    n.floor+=r;n.roof-=r
    n.at.z=clamp(n.at.z,n.floor,n.roof)
  }
  for(let pass=0;pass<3;pass++){
    for(const [i,n] of path.entries()){
      if(n.floor!=null)n.move.z=.5*n.at.z+.25*((path[i-1]??n).at.z+(path[i+1]??n).at.z)
    }
    for(const n of path)if(n.floor!=null)n.at.z=clamp(n.move.z,n.floor,n.roof)
  }
}

// The axis, not just a material sample, must stay in free space.
const mid=v()
function guard(nodes,field,length){
  for(const n of nodes)n.move.setScalar(0)
  let near=nodes
  for(let pass=0;pass<8&&near.length;pass++){
    const next=new Set()
    function push(a,weight,d,amount){
       if(a){
         a.move.addScaledVector(d,amount*weight).addScaledVector(a.axis,-.83*d.dot(a.axis)*amount*weight)
         a.level+=weight*weight
         next.add(a)
       }
    }
    for(const n of near){n.move.setScalar(0);n.level=0}
    const interior=pass===0
    for(const a of near){
      const {i,path}=a,b=path[i+1]
      const goal=Math.min(.0018,.00062+.19*a.radius)
      const zone=interior?Math.max(.004,.5*a.radius,(-a.u>.84*length?.011:0)):goal+.0012
      const force=(u,gap,d)=>{
        if(gap>=goal-.00005)return
        const r=Math.min(.004,goal-gap)
        if(u===0){
          push(a,1,d,r)
          push(path[i-1],.34,d,r)
          push(b,.34,d,r)
        }else{
          push(a,(1-u)*1.25,d,r)
          push(b,u*1.25,d,r)
        }
      }
      field.clear(a.at,zone,(gap,d)=>force(0,gap,d))
      if(!b)continue
      mid.lerpVectors(a.at,b.at,.5)
      field.clear(mid,interior?goal+.0018:goal+.0005,(gap,d)=>force(.5,gap,d))
      if(!interior||a.u>.25*length){
        for(const u of [.25,.75]){
          mid.lerpVectors(a.at,b.at,u)
          field.clear(mid,goal+.0012,(gap,d)=>force(u,gap,d))
        }
      }
    }
    for(const n of next){
      n.at.addScaledVector(n.move,1/Math.max(1.25,n.level*1.28))
      n.move.setScalar(0);n.level=0
    }
    near=[...next]
  }
}

export const plateauWeight=t=>unit((t-.75)*8)*unit((1.08-t)*9)

export function route(nodes,paths,field,rest,length){
  if(rest)pack(nodes,paths,field)
  else{
    for(const n of nodes){
      n.at.addScaledVector(n.x,n.rest.x).addScaledVector(n.z,n.rest.z).addScaledVector(n.axis,n.rest.y)
      if(n.plateau)n.at.lerp(n.plateau,plateauWeight(-n.u/length))
    }
    for(const path of paths)corridor(path,field,length)
  }
  guard(nodes,field,length)
  if(rest)for(const n of nodes){
    diff.subVectors(n.at,n.target)
    n.rest.set(diff.dot(n.x),diff.dot(n.axis),diff.dot(n.z))
    if(-n.u>length*.75)n.plateau=n.at.clone()
  }
}
