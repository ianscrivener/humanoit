// Whole-body inverse dynamics of the INPUT rig. World axes, Y up; m, kg,
// s. Fractions, centres and transverse radii: Winter table 4.1. Map the
// head joint to the ear landmark. The trunk is a fitted rectangular
// lamina (no tabulated radius); long links do not estimate axial twist.
import {clamp} from '../math/mesh.js'

export const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]]
const mul=(a,k)=>[a[0]*k,a[1]*k,a[2]*k]
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const norm=a=>Math.hypot(...a)
const unit=a=>mul(a,1/Math.max(1e-9,norm(a)))
const zero=[0,0,0]
const sides=['l','r']
const names=['thigh','calf','foot','ball','upperarm','lowerarm','hand','middle_01']
const markers=['neck_01','head',...sides.flatMap(s=>names.map(n=>n+'_'+s))]

// Offsets in the trial are centimetres relative to the hip midpoint,
// NOT world space. Keep the anthropometric mass independent of cargo.
const carryLimits={carriedMass:[0,60],carryForward:[-60,60],carrySide:[-60,60],
  carryHeight:[-30,90]}
export const carryDefaults={carriedMass:0,carryForward:20,carrySide:0,carryHeight:30}
export function carrySettings(source){
  function get(k){
    return Number.isFinite(source?.[k])?clamp(source[k],...carryLimits[k]):carryDefaults[k]
  }
  return {cargo:{kg:get('carriedMass'),front:.01*get('carryForward'),
    side:.01*get('carrySide'),height:.01*get('carryHeight')}}
}

// Bind once. A partial skeleton must not silently receive a second,
// imaginary torso, nor may mutable playback buffers become history.
export function bindBody({jointNames},rest){
  const ids=markers.map(n=>jointNames.indexOf(n))
  if(ids.some(i=>i<0))return
  function snapshot(j){
    const p={}
    for(const [i,id] of ids.entries()){
      const k=3*id
      p[markers[i]]=[j[k],j[k+1],j[k+2]]
    }
    const mid=n=>mul(add(p[n+'_l'],p[n+'_r']),.5)
    const hip=mid('thigh'),shoulder=mid('upperarm')
    const up=unit(sub(shoulder,hip)),width=sub(p.upperarm_l,p.upperarm_r)
    const front=unit(cross(width,up)),left=cross(up,front)
    if(!(norm(left)>.99))return
    const links=[]
    function link(name,a,b,fraction,t,radius){
      const line=sub(b,a)
      const r=lengths?.[links.length]??radius*norm(line)
      links.push({name,fraction,p:add(a,mul(line,t)),pivot:a,axis:unit(line),r})
    }
    link('trunk',hip,shoulder,.497,.5,1/Math.sqrt(12))
    link('head',p.neck_01,p.head,.081,1,.495)
    for(const s of sides){
      const at=n=>p[n+'_'+s]
      link('upperarm_'+s,at('upperarm'),at('lowerarm'),.028,.436,.322)
      link('forearm_'+s,at('lowerarm'),at('hand'),.016,.430,.303)
      link('hand_'+s,at('hand'),at('middle_01'),.006,.506,.297)
      link('thigh_'+s,at('thigh'),at('calf'),.100,.433,.323)
      link('shank_'+s,at('calf'),at('foot'),.0465,.433,.302)
      link('foot_'+s,at('foot'),at('ball'),.0145,.500,.475)
    }
    if(!links.every(l=>l.p.every(Number.isFinite)))return
    return {links,hip,left,front,up,width:norm(width)}
  }
  let lengths
  const fit=snapshot(rest.joints)
  if(!fit)return
  lengths=fit.links.map(l=>l.r)
  const radius=fit.width/Math.sqrt(12)
  return j=>{
    const pose=snapshot(j)
    if(pose)pose.radius=radius
    return pose
  }
}

export function sumWrench(links,about){
  let force=zero,moment=zero
  for(const l of links){
    force=add(force,l.force)
    moment=add(moment,add(l.spin??zero,cross(sub(l.p,about),l.force)))
  }
  return {force,moment}
}

// Rotation vector of the rigid carrier frame in world space. Normalise
// the sum of axis cross products by sin(theta), not by the frame rate.
// There is no recoverable direction for an instantaneous half turn.
function rotationStep(last,left,up,front){
  const a=last.left,b=last.links[0].axis,c=cross(a,b)
  const axis=add(add(cross(a,left),cross(b,up)),cross(c,front))
  const s=norm(axis)
  return s<1e-12?zero:mul(axis,Math.atan2(s,dot(a,left)+dot(b,up)+dot(c,front)-1)/s)
}

// One link, in world coordinates. Project on the desired joint axis
// after taking differences, including the vertical component of spin.
export function linkMomentum(p,axis,m,inertia,gravity,dt,span,before,extra){
  const v=dt?mul(sub(p,before.p),1/dt):zero
  const accel=span?mul(sub(v,before.v),1/span):zero
  const force=mul(add(accel,[0,gravity,0]),m)
  let angular=dt?mul(cross(before.axis,axis),inertia/dt):zero
  if(extra)angular=add(angular,extra)
  const spin=span?mul(sub(angular,before.angular),1/span):zero
  return {p,axis,v,accel,force,angular,spin}
}

// Centroidal momentum rate: sum of translation about C and of segment
// spin. The differentiated axes are world axes. Half-step velocities
// require TWO contiguous intervals; no acceleration at a seek or edit.
export function bodyMomentum(pose,time,{mass=70,gravity=9.81,cargo=carrySettings().cargo},prior){
  if(!pose||mass+cargo.kg<=0)return
  const {hip,left,front,up,radius}=pose
  const key=[mass,gravity,cargo.kg,...(cargo.kg?[cargo.front,cargo.side,cargo.height]:[])].join()
  const elapsed=time-prior?.time
  const last=prior?.key===key&&elapsed>0&&elapsed<=.12?prior:null
  const dt=last?elapsed:0,span=last?.dt ? .5*(dt+last.dt) : 0
  // Forces are differences of two half-step velocities. The conjugate
  // velocity is their average, not the newer one. Otherwise even a
  // periodic vertical translation creates artificial positive work
  // (one half m |dv|² every step), especially on keyed contacts.
  const speed=last?mul(sub(hip,last.links[0].pivot),1/dt):zero
  const omega=last?mul(rotationStep(last,left,up,front),1/dt):zero
  const duration=span
  const travel=span?mul(add(speed,last.speed),.5*span):zero
  const turn=span?mul(add(omega,last.omega),.5*span):zero
  const payload=add(hip,add(mul(front,cargo.front),add(mul(up,cargo.height),mul(left,cargo.side))))
  const total=mass+cargo.kg
  let centre=zero
  const parts=pose.links.slice()
  if(cargo.kg)parts.push({name:'cargo',p:payload,pivot:hip,r:0,axis:zero})
  const links=parts.map(({name,p,pivot,fraction,axis,r},i)=>{
    const m=name==='cargo'?cargo.kg:mass*fraction
    const before=last?.links[i]
    const extra=dt&&i===0?mul(cross(last.left,left),m*radius*radius/dt):null
    const {v,force,angular,spin}=linkMomentum(p,axis,m,m*r*r,gravity,dt,span,before,extra)
    centre=add(centre,mul(p,m/total))
    return {name,p,pivot,m,v,axis,angular,spin,force}
  })
  const wrench=sumWrench(links,centre)
  return {time,dt,key,left,links,speed,omega,travel,turn,duration,
    mass:total,person:mass,load:cargo.kg,payload,centre,...wrench}
}

// The current velocity is half a step ahead of the differentiated
// sample. Keep that newest kinematics for the next difference, but use
// the PREVIOUS geometry for all moments, contacts and ankle angles.
export function centredMomentum(now,previous){
  if(!now.dt)return now
  if(!now.duration)return previous
  const links=previous.links.map((link,i)=>({...link,force:now.links[i].force,spin:now.links[i].spin}))
  const {duration,travel,turn}=now
  return {...previous,links,dt:duration,duration,travel,turn,...sumWrench(links,previous.centre)}
}

// What if an external driver at the reference pelvis supplied the entire
// unresolved six-axis demand? Use its wrench ABOUT THE HIP, not the one
// about the COM. A contact error, filtering and an impossible authored
// flight arc can all contribute. This is neither a joint actuator nor
// a second measurement of ankle work. The result depends on world frame.
export function rootDriver({duration,travel,turn},pelvis,prior){
  const translation=dot(pelvis.force,travel),rotation=dot(pelvis.moment,turn)
  const step=translation+rotation,last=duration?prior?.work:null
  return {translation,rotation,power:duration?step/duration:0,work:{step,
    net:(last?.net??0)+step,positive:(last?.positive??0)+Math.max(0,step),
    negative:(last?.negative??0)+Math.min(0,step)}}
}

// Inward recursion independent of contact allocation. Wrenches below
// are support ON the distal subtree about its proximal joint. Adding
// the hip reactions to the upper body closes at the pelvis (up to the
// reported external residual); it is not another drive on the ankles.
export function proximalLoads(body,contacts){
  const {links}=body
  const trunk=links[0].pivot
  const upper=links.filter(l=>!(/^(foot|shank|thigh)_/.test(l.name)))
  const arms=[],hips=[]
  for(const [i,s] of sides.entries()){
    const arm=upper.filter(l=>l.name.endsWith('_'+s))
    const leg=links.filter(l=>l.name.endsWith('_'+s)&&!arm.includes(l))
    arms.push(sumWrench(arm,arm[0].pivot))
    const load=sumWrench(leg,leg[0].pivot),ground=sumWrench(contacts[i],leg[0].pivot)
    hips.push({p:leg[0].pivot,force:sub(load.force,ground.force),spin:sub(load.moment,ground.moment)})
  }
  return {arms,hips,upper:sumWrench(upper,trunk),pelvis:sumWrench([...upper,...hips],trunk)}
}
