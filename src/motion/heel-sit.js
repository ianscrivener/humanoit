import {Euler,Quaternion,Vector3} from 'three'
import {calfStiffness} from '../extremities/foot-response.js'
import {bindKneel} from '../dynamics/kneel-contact.js'
import {applyLowerLeg,lowerLeg} from '../extremities/lower-leg.js'
import {ankleBridge} from '../extremities/ankle-bridge.js'
import {seatedCrease} from '../extremities/knee-fold.js'
import {configure} from '../posing/poses.js'

const rad=Math.PI/180,axis=new Vector3(1,0,0)
const noSoleLoad=[0,0]

function legChain(body,rest,side){
  const names=['thigh','calf','foot','ball'].map(k=>body.jointNames.indexOf(k+'_'+side))
  const at=n=>new Vector3().fromArray(rest.joints,3*names[n])
  return names.map((id,i)=>{
    const v=i<2?at(i).sub(at(i+1)):new Vector3()
    const offset=Math.atan2(v.z,v.y)
    const q=new Quaternion().fromArray(rest.rotations,4*id).normalize(),inverse=q.clone().invert()
    return {length:Math.hypot(v.y,v.z),offset,depth:v.z,
      turn(d,angle,previous){
        const a=angle-offset
        const r=new Quaternion().setFromAxisAngle(axis,a-previous).premultiply(inverse).multiply(q)
        const e=new Euler().setFromQuaternion(r,'ZYX')
        d.set([e.x,e.y,e.z],id*9+3)
        return a
      }}
  })
}

// Stop at the first angle carrying the requested vertical load. If
// anatomical travel runs out first the joint retains the balance.
export function seatedLimit(load,reaction){
  let lo=90,hi=164
  if(reaction(hi)<=load)return hi
  for(let k=0;k<15;k++){
    const mid=(lo+hi)/2
    if(reaction(mid)<=load)lo=mid
    else hi=mid
  }
  return lo
}

export function heelSitSolver(body,model,s,rig,clip={}){
  const setup=configure(body)
  const legs=['l','r'].map(tag=>legChain(body,model.rest,tag))
  const contacts=['l','r'].map(tag=>bindKneel(body,model.rest,tag))
  const crease=seatedCrease(body)
  const ankles=[0,1].map(i=>ankleBridge(lowerLeg(body,model.rest,i),model.rest))
  // The top of the foot faces the floor. Do not report plantar pressure
  // to the standing leg solver or to the preview recorder.
  const footPressure=new Float32Array(body.anchor.length/3)
  const seatMask=new Float32Array(footPressure.length)
  let shin=90*rad,foot=158*rad,limit,weight,compliance,braced
  const stiffness=[1,1]
  const thigh=legs[0][0]
  function pose(angle,rest,d,options){
    setup(d,'relaxed',{angles:{lowerarm_l:[0,0,-75],lowerarm_r:[0,0,-75]}},rest)
    const femur=shin-angle*rad
    d[2]=thigh.length*Math.sin(femur)-thigh.depth
    const pitch=[femur,shin,foot,foot]
    for(const leg of legs){
      let previous=0
      for(let i=0;i<leg.length;i++)previous=leg[i].turn(d,pitch[i],previous)
    }
    const frame=rig(rest,'a',{...options,channels:d,ground:true})
    for(const ankle of ankles)ankle?.(frame)
    return frame
  }
  function capture({lower},rest,d,options){
    // Dynamics uses relative weight, not the subject's measured mass.
    const {weight:mass=100,gravity=100,softness=100,legs:yieldLegs=100}=s.dynamics??{}
    const load=70*9.81*mass*gravity/10000,soft=Math.max(.05,softness*yieldLegs/10000)
    const left=calfStiffness(s.digits,'left'),right=calfStiffness(s.digits,'right')
    if(load!==weight||soft!==compliance||braced!==clip.braced||left!==stiffness[0]||right!==stiffness[1]){
      stiffness[0]=left;stiffness[1]=right
      weight=load;compliance=soft;braced=clip.braced
      // Calibrate the shin inclination to this knee and instep. A
      // horizontal bone alone doesn't imply two planted skin contacts.
      shin=90*rad;foot=158*rad
      const p=pose(150,rest,d,options).positions
      let front=Infinity,back=Infinity,tip=Infinity,lever=0
      for(let i=1;i<p.length;i+=3){
        if(body.anchor[i]<.14){
          if(body.anchor[i+1]<.13)back=Math.min(back,p[i])
          else if(p[i]<tip){tip=p[i];lever=rest.positions[i+1]}
        }
        if(body.anchor[i]>.3&&body.anchor[i]<.55)front=Math.min(front,p[i])
      }
      if(lever>.10)foot-=Math.max(-.12,Math.min(.14,Math.atan2(tip-back,lever)))
      shin+=Math.atan2(front-back,legs[0][1].length)
      limit=seatedLimit(weight,angle=>{
        const f=pose(angle,rest,d,options)
        applyLowerLeg(body,rest,f,s.digits,noSoleLoad)
        let force=0
        for(const [i,contact] of contacts.entries()){
          const {calf,heel}=contact(f,compliance,false,braced,stiffness[i])
          force+=calf+heel
        }
        return force
      })
    }
    const angle=90+(limit-90)*lower
    const frame=pose(angle,rest,d,options)
    return {...frame,footsie:true,airToes:true,digits:s.digits,footPressure,seatMask,footLoads:noSoleLoad,kneel:{angle,weight}}
  }
  // Project last, after any shape, motion and muscle detail has been
  // applied. This never writes into the rest mesh or changes joint TRS.
  capture.contact=frame=>{
    frame.seatMask.fill(0)
    const patches=contacts.map((contact,i)=>contact(frame,compliance,true,braced,stiffness[i]))
    const calf=patches[0].calf+patches[1].calf,heel=patches[0].heel+patches[1].heel
    Object.assign(frame.kneel,{calf,heel,remaining:Math.max(0,weight-calf-heel)})
    crease(frame)
  }
  return capture
}
