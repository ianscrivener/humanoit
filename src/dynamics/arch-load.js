import {Quaternion,Vector3} from 'three'
import {clamp} from '../math/mesh.js'

// A fitted foot in a material basis: x out, y up, z forward, origin at
// the talocrural joint. Reflect the whole basis, not the rotation signs,
// on the contralateral side. Lengths are metres and angles are radians.
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z)
const transverse=v(1),long=v(0,0,1),up=v(0,1)
const ray=i=>'metatarsal'+(i+1)
const cuneiform=['medialCuneiform','intermediateCuneiform','lateralCuneiform']
export const linkCount=18

// One medial and one lateral column with a common arch mode. Other
// coordinates: subtalar rotation, differential midtarsal bend, torsion,
// abduction, three cuneiform hinges and two axes at each TMT joint.
export function footLinks({span,width,height,heads}){
  const scale=span/.14
  const p=(x,y,z)=>v(x*width,y*height,z*span)
  const heel=p(0,-.73,-.31),hind=p(.015,-.235,-.03)
  const inside=p(-.095,-.36,.263),outside=p(.186,-.54,.267)
  const head=heads??[-.32,-.115,.075,.246,.41].map((x,i)=>p(x,-.72,[1.075,1.06,1,.946,.847][i]))
  const bases=head.map((h,i)=>p(h.x/width*.74,-.48-.055*i,[.54,.55,.53,.473,.427][i]))
  const necks=bases.slice(0,3).map((b,i)=>b.clone().lerp(inside,.44+.05*i))
  const bones=[]
  function link(id,parent,origin,...turns){
    bones.push({id,parent,origin,turns})
  }
  // A fixed heel, not a rolling contact or a prescribed ankle pose.
  link('calcaneus',null,heel)
  link('talus','calcaneus',hind,[1,v(-.22,.61,.76).normalize(),-1])
  link('navicular','talus',inside,[0,transverse,-1],[2,transverse,-1],[3,long,1],[4,up,-1])
  link('cuboid','calcaneus',outside,[0,transverse,-1],[2,transverse,1],[3,long,-.72],[4,up,1])
  for(const [i,name] of cuneiform.entries())
    link(name,'navicular',necks[i],[5+i,v(-1,.15*(i-1),.23*(i-1)).normalize(),1])
  for(const [i,b] of bases.entries())
    link(ray(i),cuneiform[i]??'cuboid',b,[8+2*i,transverse,-1],[9+2*i,up,1])

  // Axial bundles between LOCAL attachment sites, not springs between
  // mesh centres. Rest geometry owns the zero lengths; coefficients and
  // slack are model parameters, not fitted in-vivo ligament properties.
  const ties=[]
  function tie(name,a,from,b,to,k,slack=.004){
    const length=from.distanceTo(to)
    if(length<.001)return
    ties.push({name,a,from,b,to,length,free:length*(1+slack),k:k*scale**2})
  }
  const medial=p(-.126,-.744,-.055),lateral=p(.135,-.82,-.12)
  tie('spring','calcaneus',medial,'navicular',p(-.20,-.61,.37),1250)
  tie('shortPlantar','calcaneus',lateral,'cuboid',p(.24,-.80,.36),970)
  tie('longPlantar','calcaneus',lateral,ray(4),bases[4].clone().add(p(0,-.12,.11)),1080)
  tie('bifurcate','calcaneus',p(.04,-.29,.1),'navicular',p(-.06,-.18,.37),500)
  tie('dorsalCuboid','calcaneus',p(.17,-.4,.07),'cuboid',p(.22,-.39,.4),485)
  tie('interosseous','talus',p(-.08,-.12,-.006),'calcaneus',p(.12,-.42,.046),1140)
  tie('cuneocuboid',cuneiform[2],p(.073,-.54,.42),'cuboid',p(.25,-.65,.41),780)
  tie('Lisfranc',cuneiform[0],p(-.22,-.52,.451),ray(1),bases[1].clone().add(p(0,0,.043)),1230)
  for(const [i,h] of head.entries()){
    const from=heel.clone().add(p((i-2)*.036,-.103,0))
    const to=h.clone().add(p(0,-.135,0))
    tie('plantar'+(i+1),'calcaneus',from,ray(i),to,[1290,945,800,630,490][i],.005)
    if(i)tie('transverse'+i,ray(i-1),head[i-1],ray(i),h,580)
  }
  // Material points below each head. The vertical test forces stay
  // attached to these points even when the foot leaves the rest plane.
  const pads=head.map(h=>h.clone().setY(-height))
  return {bones,ties,pads,head,heel,span,width,height,scale}
}

// The derivative of a point on a descendant body is the sum of the
// screws on its path. Storing axes at the actual joint centres lets
// forces applied to two attachments cancel in any common parent.
function articulate(model,q){
  const links={}
  for(const {id,parent,origin,turns} of model.bones){
    const base=links[parent]
    const rotation=base?base.rotation.clone():new Quaternion()
    const centre=origin.clone().applyQuaternion(rotation)
    if(base)centre.add(base.shift)
    const path=base?base.path.slice():[]
    for(const [j,unit,ratio] of turns){
      const axis=unit.clone().applyQuaternion(rotation).multiplyScalar(ratio)
      path.push({j,axis,centre})
      rotation.multiply(new Quaternion().setFromAxisAngle(unit,ratio*q[j]))
    }
    const shift=centre.clone().sub(origin.clone().applyQuaternion(rotation))
    links[id]={rotation,shift,path}
  }
  return links
}

export const attach=(link,p)=>p.clone().applyQuaternion(link.rotation).add(link.shift)

// r = Jᵀ·f, the exact moment associated with every coordinate.
function addMoments(r,link,p,f,w=1){
  for(const {j,axis,centre} of link.path){
    const x=p.x-centre.x,y=p.y-centre.y,z=p.z-centre.z
    r[j]+=w*(axis.x*(y*f.z-z*f.y)+axis.y*(z*f.x-x*f.z)+axis.z*(x*f.y-y*f.x))
  }
}

// Tension-only attachments. Return the stored energy and its negative
// derivative together, using the same deformed length and moment arms.
function restraints(model,links){
  const torque=new Float64Array(linkCount),row=torque.slice()
  const tangent=new Float64Array(linkCount**2)
  let energy=0
  for(const t of model.ties){
    const a=links[t.a],b=links[t.b]
    const p=attach(a,t.from),q=attach(b,t.to)
    const d=q.clone().sub(p),length=d.length()
    const stretch=Math.max(0,length-t.free),e=stretch/t.length
    const force=t.k*e*(1+8*e)
    const work=stretch*t.k*e*(.5+8*e/3)
    if(!stretch)continue
    energy+=work
    d.multiplyScalar(1/Math.max(length,1e-9))
    row.fill(0)
    addMoments(row,a,p,d,-1)
    addMoments(row,b,q,d)
    const k=t.k*(1+16*e)/t.length
    for(let i=0;i<linkCount;i++)if(row[i]){
      torque[i]-=row[i]*force
      for(let j=0;j<linkCount;j++)tangent[i*linkCount+j]+=k*row[i]*row[j]
    }
  }
  return {torque,energy,tangent}
}

// Rotational stiffness (N m / rad) and stops (rad). The scale factor
// makes a geometrically similar foot respond alike at equal pressure.
const law=[
  [63,-.034,.19],[192,-.083,.083],[232,-.068,.068],[136,-.055,.055],[188,-.042,.042],
  ...[0,1,2].map(i=>[i===1?337:263,-.042,.052]),
  ...[0,1,2,3,4].flatMap(i=>[[i===1?298:230,-.053,.063],[108,-.03,.03]])
]

export function archEnergy(model,loads,firmness,q){
  const links=articulate(model,q)
  const {torque,energy,tangent}=restraints(model,links)
  for(let i=0;i<tangent.length;i++)tangent[i]*=firmness
  const moment=v(),lift=[]
  const factor=firmness*model.scale**3
  let stored=energy*firmness,work=0
  for(let j=0;j<linkCount;j++){
    const k=law[j][0]*factor
    tangent[j*linkCount+j]+=k
    torque[j]=firmness*torque[j]-k*q[j]
    stored+=.5*k*q[j]*q[j]
  }
  for(const [i,point] of model.pads.entries()){
    const link=links[ray(i)],p=attach(link,point)
    lift.push(p.y-point.y)
    work+=loads[i]*lift[i]
    addMoments(torque,link,p,up,loads[i])
    moment.x+=(p.z-model.heel.z)*loads[i]
    moment.z-=(p.x-model.heel.x)*loads[i]
  }
  return {links,torque,tangent,lift,moment,stored,potential:stored-work}
}

// Minimise potential, starting from rest for every slider position.
// At a stop only a moment pointing back into the range is a residual.
export function solveArch(model,loads,firmness=1){
  if(!(firmness>0&&Number.isFinite(firmness))||loads.length!==5||!loads.every(f=>Number.isFinite(f)&&f>=0))
    throw new RangeError('Expected a positive stiffness and five non-negative forces')
  const q=new Float64Array(linkCount),step=q.slice()
  let state=archEnergy(model,loads,firmness,q)
  const reaction=-loads.reduce((a,b)=>a+b,0)
  for(let iter=0;iter<=64;iter++){
    const {torque,tangent}=state
    let residual=0,stops=0
    for(const [i,[,lo,hi]] of law.entries()){
      if(q[i]===lo||q[i]===hi){
        stops++
        if(q[i]===lo?torque[i]<0:torque[i]>0)continue
      }
      residual=Math.max(residual,Math.abs(torque[i]))
    }
    if(residual<1e-6||iter===64)
      return {...state,q,residual,stops,reaction}
    // Approximately solve a bounded quadratic using joint and cable
    // stiffness. Accept the step against the true nonlinear energy.
    step.fill(0)
    for(let sweep=0;sweep<16;sweep++)for(let i=0;i<linkCount;i++){
      let rhs=torque[i]
      const row=i*linkCount
      for(let j=0;j<linkCount;j++)if(i!==j)rhs-=tangent[row+j]*step[j]
      step[i]=clamp(rhs/tangent[row+i],law[i][1]-q[i],law[i][2]-q[i])
    }
    const slope=step.reduce((s,d,i)=>s+d*torque[i],0)
    let a=1
    for(;a>=1e-8;a*=.5){
      const pose=q.map((x,i)=>clamp(x+a*step[i],law[i][1],law[i][2]))
      const trial=archEnergy(model,loads,firmness,pose)
      if(trial.potential<=state.potential-.15*a*slope+1e-14){
        q.set(pose)
        state=trial
        break
      }
    }
    if(a<1e-8)return {...state,q,residual,stops,reaction}
  }
}

// Coordinates of the digit joints can be missing on a reduced rig.
// Use centres only if all five are ordered and clear of the tarsus.
export function fittedHeads(heads,span){
  if(heads.length===5&&heads.every((p,i)=>p&&Math.abs(p.x)<span&&Math.abs(p.y)<1.1*span&&
    p.z>.64*span&&p.z<1.45*span&&
    (!i||p.x-heads[i-1].x>.025*span)))return heads
}

export function footAxes(ankle,ball,index){
  const length=Math.max(.035,Math.hypot(ball.x-ankle.x,ball.z-ankle.z))
  const forward=ball.clone().sub(ankle).setY(0)
  if(forward.lengthSq()<1e-8)forward.z=1
  forward.normalize()
  const out=v(forward.z,0,-forward.x).multiplyScalar(index?-1:1)
  const width=clamp(length*.73,.045,.19)
  return {out,forward,up:v(0,1),width,length}
}
