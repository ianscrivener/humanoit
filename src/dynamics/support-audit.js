import {clamp} from '../math/mesh.js'
import {lowerLeg} from '../extremities/lower-leg.js'
import {fittedAnkleUnits} from './calf-load.js'
import {solveAnkle} from './ankle-mechanics.js'
import {bindBody,bodyMomentum,centredMomentum,carrySettings,sub,sumWrench} from './body-momentum.js'
import {fitSole} from './sole-samples.js'
import {normalSupport} from './support-impulse.js'
import {groundSupport} from './support-wrench.js'

// Positive in plantar flexion. Work is computed at the observed joint,
// not between the end points of a multi-joint contractile element. Retain
// the numerical defect separately; it is not another muscle or a driver.
export function ankleWork(units,pose,last){
  const motor=solveAnkle(units,pose,last?.motor)
  const dt=pose.time-last?.motor.time
  const previous=dt>0&&dt<=.12?last:null
  const dq=previous?motor.angle-previous.motor.angle:0
  let active=0,passive=0
  for(const fibre of motor.fibres){
    active+=fibre.arm*fibre.active
    passive+=fibre.arm*fibre.passive
  }
  const terms={demand:pose.moment,active,passive,defect:motor.torque-active-passive,assist:motor.residual}
  const work={}
  for(const [name,value] of Object.entries(terms)){
    const step=previous ? .5*dq*(previous.terms[name]+value):0
    work[name]=(previous?.work[name]??0)+step
  }
  return {motor,terms,work}
}

// Read only the incoming clip. Post-IK feet and a previous estimate cannot
// become a new load. The engine owns history, including checkpoint restore.
export function bindSupportAudit(body,rest){
  const capture=bindBody(body,rest)
  if(!capture)return
  const legs=[0,1].map(i=>lowerLeg(body,rest,i))
  if(legs.some(x=>!x))return
  const sample=legs.map((leg,i)=>fitSole(body,rest,leg,i))
  const units=legs.map(fittedAnkleUnits)
  return (frame,time,s,trial,contact,last)=>{
    const {cargo}=carrySettings(trial)
    const mass=.70*s.weight,gravity=.0981*s.gravity
    const raw=bodyMomentum(capture(frame.joints),time,{mass,gravity,cargo},last?.raw)
    if(!raw)return
    const current={contact,friction:s.friction*.01,feet:legs.map((leg,i)=>{
      const {space}=leg.sample(frame)
      return {sole:sample[i](frame),angle:clamp(space.pitch-leg.basis.pitch,-.75,1),
        knee:clamp(space.flexion-leg.basis.flexion,-.18,2.85)}
    })}
    if(current.feet.some(x=>!x.sole.patches.length))return

    // Wait for a centred difference. The first two frames both display
    // the initial equilibrium; the first interval must not be paid twice.
    if(raw.dt&&!raw.duration)return {...last,current,raw}
    const load=centredMomentum(raw,last?.raw)
    const previous=raw.dt?last:null
    const input=previous?.current??current
    const impulse=normalSupport(load,input.contact,gravity,previous?.impulse)
    const soles=input.feet.map(x=>x.sole)
    const support=groundSupport(load,soles,input.contact,input.friction,previous,impulse.normal)
    const ankles=input.feet.map(({sole,angle,knee},i)=>{
      const foot=load.links.find(l=>l.name===(i?'foot_r':'foot_l'))
      const required=sumWrench([foot],foot.pivot)
      const external=sumWrench(support.contacts[i],foot.pivot)
      const m=sub(required.moment,external.moment)
      const moment=m[0]*sole.axis[0]+m[1]*sole.axis[1]+m[2]*sole.axis[2]
      const ankle=ankleWork(units[i],{angle,knee,time:load.time,moment},previous?.ankles[i])
      return {...ankle,vertical:external.force[1]}
    })
    return {raw,current,body:load,...support,ankles,impulse}
  }
}
