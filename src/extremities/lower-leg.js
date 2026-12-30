// A material frame shared by the surface response and the optional inspector.
// t = 0 at the ankle, 1 at the knee. x points out of the body, z towards the
// toes. Do not use world height to locate the calf on a posed character.
import {applyCalfVolume,volumeField} from '../dynamics/moving-calf.js'
import {Quaternion,Vector3} from 'three'
import {smooth,clamp,normals} from '../math/mesh.js'
import {bindHeel} from './lower-leg-heel.js'
import {calfStiffness,calfTransmission,legValue as value,lowerLegControls} from './foot-response.js'
import {paths,profile,surfaceModes,calfShape,calfLayout} from './lower-leg-contours.js'
import {calfReplay} from '../dynamics/calf-solid.js'
import {calfStep,loadedCalf} from './lower-leg-motion.js'
import {bindCalfLoad,bindStance} from '../dynamics/calf-load.js'
import {calfFibres} from './calf-fibres.js'
import {kneeSurface} from './knee-surface.js'
import {kneeFold} from './knee-fold.js'

const at=(p,i)=>new Vector3().fromArray(p,i*3)
const unit=x=>clamp(x,0,1)
const sides=['left','right']
const cache=new WeakMap()
const stations=24

// The generic lag is for regions with no local acceleration response.
// Leave it in the fade band and on the unselected side.
export function movingCalfMask(body,rest,digits){
  let mask
  for(const [i,side] of sides.entries()){
    const gain=.01*value(digits,side,'calfResponse')
    const leg=gain&&lowerLeg(body,rest,i)
    if(!leg||!volumeField(leg,rest.calfPadding?.[i]))continue
    mask??=new Float32Array(body.anchor.length/3)
    for(const {k,fade} of leg.points)mask[k/3]=gain*leg.transmission*fade
  }
  return mask
}

function axes({joints,rotations},ids,sign,bind){
  const ankle=at(joints,ids.foot),knee=at(joints,ids.calf)
  const up=knee.clone().sub(ankle),length=up.length()
  up.normalize()
  const hip=at(joints,ids.thigh)
  const toe=at(joints,ids.ball).sub(ankle),thigh=hip.clone().sub(knee)
  const q=rotations&&new Quaternion().fromArray(rotations,4*ids.calf)
  // Transport the rest heading with the shin, not the turning foot.
  const front=q&&bind?.q ? bind.front.clone().applyQuaternion(q.clone().multiply(bind.q.clone().invert())) : toe.clone()
  front.addScaledVector(up,-front.dot(up)).normalize()
  const out=up.clone().cross(front).multiplyScalar(sign)
  // Turning the foot in the transverse plane must not look like a raise.
  const pitch=Math.atan2(-toe.dot(up),Math.hypot(toe.dot(front),toe.dot(out)))
  const flexion=Math.atan2(-thigh.dot(front),thigh.dot(up))
  return {hip,ankle,knee,up,front,out,length,q,pitch,flexion}
}

// Relative visual drivers, not forces or EMG. Only gastrocnemius crosses
// the knee. Under a bent-knee heel raise, shift work towards soleus. Do
// not use heel height alone: a translated or airborne leg isn't a load.
export function lowerLegDrive(bind,frame,load,support){
  const pitch=frame.pitch-bind.pitch
  const flex=unit((frame.flexion-bind.flexion)/1.45)
  const lift=unit(pitch/.52),reach=unit(-pitch/.48)
  const weight=clamp(load,0,2),transfer=weight-1
  // Equal total load does not imply equal support. Bias the push only
  // when the plantar solver supplies an imbalance, never from pitch twice.
  const push=support?(support.forefoot-support.heel)*Math.min(1,weight):0
  const effort=lift*(.36+.64*Math.min(1.35,weight))+.22*push
  const gastro=unit(effort*(1-.72*flex)+.23*transfer+.08*flex*lift)
  const soleus=unit(effort*(.72+.5*flex)+.26*transfer+.14*flex*weight)
  const anterior=unit(reach*(1-.3*Math.min(weight,1))-.18*push)
  const lateral=unit(.45*effort+.38*transfer+.16*reach)
  const achilles=unit(.49*gastro+.51*soleus)
  const free=smooth(2.49,1.61,frame.flexion-bind.flexion)
  return {gastro,soleus,anterior,lateral,achilles,flex,lift,reach,free}
}

// Use the same immutable heel / arch / forefoot boundaries as plantarBinding.
// A peak is independent of how densely the toes are tessellated. Only read
// sole samples near the floor: Dynamics can also contain garment pressure.
function plantarSupport(anchor,map){
  const heel=[],forefoot=[]
  for(const i of map){
    if(anchor[3*i+1]>.05)continue
    if(anchor[3*i+2]<.019)heel.push(i)
    if(anchor[3*i+2]>=.074)forefoot.push(i)
  }
  function peak(indices,pressure,p){
    let high=0
    for(const i of indices)if(pressure[i]>high&&p[3*i+1]<.025)high=pressure[i]
    return Math.min(1,high)
  }
  return (pressure,p)=>pressure&&heel.length&&forefoot.length?
    {heel:peak(heel,pressure,p),forefoot:peak(forefoot,pressure,p)}:undefined
}

// Estimate excursion along each posterior path. Above the shin, transport
// each origin with the femur. Below it, share the moving heel insertion with
// the inspector. The guide between them stays behind the tibia. Unlike a
// heel-height driver, this is invariant under rigid motion of the whole leg.
function calfExcursion(rest,basis,section,ids,heel){
  if(!heel||!rest.rotations)return ()=>({medial:0,lateral:0})
  const inv=new Quaternion().fromArray(rest.rotations,4*ids.thigh).invert()
  const rot=new Quaternion(),guide=new Vector3(),tip=new Vector3(),origin=new Vector3()
  function local(path,t){
    const [x,z]=profile(path,t*100)
    const [cx,cz,rx,rz]=section(t)
    return [cx+x*rx,cz+z*rz]
  }
  const [x,z]=local(paths.achilles,.16)
  const offsets=[paths.medial,paths.lateral].map(path=>{
    const [u,v]=local(path,.96)
    return new Vector3().addScaledVector(basis.out,u).addScaledVector(basis.front,v)
      .addScaledVector(basis.up,.038*basis.length)
  })
  function lengths(frame,space){
    heel.locate(frame,space,tip,rot)
    guide.copy(space.ankle).addScaledVector(space.up,.16*space.length).addScaledVector(space.out,x).addScaledVector(space.front,z)
    const distal=tip.distanceTo(guide)
    rot.fromArray(frame.rotations,4*ids.thigh).multiply(inv)
    return offsets.map(offset=>distal+origin.copy(offset).applyQuaternion(rot).add(space.knee).distanceTo(guide))
  }
  const neutral=lengths(rest,basis)
  return (frame,space)=>{
    const [a,b]=frame.rotations?lengths(frame,space):neutral
    return {medial:a-neutral[0],lateral:b-neutral[1]}
  }
}

// A shape edit may overwrite the same rest buffers. Check only the local
// skin and the joints that define this side's frame and insertions.
function snapshot(array,indices,stride){
  if(!array)return other=>!other
  // Flatten sparse runs once. This guard is hot on both the calf and
  // knee passes, but the rest buffers may be edited in place.
  const offsets=new Uint32Array(indices.length*stride),values=new Float64Array(offsets.length)
  for(let i=0,k=0;i<indices.length;i++)for(let j=0;j<stride;j++,k++){
    offsets[k]=indices[i]*stride+j
    values[k]=array[offsets[k]]
  }
  return other=>{
    if(!other)return false
    for(let i=0;i<offsets.length;i++)if(values[i]!==other[offsets[i]])return false
    return true
  }
}

// In the fitted rest pose collect radial extents in overlapping sections.
// The surfaces in the main renderer never depend on an anatomy asset.
function bindLeg(body,rest,index){
  const sign=index?-1:1
  const ids={}
  for(const key of ['thigh','calf','foot','ball']){
    ids[key]=body.jointNames.indexOf(key+(index?'_r':'_l'))
    if(ids[key]<0)return
  }
  const basis=axes(rest,ids,sign),{ankle,up,front,out,length}=basis
  if(!(length>.01&&out.lengthSq()>.9))return
  const points=[],map=[],samples=[],region=[],v=new Vector3()
  const layout=calfLayout(rest.calfOffsets?.[index])
  const padded=rest.calfPadding?.[index]&&rest.calfCore
  const {anchor}=body,p=padded||rest.positions,pad=new Vector3()
  for(let k=0;k<anchor.length;k+=3){
    if(anchor[k]*sign<=0||anchor[k+1]>.67)continue
    region.push(k/3)
    if(anchor[k+1]>.6)continue
    v.fromArray(p,k).sub(ankle)
    const t=v.dot(up)/length
    if(t>1.03)continue
    map.push(k/3)
    if(t<.015||t>1)continue
    const x=v.dot(out),z=v.dot(front)
    if(Math.abs(z)>.31*length)continue
    samples.push({k,t,x,z})
  }
  if(samples.length<40)return
  const rows=[]
  for(let i=0;i<=stations;i++){
    const t=clamp(i/stations,.09,.94)
    let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity
    for(const q of samples){
      if(Math.abs(q.t-t)>.042)continue
      x0=Math.min(x0,q.x);x1=Math.max(x1,q.x)
      z0=Math.min(z0,q.z);z1=Math.max(z1,q.z)
    }
    if(!(x1>x0&&z1>z0))return
    rows.push([(x1+x0)/2,(z1+z0)/2,(x1-x0)/2,(z1-z0)/2])
  }
  const sections=rows.map((r,i)=>r.map((a,j)=>.5*a+.25*((rows[i-1]??r)[j]+(rows[i+1]??r)[j])))
  function section(t,rigid=false){
    const rows=rigid&&rest.calfSkeleton?.[index]||sections
    const f=clamp(t,0,1)*stations,i=Math.min(stations-1,Math.floor(f))
    return rows[i].map((a,k)=>a+(rows[i+1][k]-a)*(f-i))
  }
  for(const {k,t,x,z} of samples){
    if(t<=.085||t>=.94)continue
    const [cx,cz,rx,rz]=section(t)
    const u=(x-cx)/rx,w=(z-cz)/rz,r=Math.hypot(u,w)
    if(r<.2)continue
    const a=u/r,b=w/r
    const fade=smooth(.085,.24,t)*smooth(.94,.8,t)*smooth(.153,.2,anchor[k+1])
    const radius=Math.min(rx,rz),size=fade*radius
    // Use the same nominal skin radius as the solid's pressure patch.
    // On slender sections, scale surface detail with girth. Match the
    // length-based scale and its slope at the transition.
    const r0=Math.min(1,radius/(.115*length))
    const relief=r0*(1+r0*(1-r0))
    const {staticModes,activeModes}=surfaceModes(t,a,b,layout)
    // The thin strap reaches below the belly fade; stop clear of
    // the ankle seam, even on a short shin.
    activeModes.ankle*=relief*smooth(.153,.173,anchor[k+1])*smooth(.09,.177,t)
    const weights=staticModes.map(x=>x*size)
    const height=(t-.38)/.24
    const belly=smooth(.22,-.7,b)*smooth(.24,.54,t)*smooth(.933,.724,t)
    const cover=padded?v.fromArray(rest.positions,k).sub(pad.fromArray(p,k)):null
    points.push({k,t,a,b,weights,activeModes,size,fade,margin:relief*fade,belly,nx:0,ny:0,nz:0,flux:0,fill:size*belly*.03,mark:0,lift:0,
      padX:cover?.dot(out),padZ:cover?.dot(front),
      balance:size*smooth(.82,-.18,b)*(.26+.74*Math.exp(-height*height))})
  }
  // Subtract each mode's first-order volume change in the character's
  // actual mesh, not by vertex count (ankle samples are much denser).
  const fields=new Map(points.map(pt=>[pt.k,pt]))
  if(!points.length)return
  const sum=points[0].weights.map(()=>0)
  const tri=body.triangles,d=new Vector3(),e=new Vector3(),n=new Vector3()
  let area=0
  for(let i=0;i<tri.length;i+=3){
    const a=3*tri[i],b=3*tri[i+1],c=3*tri[i+2]
    if(!fields.has(a)&&!fields.has(b)&&!fields.has(c))continue
    v.fromArray(p,a)
    n.crossVectors(d.fromArray(p,b).sub(v),e.fromArray(p,c).sub(v))
    const x=n.dot(out),z=n.dot(front)
    // Contours are fitted on the core. Surface sliding and passive
    // volume balance use the normal of the actual outer skin instead.
    if(padded){
      v.fromArray(rest.positions,a)
      n.crossVectors(d.fromArray(rest.positions,b).sub(v),e.fromArray(rest.positions,c).sub(v))
    }
    const nx=padded?n.dot(out):x,ny=n.dot(up),nz=padded?n.dot(front):z
    for(const k of [a,b,c]){
      const pt=fields.get(k)
      if(!pt)continue
      const weight=x*pt.a+z*pt.b
      pt.nx+=nx;pt.ny+=ny;pt.nz+=nz
      pt.flux+=weight
      area+=weight*pt.balance
      for(let j=0;j<sum.length;j++)sum[j]+=weight*pt.weights[j]
    }
  }
  if(Math.abs(area)<1e-10)return
  for(const pt of points)for(let j=0;j<sum.length;j++)pt.weights[j]-=pt.balance*sum[j]/area

  const heel=bindHeel(basis,map,section,ids,rest)
  const excursion=calfExcursion(rest,basis,section,ids,heel)
  const contact=plantarSupport(anchor,map)
  const joints=Object.values(ids)
  const skin=snapshot(rest.positions,region,3),pivots=snapshot(rest.joints,joints,3),turns=snapshot(rest.rotations,joints,4)
  const current=other=>skin(other?.positions)&&pivots(other.joints)&&turns(other.rotations)
  // The inspector binds to the muscle envelope, not the outside of the
  // padding. Carry its offset in the rotating shin frame. Under a folded
  // thigh the cover is compressed, mainly on the posterior side.
  let inside
  function envelope(frame,space){
    if(!padded)return frame.positions
    if(frame===rest)return p
    inside??=new Float32Array(p.length)
    inside.set(frame.positions)
    const flex=smooth(1.7,2.65,space.flexion-basis.flexion)
    for(const {k,padX,padZ,belly} of points){
      const r=1-.5*flex*belly
      v.fromArray(inside,k).addScaledVector(space.out,-r*padX)
        .addScaledVector(space.front,-r*padZ).toArray(inside,k)
    }
    return inside
  }
  function supportFrame(frame,loads){
    const space=axes(frame,ids,sign,basis)
    let load=loads?.[index]
    if(!Number.isFinite(load)){
      let floor=Infinity
      for(const i of map)if(anchor[3*i+1]<.145)floor=Math.min(floor,frame.positions[3*i+1])
      load=smooth(.027,.003,floor)*(frame.seated?.18:1)
    }
    return {space,load}
  }
  function sample(frame,loads,pressure=frame.dynamics?.pressure??frame.footPressure){
    const {space,load}=supportFrame(frame,loads)
    const support=contact(pressure,frame.positions)
    const drive=lowerLegDrive(basis,space,load,support)
    const delta=excursion(frame,space)
    const shortening=clamp(-(delta.medial+delta.lateral)/(.14*length),-1,1)
    drive.slide=shortening*(.4+.6*drive.gastro)
    // A brief external strike is not weight support. An unmarked swing
    // must never produce a contact simply because the ankle is moving.
    const impact=frame.footImpacts?.[index]
    return {space,drive,delta,support,load,impact:Number.isFinite(impact)?unit(impact):0}
  }
  const fibres=calfFibres(section,length,points,area,layout)
  const transmission=calfTransmission(rest,index)
  const padding=rest.calfPadding?.[index]??0
  let field
  function skinLift(frame,digits,indices,values,defer){
    const gain=.01*value(digits,sides[index],'calfResponse')*transmission
    const state=frame.calfMotion?.[index]
    values.fill(0)
    if(!gain)return {peak:0,gain}
    const drive=state?.drive??sample(frame,frame.dynamics?.loads??frame.footLoads).drive
    // Cached previews carry the modal coefficients, not the fitted field.
    // Only reuse a live field if it writes to this binding's own points.
    if(drive.solid0!=null&&field===undefined){
      const live=cache.get(rest.positions)?.legs[index]
      if(live?.points===points)field=live.volumeField
      if(field===undefined){
        const input={basis,points,section,layout,padding}
        if(defer?.(input,result=>{field??=result}))return {pending:true}
        field=calfReplay(input).finish()
      }
    }
    const solid=drive.solid0!=null&&field
    // The solid replaces sway and the broad fibre bulge. Use the recorded
    // displacement, not another solve, and omit travel along the shin.
    fibres.push(solid?{...drive,out:0,front:0}:drive,state?.glide??0)
    if(solid){
      for(const p of points)p.dx=p.dy=p.dz=0
      solid.displace(drive)
    }
    const fullness=state?.fullness??0
    let peak=0
    for(const p of points){
      const i=indices[p.k/3]
      if(i<0)continue
      const radial=solid?p.a*p.dx+p.b*p.dz:0
      const mm=1000*gain*Math.abs(p.lift+fullness*p.fill+radial)
      values[i]=mm/4
      peak=Math.max(peak,mm)
    }
    return {peak,gain}
  }
  return {ids,basis,map,points,section,layout,support:supportFrame,sample,heel,current,fibres,skinLift,transmission,envelope}
}

// Fit the muscle layout before posing. A separate outer layer must not
// enlarge the muscle envelope or move the underlying bone landmarks.
export function shapeCalves(body,rest,controls){
  const calfOffsets=controls.map(c=>{
    if(!c?.calfMedialLength&&!c?.calfLateralLength&&!c?.soleusHeight)return null
    // Positive head length reaches distally; positive junction height
    // exposes more free tendon. Units are fractions of shin length.
    return {medial:-.0008*(c.calfMedialLength||0),lateral:-.0008*(c.calfLateralLength||0),
      soleus:.00052*(c.soleusHeight||0)}
  })
  if(!controls.some((c,i)=>c?.calfMass||c?.calfFat||calfOffsets[i]))return rest
  const calfPadding=controls.map(c=>(c?.calfFat||0)*.01)
  const calfSkeleton=[]
  const positions=rest.positions.slice()
  const calfCore=calfPadding.some(Boolean)?positions.slice():null
  for(const [i,c] of controls.entries()){
    if(!c?.calfMass&&!c?.calfFat&&!calfOffsets[i])continue
    const leg=lowerLeg(body,rest,i)
    if(!leg)continue
    const {out,front,length}=leg.basis
    const layout=calfLayout(calfOffsets[i])
    // Fit the rigid parts to the unedited shin, even at maximum bulk.
    if(c.calfMass||calfOffsets[i])calfSkeleton[i]=Array.from({length:stations+1},(_,j)=>leg.section(j/stations))
    const direction=new Vector3()
    for(const {k,t,a,b} of leg.points){
      const [bulk,pad,shift]=calfShape(t,a,b,layout)
      const muscle=length*(bulk*.01*(c.calfMass||0)+shift)
      const cover=length*pad*calfPadding[i]
      direction.copy(out).multiplyScalar(a).addScaledVector(front,b)
      for(let j=0;j<3;j++){
        const axis=direction.getComponent(j)
        if(calfCore)calfCore[k+j]+=muscle*axis
        positions[k+j]+=(muscle+cover)*axis
      }
    }
  }
  return {...rest,positions,calfCore,calfPadding,calfSkeleton,calfOffsets,normals:normals(positions,body.triangles)}
}

export function lowerLeg(body,rest,index){
  if(!rest?.positions||!rest.joints||!body?.anchor||!body.jointNames||!body.triangles)return
  let fit=cache.get(rest.positions)
  if(!fit||fit.anchor!==body.anchor||fit.triangles!==body.triangles||fit.joints!==rest.joints||fit.rotations!==rest.rotations){
    fit={anchor:body.anchor,triangles:body.triangles,joints:rest.joints,rotations:rest.rotations,legs:[]}
    cache.set(rest.positions,fit)
  }
  if(!fit.legs[index]?.current(rest))fit.legs[index]=bindLeg(body,rest,index)
  return fit.legs[index]
}

function active(digits,side,calfOnly=false){
  return lowerLegControls.some(({id})=>(!calfOnly||id!=='kneeResponse')&&value(digits,side,id))
}

export function motionLegInputs(digits,base){
  let result=base
  for(const side of sides)for(const {id} of lowerLegControls){
    const gain=value(digits,side,id)
    if(!gain)continue
    if(result===base)result={left:{...base?.left},right:{...base?.right}}
    result[side][id]=gain
    if(id==='calfResponse'||id==='kneeResponse'){
      const k=calfStiffness(digits,side)
      if(k!==1)result[side].calfStiffness=Math.round(100*k)-100
    }
  }
  return result
}

// Run *after* the preview's thigh/calf contact, including the leg whose
// controls are off. On other clips only the opted-in leg is affected.
export function finishKnees(body,rest,frame,digits,loads=frame.dynamics?.loads??frame.footLoads,
    pressure=frame.dynamics?.pressure??frame.footPressure){
  if(!rest?.joints||frame.positions===rest.positions)return
  let corrections
  for(let i=0;i<2;i++){
    const response=.01*value(digits,sides[i],'kneeResponse')
    const gain=frame.kneel?1:Math.max(response,.01*value(digits,sides[i],'calfResponse'))
    if(!gain)continue
    const leg=lowerLeg(body,rest,i)
    if(!leg)continue
    leg.fold??=kneeFold(body,rest,leg,i)
    const delta=leg.fold(frame,gain)
    if(delta)(corrections??=[]).push(delta)
    if(response){
      if(!loads&&!frame.kneel){
        leg.stance??=bindStance(body)
        loads=leg.stance(frame)
      }
      leg.knee??=kneeSurface(body,rest,leg,i)
      const skin=leg.knee(frame,response,loads,calfStiffness(digits,sides[i]),pressure)
      if(skin)(corrections??=[]).push(skin)
    }
  }
  return corrections
}

// Dynamics skins a second time. Remove the posed response before blending
// joint matrices, then evaluate it once in the solved frame. Never mutate
// a stored pose or copy the skin for characters with the response off.
export function beforeLegIK(body,rest,frame,digits,scratch){
  if(!rest?.joints||frame.positions===rest.positions||!sides.some(side=>active(digits,side)))return frame.positions
  scratch.set(frame.positions)
  for(let n=(frame.kneeFold?.length??0)-1;n>=0;n--){
    const delta=frame.kneeFold[n]
    for(let i=0;i<delta.length;i+=4){
      const k=delta[i]
      for(let d=0;d<3;d++)scratch[k+d]+=delta[i+1+d]
    }
  }
  applyLowerLeg(body,rest,{...frame,positions:scratch},digits,frame.dynamics?.loads??frame.footLoads,undefined,{undo:true})
  return scratch
}

export function applyLowerLeg(body,rest,frame,digits,loads,pressure,motion){
  const scale=motion?.undo?-1:1
  let states
  for(let i=0;i<2;i++){
    const side=sides[i]
    if(!active(digits,side,true)||!rest?.joints||frame.positions===rest.positions)continue
    const leg=lowerLeg(body,rest,i)
    if(!leg)continue
    if(!loads&&Number.isFinite(motion?.time)&&value(digits,side,'calfResponse')){
      leg.stance??=bindStance(body)
      loads=leg.stance(frame)
    }
    const sample=leg.sample(frame,loads,pressure)
    const {space:{out,front,up}}=sample
    const gain=id=>scale*.01*value(digits,side,id)
    const response=gain('calfResponse')*leg.transmission
    let state
    if(motion?.undo)state=frame.calfMotion?.[i]
    else if(response&&Number.isFinite(motion?.time)){
      const previous=motion.previous?.[i]
      if(motion.replay&&previous)state=previous
      else{
        leg.solveLoad??=bindCalfLoad(body,rest,leg,i)
        const stiffness=calfStiffness(digits,side)
        const step=calfStep(previous,motion.time,sample,motion.settings,stiffness)
        const load=leg.solveLoad(frame,sample,pressure??frame.dynamics?.pressure??frame.footPressure,motion,previous)
        state=loadedCalf(step,load,previous,sample.space,leg.basis,motion.settings,stiffness)
        state.drive.response=response
      }
      states??=[]
      states[i]=state
    }
    // Suppress ordinary sway only when a fitted volume will replace it.
    // Replay and IK undo must follow the recorded drive, not the checkbox.
    const recorded=motion?.undo||motion?.replay&&motion.previous?.[i]
    const moving=state&&(recorded?state.drive.solid0!=null:motion.settings?.calfVolume)&&
      volumeField(leg,rest.calfPadding?.[i])
    const drive=moving?{...state.drive,out:0,front:0}:state?.drive??sample.drive
    const travel=response*(state?.glide??0),volume=response*(state?.fullness??0)
    if(response)leg.fibres.push(drive,state?.glide??0)
    const mix=['calfDefinition','shinMuscles','achillesTransition'].map(key=>gain(key)*leg.transmission)
    const p=frame.positions
    for(const {k,a,b,weights:w,belly,fill,lift} of leg.points){
      let r=volume*fill+response*lift
      for(let j=0;j<w.length;j++)r+=w[j]*mix[j]
      p[k]+=r*(out.x*a+front.x*b)+travel*belly*up.x
      p[k+1]+=r*(out.y*a+front.y*b)+travel*belly*up.y
      p[k+2]+=r*(out.z*a+front.z*b)+travel*belly*up.z
    }
    // Resolve the same material state on playback, replay and IK undo.
    if(response&&moving){
      applyCalfVolume(leg,state,sample.space,p,motion,i,response,calfStiffness(digits,side))
    }
  }
  return states
}
