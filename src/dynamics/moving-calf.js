import {clamp} from '../math/mesh.js'
import {calfSolid} from './calf-solid.js'
import {tissueActivity} from './tissue-activity.js'

// A pose gives us recruitment cues even if it has no fibre solve. In
// that case the strain is a visual estimate, not a measurement of EMG.
function contraction({drive:d,muscle}){
  if(muscle){
    const input=tissueActivity(muscle)
    input.activation[5]=d.lateral
    input.strain[5]=.24*d.lateral
    return input
  }
  const activation=new Float64Array(8)
  activation.set([d.medial??d.gastro,d.lateralHead??d.gastro,d.soleus,d.anterior,0,d.lateral])
  return {activation,strain:activation.map(x=>.24*x)}
}

// Acceleration at the shank mass centre, resolved in its current frame.
// Quiet standing already includes gravity. Do not differentiate over a
// seek or a loop boundary. All history belongs to the frame, not the leg.
function advance(leg,field,state,space,motion,index,stiffness){
  const {settings:s,time}=motion
  const last=motion.previous?.[index]?.volume
  const elapsed=time-last?.time
  const dt=elapsed>0&&elapsed<=.12?elapsed:0
  const center=space.knee.clone().lerp(space.ankle,.433)
  const v=dt?center.clone().sub(last.center).multiplyScalar(1/dt):null
  const a=v&&last.velocityCOM?v.clone().sub(last.velocityCOM).multiplyScalar(2/(dt+last.dt)):null
  const gravity=.0981*(s.gravity??100)
  const inertia=clamp((s.inertia??65)/65,0,1.6)*(s.legs??100)*(s.softness??100)*.0001
  const acceleration=['out','up','front'].map(key=>{
    const axis=space[key]
    return inertia*((a?axis.dot(a):0)+gravity*(axis.y-leg.basis[key].y))
  })
  const elastic=stiffness*(.5+.005*(s.elasticity??100))
  const drag=8+.2*(s.damping??70)
  const result=field.advance(contraction(state),acceleration,dt,dt?last:null,elastic,drag,s.calfProbe)
  state.volume={...result,center,velocityCOM:v,dt,time}
  Object.assign(state.drive,result.drive)
}

export function volumeField(leg,padding=0){
  if(leg.volumeField===undefined)leg.volumeField=calfSolid({...leg,padding})??null
  return leg.volumeField
}

// Apply only the difference to the ordinary response: exchange its
// broad radial shape and scalar glide for the fitted vector field.
// Leave the artist's fine detail, pose and static contours untouched.
export function applyCalfVolume(leg,state,space,p,motion,index,gain,stiffness){
  const field=leg.volumeField
  if(!motion.undo&&motion.settings?.calfVolume&&(!motion.replay||!motion.previous?.[index]))
    advance(leg,field,state,space,motion,index,stiffness)
  if(state.drive.solid0==null)return
  const {out,up,front}=space
  const contact=state.volume?.cover.contact
  if(contact&&!motion.undo&&!motion.replay)contact.seated=gain*contact.center
  for(const q of leg.points){
    q.baseLift=q.lift
    q.dx=q.dy=q.dz=0
  }
  field.displace(state.drive)
  for(const q of leg.points){
    const r=q.lift-q.baseLift
    const x=q.dx+r*q.a,y=q.dy-(state.glide??0)*q.belly,z=q.dz+r*q.b
    q.lift=q.baseLift
    p[q.k]+=gain*(out.x*x+up.x*y+front.x*z)
    p[q.k+1]+=gain*(out.y*x+up.y*y+front.y*z)
    p[q.k+2]+=gain*(out.z*x+up.z*y+front.z*z)
  }
}
