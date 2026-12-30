import {Vector3,Quaternion} from 'three'
import {digitAngles} from '../extremities/angles.js'
import {createFolds} from '../extremities/folds.js'
import {configure} from '../posing/poses.js'
import {prepareLegs} from '../posing/legs.js'
import {heelSitSolver} from './heel-sit.js'

// These small loops work even without the optional capture. The two feet
// share one pelvis and remain in the same place as load moves between them.
export function footTestKeys(id,t){
  const phase=(t%4)*Math.PI/2
  const amount=(1-Math.cos(phase))*.5
  const shift=angle=>id==='FootShift'?.38*Math.sin(angle):0
  // A fixed look-back makes pad recovery independent of scrubbing order.
  const prev=shift(phase-.075*Math.PI/2)
  // Extend the toe bases as the interphalangeal joints fold. With just
  // the curl gesture the tips push the entire body up off its heels.
  const curl=id==='FootCurl'?54*amount:0
  // This clip authors every bend. Keep its zero key locked as well so
  // the passive rest pose cannot reappear for one frame at the seam.
  return {springs:id!=='FootCurl',raise:id==='FootRaise'?26*amount:0,spread:id==='FootSpread'?85*amount:0,
    lower:id==='FootKneel'?amount:0,curl,lift:curl*1.1,shift:shift(phase),previousLoad:{left:.5+prev,right:.5-prev}}
}
export const footTests=Object.fromEntries([
  ['FootStand','Standing'],['FootRaise','Heel raise'],['FootSpread','Spread'],
  ['FootCurl','Curl'],['FootShift','Weight shift'],['FootKneel','Sit on heels']
].map(([id,label])=>[id,{id,label,footTest:true,body:true,planted:true,length:4,fps:30,frames:121,
  sampler:()=>t=>footTestKeys(id,t)}]))

export function footTestSolver(body,model,s,rig,clip){
  if(clip?.id==='FootKneel')return heelSitSolver(body,model,s,rig,clip)
  const finish=createFolds(body),setup=configure(body),support=prepareLegs(body)
  const sides=['left','right'],xAxis=new Vector3(1,0,0)
  const legs=sides.map((side,i)=>{
    const tag=i?'_r':'_l'
    const at=name=>new Vector3().fromArray(model.rest.joints,3*body.jointNames.indexOf(name+tag))
    const ankle=at('foot'),ball=at('ball')
    return {side,ankle,ball,arm:ball.clone().sub(ankle)}
  })
  return ({raise,spread,curl,lift,shift,previousLoad,springs},rest,d,options)=>{
    const targets={},digits={...s.digits},rotation=new Quaternion().setFromAxisAngle(xAxis,raise*Math.PI/180)
    for(const {side,ball,arm} of legs){
      const load=.5+(side==='left'?shift:-shift)
      const lever=arm.clone().applyQuaternion(rotation)
      const ankle=ball.clone().sub(lever)
      const pole=arm.clone().setY(0).normalize()
      targets[side]={ankle,pole,rotation}
      digits[side]={...s.digits[side],ballFlex:raise,toeFan:spread,toeCurl:curl,toeLift:lift,
        ankleRoll:0,ankleTurn:0,ankleFlex:0,ballTurn:0,ballRoll:0,padCompression:100*load}
    }
    setup(d,'relaxed',{angles:digitAngles(digits,undefined,'relaxed')},rest)
    d[0]=shift*(legs[0].ankle.x-legs[1].ankle.x)
    d[2]=.003*raise
    support(rest,d,'footsie',targets)
    const result=rig(rest,'a',{...options,channels:d,ground:true})
    const adjusted=finish(result,digits,{ground:true,rest,springs,footContact:{previousLoad}})
    return {...adjusted,springPose:adjusted.springPose,footsie:true,airToes:true,digits,footLoads:[1+2*shift,1-2*shift]}
  }
}
