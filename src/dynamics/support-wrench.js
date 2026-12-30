// One ground plane, two compliant soles. Only feet marked as supporting
// may deliver a wrench. Infeasible parts remain visible on the clip.
import {sub,sumWrench,proximalLoads,rootDriver} from './body-momentum.js'

// At a fixed tilt, solve normal compression first. The primitive of
// F = H + H (s/depth)^4 with H proportional to s^(3/2) is
// s (H / 2.5 + (F - H) / 6.5). Removing the work of the prescribed
// wrench gives a convex potential whose gradient is the CoP residual.
// Use it to limit a Newton step: two feet far apart can otherwise move
// all support from one foot to the other on every iteration.
function pressure(pads,total,x,z,a,b){
  let high=-Infinity,peak
  for(const p of pads){
    p.depth=p.start+a*p.x+b*p.z
    if(p.depth>high){high=p.depth;peak=p.cell}
  }
  // The first pad alone bounds the required compression from above.
  // Try up to 4 mm first and expand on heavy loads.
  let lo=-high,hi=lo+.001*Math.min(4,(total/(2.35*peak.k))**(2/3))
  // Approach from above; the law is monotone convex in compression.
  // Use the tangent and the primitive of the *same* force at each pad.
  let sink=hi
  for(let j=0;j<38;j++){
    let n=0,k=0,sx=0,sz=0,xx=0,zz=0,xz=0,cx=0,cz=0,energy=0
    for(const p of pads){
      const c=p.cell,s=Math.max(0,p.depth+sink)
      c.sink=s
      if(!s){c.normal=0;continue}
      const mm=s*1000,depth=c.id<4?9:c.id<7?6:5
      const h=2.35*c.k*mm*Math.sqrt(mm),r=mm/depth,e=h*r*r*r*r
      const f=h+e,w=(1.5*h+5.5*e)/s
      c.normal=f
      k+=w;sx+=w*p.x;sz+=w*p.z
      xx+=w*p.x*p.x;xz+=w*p.x*p.z;zz+=w*p.z*p.z
      n+=f;cx+=f*p.x;cz+=f*p.z
      energy+=s*(h/2.5+e/6.5)
    }
    if(Math.abs(n-total)<1e-9*total||j===37){
      for(const p of pads)p.cell.normal*=total/n
      return {a,b,cx:cx/n,cz:cz/n,potential:energy/total-sink-a*x-b*z,
        xx:(xx-sx*sx/k)/n+.0001,zz:(zz-sz*sz/k)/n+.0001,xz:(xz-sx*sz/k)/n}
    }
    if(n<total&&sink===hi){
      hi+=hi-lo;sink=hi
    }else{
      if(n<total)lo=sink
      else hi=sink
      const next=sink+(total-n)/k
      sink=next>lo&&next<hi?next:(lo+hi)*.5
    }
  }
}

const tiltLimit=.055
function tiltStep({xx,zz,xz,a,b},dx,dz){
  // The Schur complement of the common sink is a tangent-weighted
  // covariance. Project in that metric, not radially in angle space.
  const u=dx+xx*a+xz*b,v=dz+xz*a+zz*b
  function solve(reg){
    const d=(xx+reg)*(zz+reg)-xz*xz
    a=(u*(zz+reg)-v*xz)/d;b=(v*(xx+reg)-u*xz)/d
    return a*a+b*b>tiltLimit*tiltLimit
  }
  if(solve(0)){
    let l=0,h=Math.hypot(u,v)/tiltLimit
    for(let j=0;j<23;j++){
      const m=(l+h)*.5
      if(solve(m))l=m
      else h=m
    }
    solve(h)
  }
  return {a,b}
}

function distribute(pads,total,x,z){
  const at=(a,b)=>pressure(pads,total,x,z,a,b)
  let s=at(0,0)
  for(let j=0;j<20;j++){
    const dx=x-s.cx,dz=z-s.cz
    if(dx*dx+dz*dz<1e-12)break
    const {a,b}=tiltStep(s,dx,dz)
    const da=a-s.a,db=b-s.b
    if(da*da+db*db<1e-14)break
    const slope=dx*da+dz*db
    if(!(slope>0))break
    let next
    // The tilt disc is convex, so these trials stay admissible.
    for(let t=1;t>=1/1024;t*=.5){
      const q=at(s.a+t*da,s.b+t*db)
      if(q.potential<s.potential-1e-4*t*slope){next=q;break}
    }
    if(!next){
      at(s.a,s.b) // a rejected trial must not leak its forces
      break
    }
    s=next
  }
  return s
}

// The common shear field gives the requested net force, subject to
// Coulomb friction. A pressure-weighted vortex adds a *pure* yaw moment;
// limit its amplitude by the first individual cone, not an average cone.
function traction(pads,n,cx,cz,x,z,yaw,mu){
  const gain=Math.min(1,mu*n/Math.max(1e-10,Math.hypot(x,z)))/n
  const u=x*gain,v=z*gain
  let radius=0
  for(const p of pads)radius+=p.cell.normal*((p.x-cx)**2+(p.z-cz)**2)
  const twist=radius>1e-10?(yaw-n*(cz*u-cx*v))/radius:0
  let scale=1
  const spare=Math.max(0,mu*mu-u*u-v*v)
  for(const p of pads){
    if(!p.cell.normal)continue
    const dx=(p.z-cz)*twist,dz=(cx-p.x)*twist
    const dot=dx*u+dz*v,t=dx*dx+dz*dz
    if(t>1e-14)scale=Math.min(scale,(Math.sqrt(dot*dot+t*spare)-dot)/t)
  }
  for(const p of pads){
    const {cell,x,z}=p
    cell.force=[cell.normal*(u+scale*twist*(z-cz)),cell.normal,
      cell.normal*(v+scale*twist*(cx-x))]
  }
}

// The vertical component and the two tilts determine the pressure
// field. Missing contact, a centre outside the soles and limited shear
// all leave a residual. Never add the residual back to the feet.
export function groundSupport(body,soles,contact,mu,previous,total=Math.max(0,body.force[1])*Math.max(...contact)){
  const {centre,force,moment}=body
  const pads=[],contacts=[[],[]]
  let floor=Infinity
  for(const [i,sole] of soles.entries())if(contact[i]>0)floor=Math.min(floor,sole.floor)
  let cop
  if(total>1e-8&&Number.isFinite(floor)){
    for(const [i,sole] of soles.entries()){
      if(!(contact[i]>0))continue
      for(const {x,y,z,k,name,id} of sole.patches){
        if(!(k>0))continue
        const cell={id,name,p:[x,floor,z],k:k*contact[i]}
        contacts[i].push(cell)
        pads.push({x:x-centre[0],z:z-centre[2],cell,start:floor-y})
      }
    }
    const h=centre[1]-floor
    const x=(moment[2]-h*force[0])/total,z=(-moment[0]-h*force[2])/total
    if(pads.length){
      const {cx,cz}=distribute(pads,total,x,z)
      cop=[centre[0]+cx,floor,centre[2]+cz]
      traction(pads,total,cx,cz,force[0],force[2],moment[1],mu)
    }
  }
  const applied=sumWrench(contacts.flat(),centre)
  const residual={force:sub(body.force,applied.force),moment:sub(body.moment,applied.moment)}
  const transfer=proximalLoads(body,contacts)
  const driver=rootDriver(body,transfer.pelvis,previous?.driver)
  return {contacts,cop,applied,residual,transfer,driver}
}
