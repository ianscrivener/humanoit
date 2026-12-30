import {Vector3,CubicBezierCurve3} from 'three'
import {smooth} from '../math/mesh.js'

const noLoad=[0,0]
const score=(p,y)=>p.depth-2*Math.abs(p.h-y)

// The skin on the back of a strongly pointed ankle can fold into a
// vertical step. Bridge the two moving ends of the Achilles contour in
// shin space. Don't smooth across the ankle bones or onto the sole.
export function ankleBridge(leg,rest){
  if(!leg?.heel)return
  const {map,basis}=leg
  const v=new Vector3(),a=new Vector3(),b=new Vector3()
  const points=[]
  let height=0
  for(const i of map){
    v.fromArray(rest.positions,3*i).sub(basis.ankle)
    if(v.dot(basis.front)<0)height=Math.max(height,-v.dot(basis.up))
  }
  const start=.24*basis.length,end=-.96*height
  let upper,lower
  for(const i of map){
    v.fromArray(rest.positions,3*i).sub(basis.ankle)
    const depth=-v.dot(basis.front),h=v.dot(basis.up)
    if(depth<=0||h>start+.02||h<end-.01)continue
    const pt={k:3*i,h,depth}
    points.push(pt)
    if(!upper||score(pt,start)>score(upper,start))upper=pt
    if(!lower||score(pt,end)>score(lower,end))lower=pt
  }
  if(!lower||!upper||upper.h<=lower.h)return
  const span=upper.h-lower.h
  const contour=points.filter(pt=>pt.h<upper.h&&pt.h>lower.h)
  for(const pt of contour){
    pt.t=(upper.h-pt.h)/span
    pt.weight=smooth(.04,.84,pt.depth/leg.heel.depth)*smooth(0,.23,pt.t)*smooth(1,.90,pt.t)
  }
  const curve=new CubicBezierCurve3()
  return frame=>{
    const {space}=leg.sample(frame,noLoad)
    const amount=smooth(.46,1.09,space.pitch-basis.pitch)
    if(!amount)return
    const {up,front,out}=space,p=frame.positions
    curve.v0.fromArray(p,upper.k)
    curve.v3.fromArray(p,lower.k)
    const reach=curve.v0.distanceTo(curve.v3)
    curve.v1.copy(curve.v0).addScaledVector(up,-.45*reach).addScaledVector(front,.145*reach)
    curve.v2.copy(curve.v3).addScaledVector(up,.28*reach).addScaledVector(front,.10*reach)
    for(const pt of contour){
      if(!pt.weight)continue
      const {k,t}=pt
      v.fromArray(p,k)
      curve.getPoint(t,a)
      // Keep the local cross-section. Only the ridge follows the curve
      // fully, decaying on both sides towards the malleoli.
      a.sub(v)
      a.addScaledVector(out,-a.dot(out))
      b.copy(front).multiplyScalar(Math.max(0,leg.heel.depth*.86-pt.depth))
      a.add(b)
      v.addScaledVector(a,amount*pt.weight).toArray(p,k)
    }
  }
}
