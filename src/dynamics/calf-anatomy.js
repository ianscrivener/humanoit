import {Vector3} from 'three'
import {createLowerLegAnatomy} from '../extremities/lower-leg-anatomy.js'

// Bind the schematic inspector to the solved volume, once per resolution.
// Invert the concentric section interpolation at each rest landmark. This
// is a display interpolation, not a second set of muscle forces.
function embed(volume,parts,basis){
  const {rows,sides,node,mesh}=volume
  const rest=mesh.rest,bindings=[],v=new Vector3()
  const bottom=rest[1],step=(rest[3*node(rows,0,0)+1]-bottom)/rows
  for(const {positions:p,kind} of parts){
    if(kind==='bone')continue
    for(let k=0;k<p.length;k+=3){
      v.fromArray(p,k).sub(basis.ankle)
      const y=(v.dot(basis.up)-bottom)/step
      if(y<=0||y>=rows)continue
      const x=v.dot(basis.out),z=v.dot(basis.front),row=Math.floor(y),h=y-row
      const value=(i,r,d)=>{
        const a=3*node(row,i,r)+d,b=3*node(row+1,i,r)+d
        return rest[a]*(1-h)+rest[b]*h
      }
      function ellipse(r){
        const x1=value(0,r,0),x0=value(sides/2,r,0)
        const z1=value(sides/4,r,2),z0=value(3*sides/4,r,2)
        return [(x1+x0)/2,(z1+z0)/2,(x1-x0)/2,(z1-z0)/2]
      }
      const rings=[0,1,2,3].map(ellipse)
      const radius=([u,v,w,d])=>((x-u)/w)**2+((z-v)/d)**2
      if(radius(rings[0])<=1)continue
      const r=radius(rings[1])<=1?0:radius(rings[2])<=1?1:2
      const a=rings[r],b=rings[r+1]
      let lo=0,hi=1,angle
      for(let j=0;j<12;j++){
        const f=(lo+hi)/2
        const u=(x-a[0]-f*(b[0]-a[0]))/(a[2]+f*(b[2]-a[2]))
        const w=(z-a[1]-f*(b[1]-a[1]))/(a[3]+f*(b[3]-a[3]))
        angle=Math.atan2(w,u)*sides/(2*Math.PI)
        if(u*u+w*w>1)lo=f
        else hi=f
      }
      const i=Math.floor(angle),weights=[],ids=[]
      for(const m of [0,1])for(const n of [0,1])for(const o of [0,1]){
        weights.push((m?h:1-h)*(n?angle-i:1-angle+i)*(o?hi:1-hi))
        ids.push(3*node(row+m,i+n,r+o))
      }
      bindings.push({p,k,ids,weights})
    }
  }
  return ({out,up,front},x)=>{
    for(const {p,k,ids,weights} of bindings){
      let a=0,b=0,c=0
      for(let j=0;j<8;j++){
        const i=ids[j],w=weights[j]
        a+=w*x[i];b+=w*x[i+1];c+=w*x[i+2]
      }
      p[k]+=out.x*a+up.x*b+front.x*c
      p[k+1]+=out.y*a+up.y*b+front.y*c
      p[k+2]+=out.z*a+up.z*b+front.z*c
    }
  }
}

export function calfAnatomy(body,rest,side,leg){
  const model=createLowerLegAnatomy(body,side,rest,96)
  const passive={drive:{soleus:0,gastro:0,achilles:0,anterior:0,lateral:0,slide:0}}
  const calfMotion=[passive,passive]
  let bound,transfer
  function update(frame,after){
    if(!after){model.update(frame.source);return}
    if(bound!==frame.owner){
      model.update({...rest,calfMotion})
      bound=frame.owner
      transfer=embed(bound,model.parts,leg.basis)
    }
    model.update({...frame.source,positions:frame.reference,calfMotion})
    transfer(frame.space,frame.tissue.displacement)
  }
  return {parts:model.parts,update}
}
