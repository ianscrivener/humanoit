import {Matrix4,Vector3} from 'three'
import {overlap} from '../math/triangle-overlap.js'

// Keep each support fixed in its own frame. The grid only rules out
// distant triangles; it does not sample or smooth the articular surface.
function support(fixed,femur,{knee,length},x,y,z){
  const toLocal=new Matrix4().makeBasis(x,y,z).setPosition(knee).invert()
  const inverse=new Matrix4(),pose=new Matrix4()
  const {bind,part}=fixed,offset=bind.length
  const p=new Float64Array(offset+femur.bind.length)
  const side=12,scale=side/(.25*length)
  const bins=Array.from({length:side*side},()=>[])
  const bin=t=>Math.max(0,Math.min(side-1,Math.floor(t*scale+side/2)))
  const v=new Vector3()
  let top=-Infinity
  for(let i=0;i<offset;i+=3){
    v.fromArray(bind,i).applyMatrix4(toLocal).toArray(p,i)
    top=Math.max(top,v.y)
  }
  const indices=part.indices
  for(let k=0;k<indices.length;k+=3){
    const a=3*indices[k],b=3*indices[k+1],c=3*indices[k+2]
    const h=Math.max(p[a+1],p[b+1],p[c+1])
    if(h<top-.072*length)continue
    const x0=Math.min(p[a],p[b],p[c]),x1=Math.max(p[a],p[b],p[c])
    const z0=Math.min(p[a+2],p[b+2],p[c+2]),z1=Math.max(p[a+2],p[b+2],p[c+2])
    const det=(p[b]-p[a])*(p[c+2]-p[a+2])-(p[c]-p[a])*(p[b+2]-p[a+2])
    if(!det)continue
    const face={a,b:det<0?b:c,c:det<0?c:b,h,x0,x1,z0,z1,seen:0}
    for(let j=bin(z0);j<=bin(z1);j++)for(let i=bin(x0);i<=bin(x1);i++)bins[j*side+i].push(face)
  }
  for(const cell of bins)cell.sort((a,b)=>b.h-a.h)
  const g=femur.part.indices,space=.0004*length
  let visit=0
  return (base,thigh)=>{
    inverse.makeRotationFromQuaternion(base.q).setPosition(base.shift).invert()
    pose.makeRotationFromQuaternion(thigh.q).setPosition(thigh.shift).premultiply(inverse).premultiply(toLocal)
    let best=-space
    for(let i=0;i<femur.bind.length;i+=3)v.fromArray(femur.bind,i).applyMatrix4(pose).toArray(p,i+offset)
    for(let k=0;k<g.length;k+=3){
      const a=offset+3*g[k],b=offset+3*g[k+1],c=offset+3*g[k+2]
      const h=Math.min(p[a+1],p[b+1],p[c+1])
      if(h>=top-best)continue
      const x0=Math.min(p[a],p[b],p[c]),x1=Math.max(p[a],p[b],p[c])
      const z0=Math.min(p[a+2],p[b+2],p[c+2]),z1=Math.max(p[a+2],p[b+2],p[c+2])
      const det=(p[b]-p[a])*(p[c+2]-p[a+2])-(p[c]-p[a])*(p[b+2]-p[a+2])
      if(!det)continue
      const last=bin(x1),end=bin(z1)
      visit++
      for(let j=bin(z0);j<=end;j++)for(let i=bin(x0);i<=last;i++){
        for(const f of bins[j*side+i]){
          if(h>=f.h-best)break
          if(f.seen===visit||x0>f.x1||x1<f.x0||z0>f.z1||z1<f.z0)continue
          f.seen=visit
          best=overlap(p,a,det>0?b:c,det>0?c:b,f.a,f.b,f.c,best)
        }
      }
    }
    return best+space
  }
}

// Use the fitted faces, not a single glide amplitude for all body
// shapes. Only translate rigid atlas parts, never the character joints.
export function bindKneeClearance(bindings,{out,up,front,length,knee},pivots){
  const find=id=>bindings.find(b=>b.part.id===id)
  const f=find('femur'),t=find('tibia'),p=find('patella')
  if(!f||!t)return ()=>{}
  const axis=front.clone().negate(),dir=new Vector3()
  const plateau=support(t,f,{knee,length},out,up,front)
  const cap=p&&support(p,f,{knee,length},out,axis,up)
  const calf=pivots.get('calf'),thigh=pivots.get('thigh'),patella=pivots.get('patella')
  // Interpolating joint positions shortens the shin between keys,
  // while the atlas bones rotate at their fitted length. Allow about
  // 11 mm of correction on a 400 mm shin, never an unbounded shove.
  const limit=.027*length
  return ()=>{
    // Resolve the two contacts in sequence, including off-axis poses.
    // The patella sees the corrected femur.
    const lift=Math.min(limit,plateau(calf,thigh))
    if(lift)thigh.shift.addScaledVector(dir.copy(up).applyQuaternion(calf.q),lift)
    if(cap){
      const slide=Math.min(limit,cap(patella,thigh))
      if(slide)patella.shift.addScaledVector(dir.copy(front).applyQuaternion(patella.q),slide)
    }
  }
}
