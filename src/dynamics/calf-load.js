import {clamp,smooth} from '../math/mesh.js'
import {linkMomentum,sumWrench} from './body-momentum.js'
import {footAxis} from './sole-samples.js'
import {segments,ankleUnits,solveAnkle} from './ankle-mechanics.js'

// Imported clips may not provide loads or run the Dynamics IK pass.
// Share the available weight between the supporting feet, including a
// foot whose visual response is disabled. Flight cannot create support.
export function bindStance({anchor,jointNames}){
  const soles=[[],[]]
  for(let k=0;k<anchor.length;k+=3)if(anchor[k+1]<.055)soles[anchor[k]>0?0:1].push(k+1)
  const [a,b,l,r]=['foot_l','foot_r','thigh_l','thigh_r'].map(id=>3*jointNames.indexOf(id))
  if(Math.min(a,b,l,r)<0||soles.some(s=>!s.length))return ()=>undefined
  return ({positions,joints:j,seated})=>{
    const [left,right]=soles.map(indices=>{
      let y=Infinity
      for(const i of indices)y=Math.min(y,positions[i])
      return smooth(.027,.003,y)
    })
    const x=j[a]-j[b],z=j[a+2]-j[b+2]
    const u=(j[l]+j[r]-j[a]-j[b])*.5,v=(j[l+2]+j[r+2]-j[a+2]-j[b+2])*.5
    const balance=clamp(.5+(x*u+z*v)/Math.max(.015,x*x+z*z),.02,.98)
    const first=left*balance,second=right*(1-balance)
    const load=(seated?.36:2)*Math.max(left,right)/Math.max(.001,first+second)
    return [first*load,second*load]
  }
}

// Integrate the relative plantar pressure over projected triangle area.
// This gives only a centre of pressure, not the magnitude of the force.
function soleArea(body,leg){
  const selected=new Set(leg.map.filter(i=>body.anchor[3*i+1]<.055))
  const faces=[],tri=body.triangles
  for(let i=0;i<tri.length;i+=3){
    if(selected.has(tri[i])&&selected.has(tri[i+1])&&selected.has(tri[i+2]))
      faces.push(tri[i],tri[i+1],tri[i+2])
  }
  function center(p,pressure){
    let total=0,x=0,z=0
    for(let i=0;i<faces.length;i+=3){
      const a=faces[i]*3,b=faces[i+1]*3,c=faces[i+2]*3
      if(p[a+1]>.025&&p[b+1]>.025&&p[c+1]>.025)continue
      const area=Math.abs((p[b]-p[a])*(p[c+2]-p[a+2])-(p[c]-p[a])*(p[b+2]-p[a+2]))
      for(let j=i;j<i+3;j++){
        const k=3*faces[j]
        if(p[k+1]>.025)continue
        const w=area*(pressure?pressure[faces[j]]??0:smooth(.022,.003,p[k+1]))
        total+=w;x+=p[k]*w;z+=p[k+2]*w
      }
    }
    if(total>1e-12)return [x/total,0,z/total]
  }
  // Estimate contact only if the complete pressure map gave no support.
  return (p,pressure,estimate=false)=>{
    const cop=pressure?center(p,pressure):undefined
    return cop??(estimate?center(p):undefined)
  }
}

// The lab and playback use the same material sections and moment arms.
// Increasing the outer fat layer must not increase the force capacity.
export function fittedAnkleUnits(leg){
  const [,,w,d]=leg.section(.65)
  return ankleUnits(leg.basis.length,w*d/.00375,leg.layout.offsets)
}

export function ankleSystem(body,rest,leg){
  const units=fittedAnkleUnits(leg)
  const foot=leg.ids.ball*3
  const length=Math.hypot(...Array.from(rest.joints.slice(foot,foot+3),(v,i)=>v-rest.joints[3*leg.ids.foot+i]))
  return {units,foot,length,sole:soleArea(body,leg)}
}

const scale=(n,max=2)=>Number.isFinite(n)?clamp(n*.01,0,max):1

const lever=(p,q,axis)=>(p[2]-q[2])*axis[0]-(p[0]-q[0])*axis[2]

// A rolled foot and its shank need not share a transverse axis. Apply
// the same sole force to both free bodies before resolving each moment.
function balanceLeg(links,ankle,knee,ball,ankleAxis,shinAxis,cop,force,gravity,time,last){
  const elapsed=time-last?.time,dt=elapsed>0&&elapsed<=.12?elapsed:0
  const span=dt&&last.dt ? .5*(dt+last.dt):0
  function segment(a,b,{center,mass,inertia},before){
    const d=b.map((v,i)=>v-a[i]),length=Math.hypot(...d)||1
    const p=a.map((v,i)=>v+center*d[i])
    // Keep angular history per unit inertia. A live weight edit changes
    // strength of the reaction, not the measured velocity or sway clock.
    const link=linkMomentum(p,d.map(x=>x/length),mass,1,0,dt,span,before)
    link.dt=dt
    link.mass=mass
    if(span)link.spin=link.spin.map(x=>x*inertia)
    return link
  }
  const distal=segment(ankle,ball,links.foot,last?.distal)
  const proximal=segment(knee,ankle,links.shank,last?.proximal)
  // The acceleration belongs to the middle key, not the newest one.
  // Use those lever arms for inertia; keep gravity and sole load live.
  function load(parts,pivot,axis,priorPivot,priorAxis){
    let x=0,y=-force,moment=lever(cop,pivot,axis)*force
    for(const l of parts){
      y+=l.mass*gravity
      moment-=lever(l.p,pivot,axis)*l.mass*gravity
    }
    if(span){
      const moving=parts.map((l,i)=>({p:(i?last.proximal:last.distal).p,force:l.force,spin:l.spin}))
      const w=sumWrench(moving,priorPivot)
      x=w.force[2]*priorAxis[0]-w.force[0]*priorAxis[2]
      y+=w.force[1]
      moment+=w.moment[0]*priorAxis[0]+w.moment[1]*priorAxis[1]+w.moment[2]*priorAxis[2]
    }
    return {x,y,moment}
  }
  const ankleLoad=load([distal],ankle,ankleAxis,last?.ankle,last?.ankleAxis)
  const kneeLoad=load([distal,proximal],knee,shinAxis,last?.knee,last?.shinAxis)
  return {time,dt,distal,proximal,ankle,knee,ankleAxis,shinAxis,ankleLoad,kneeLoad}
}

// Reduced playback solve: infer the ankle moment from the moving foot
// and its support. No tetrahedral mesh, inspector or atlas in the loop.
export function bindCalfLoad(body,rest,leg,index){
  const transverse=footAxis(rest,leg,index)
  const {units,foot,length,sole}=ankleSystem(body,rest,leg)
  const {basis}=leg
  return (frame,{space,load},pressure,{time,settings,solvedLoads},previous)=>{
    const ball=[frame.joints[foot],frame.joints[foot+1],frame.joints[foot+2]]
    const ankle=space.ankle.toArray(),knee=space.knee.toArray()
    const axis=transverse(frame)
    const shin=space.out.toArray().map(x=>index?-x:x)
    const angle=clamp(space.pitch-basis.pitch,-.75,1)
    const flexion=clamp(space.flexion-basis.flexion,-.18,2.85)
    const mass=70*scale(settings?.weight,3),gravity=9.81*scale(settings?.gravity)
    // Dynamics already scales solved support by weight AND gravity.
    const force=.5*Math.max(0,load)*(solvedLoads?70*9.81:mass*gravity)
    const reach=.34+.66*smooth(0,.23,angle)
    const patch=force&&sole(frame.positions,pressure,true)
    const cop=patch||
      ankle.map((v,i)=>i===1?0:v+reach*(ball[i]-v))
    const arm=lever(cop,ankle,axis)
    const links=segments(mass,length,basis.length)
    const balance=balanceLeg(links,ankle,knee,ball,axis,shin,cop,force,gravity,time,previous?.balance)
    const moment=balance.ankleLoad.moment
    const muscle=solveAnkle(units,{angle,knee:flexion,time,moment},previous?.muscle)
    // Signed support on the foot's transverse axis, positive towards
    // the first ray on either foot. The toe fallback has no edge data.
    const medialArm=patch?(index?1:-1)*((cop[0]-ankle[0])*axis[0]+(cop[2]-ankle[2])*axis[2]):0
    return {balance,muscle,force,arm,medialArm,gravity}
  }
}
