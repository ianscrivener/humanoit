import {toes} from '../extremities/controls.js'
import {createToeRelax} from '../extremities/relax.js'
import {restProfile} from '../extremities/rest-profile.js'
import {smooth} from '../math/mesh.js'
import {toeBendLocks,bendKeys,springKeys,springProfile,hasSpring} from './toe-spring.js'
export {toeBendLocks} from './toe-spring.js'

const sides=['left','right']
const keyed=(pose,id)=>Math.abs(pose?.[id*3+2]??0)>1e-6
export function freeToeBends(digits,side){
  const other=side==='left'?'right':'left'
  for(const key of bendKeys){
    // A shared key would still lock this foot after deleting its local
    // override. Keep the other foot's effective pose, including zero.
    if(digits[key]!=null){
      digits[other][key]??=digits[key]
      delete digits[key]
    }
    delete digits[side][key]
  }
}

// Only transfer actual solver inputs, retaining zeros that override shared
// poses. Geometry already participates in the fitted body cache separately.
export function motionToeInputs(digits,springsOnly=false){
  if(!sides.some(side=>hasSpring(digits,side)||!springsOnly&&digits?.[side]?.relax?.enabled===true))return
  const result={left:{},right:{}}
  for(const side of sides){
    const profile=restProfile(digits,side)
    const spring=hasSpring(digits,side)
    if(!spring&&(!profile.enabled||springsOnly))continue
    const local=result[side]
    if(!spring)local.relax=profile
    for(const key of spring?[...springKeys,...bendKeys]:bendKeys){
      const value=digits[side]?.[key]??digits[key]
      if(Number.isFinite(value))local[key]=value
    }
  }
  return result
}

// An airborne toe can still be part of a heel strike, toe-off or swing.
// Measure clearance of the entire sole and pitch relative to this foot's
// own rest frame. Absolute-time inputs keep a seek identical to playback.
export function airToes(body,model,digits=model.digits){
  if(!sides.some(side=>hasSpring(digits,side)||digits?.[side]?.relax?.enabled===true))return
  const {jointNames,anchor}=body
  const feet=sides.map((side,index)=>{
    const suffix=index?'_r':'_l'
    const joint=name=>jointNames.indexOf(name+suffix)
    const sole=[]
    for(let k=1;k<anchor.length;k+=3)if(anchor[k]<.132&&(anchor[k-1]<0)===!!index)sole.push(k)
    const ankle=joint('foot')*3,ball=joint('ball')*3
    const grade=j=>(j[ankle+1]-j[ball+1])/Math.max(.001,
      Math.hypot(j[ankle]-j[ball],j[ankle+1]-j[ball+1],j[ankle+2]-j[ball+2]))
    const neutral=grade(model.restJoints)
    const rays=toes.map(name=>[joint(name+'_01'),joint(name+'_02')])
    return {side,sole,grade,neutral,rays}
  })
  let relax
  return function apply(source,moving=false){
    if(source.seated||source.baked||source.airToes)return source
    const settled=!moving&&source.springPose
    if(settled&&!sides.some(side=>!settled[side]&&digits?.[side]?.relax?.enabled))return source
    if(source.stance!=null&&!sides.some(side=>hasSpring(digits,side)))return source
    const gap=feet.map(({sole})=>{
      let y=Infinity
      for(const k of sole)y=Math.min(y,source.positions[k])
      return y
    })
    // A planted clip may still be waiting for the leg solver to register
    // its support plane. Don't curl both feet above a translated floor.
    const floor=source.planted?Math.min(...gap):0
    const pose={}
    let frame=source
    for(const [i,{side,rays,grade,neutral}] of feet.entries()){
      if(settled?.[side]||i===1&&source.rightToe)continue
      const spring=springProfile(digits,side)
      if(spring){
        const sway=source.stance??0
        const load=.5+(i?-1:1)*sway*.32
        relax??=createToeRelax(body,model)
        pose[side]={}
        frame=relax(frame,side,1,{spring,floor,load,moving},pose[side])
        continue
      }
      const profile=restProfile(digits,side)
      if(!profile.enabled||source.stance!=null)continue
      const clear=smooth(.012,.058,gap[i]-floor)
      if(!clear)continue
      // Keep a level or toe-up passing foot nearly open. A downward
      // pointing toe with room beneath it can approach its full rest pose.
      const release=moving ? .28+.72*smooth(.025,.18,grade(source.joints)-neutral) : 1
      const amount=clear*release
      const locks=toeBendLocks(digits,side)
      for(const [d,[base,tip]] of rays.entries()){
        if(locks[d]||keyed(source.poseEuler,base)||keyed(source.poseEuler,tip))profile.curl[d]=0
      }
      if(!profile.curl.some(Boolean))continue
      relax??=createToeRelax(body,model)
      pose[side]={}
      frame=relax(frame,side,amount,profile,pose[side])
    }
    // A stable marker keeps the stocking toe envelope bound while the foot
    // passes through contact, and keeps Dynamics from adding the pose twice.
    // Own-skin garments follow the toe turn from the frame that still has matrices.
    return {...frame,airToes:true,airToePose:pose,posed:source.skinMatrices?source:source.posed}
  }
}

// Keep stores native rotations as local channels. Re-entering them through
// gesture sliders would reapply their automatic spread correction. Only the
// virtual end hinge has to travel through editable surface controls.
export function keepAirToes(project,pose){
  for(const side in pose){
    const suffix=side==='left'?'_l':'_r'
    for(const toe of toes){
      const values=pose[side]
      for(const [joint,deg] of [['_01',values[toe+'Mtp']],['_02',-values[toe+'Ip']]]){
        if(!deg)continue
        const angles=project.angles[toe+joint+suffix]??=[0,0,0]
        angles[2]+=deg
      }
      const dip=values[toe+'Dip']
      if(dip)project.digits[side][toe+'Dip']=dip
    }
  }
}
