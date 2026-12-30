// Copied leg angles make planted feet slide when the clip's skeleton has other
// proportions than the character. Bend each leg to put the foot back on the
// clip's own path. The foot keeps its orientation.
import {Quaternion,Vector3} from 'three'

const up=new Vector3(0,1,0)
// Approach full extension gradually. A hard stop snaps the knee straight.
export function reach(distance,length){
  const near=.995*length,rest=length-near
  return distance<near?distance:near+rest*(1-Math.exp((near-distance)/rest))
}

// The rest pose in world space, with each joint's place in its parent's frame.
function restPose({jointNames,parents},{joints,rotations}){
  const id=name=>{
    const i=jointNames.indexOf(name)
    if(i<0)throw Error('Missing joint '+name)
    return i
  }
  const at=i=>new Vector3().fromArray(joints,3*i)
  const turn=i=>new Quaternion().fromArray(rotations,4*i).normalize()
  const offsets=jointNames.map((_,i)=>parents[i]<0?at(i):at(i).sub(at(parents[i])).applyQuaternion(turn(parents[i]).invert()))
  return {id,at,turn,offsets,parents}
}

const from=new Vector3(),to=new Vector3(),axis=new Vector3(),pole=new Vector3(),bend=new Vector3(),q=new Quaternion()
// h, k and a: the hip, knee and ankle now. The knee keeps its plane. A nearly
// straight leg has none, so it bends forward.
function bendTo({ids:[upper,lower],bone,next,facing},world,h,k,a,goal){
  axis.subVectors(goal,h)
  const d=Math.max(Math.abs(bone-next)+1e-4,reach(axis.length(),bone+next))
  axis.normalize()
  pole.subVectors(k,h).addScaledVector(from.copy(facing).applyQuaternion(world[upper]),.02)
  pole.addScaledVector(axis,-pole.dot(axis))
  if(pole.lengthSq()<1e-10)pole.crossVectors(up,axis)
  pole.normalize()
  const along=(bone*bone+d*d-next*next)/(2*d)
  bend.copy(h).addScaledVector(axis,along).addScaledVector(pole,Math.sqrt(Math.max(0,bone*bone-along*along)))
  world[upper].premultiply(q.setFromUnitVectors(from.subVectors(k,h).normalize(),to.subVectors(bend,h).normalize())).normalize()
  from.subVectors(a,k).normalize()
  to.copy(h).addScaledVector(axis,d).sub(bend).normalize()
  world[lower].premultiply(q.setFromUnitVectors(from,to)).normalize()
}

// Is this a standing rest pose, with both legs straight down and level toes?
// at: a joint's place by name, or undefined.
export function standing(at){
  const heights=['l','r'].map(side=>{
    const [thigh,calf,foot,ball]=['thigh_','calf_','foot_','ball_'].map(name=>at(name+side))
    if(!thigh||!calf||!foot||!ball)return
    const length=thigh.distanceTo(calf)+calf.distanceTo(foot)
    return thigh.y-foot.y>.97*length?{length,toe:ball.y}:undefined
  })
  if(!heights.every(Boolean))return false
  // Source paths use world axes directly. Sideways or backward bind poses
  // can put a goal behind the character or across the opposite leg.
  const left=at('thigh_l'),right=at('thigh_r')
  return left.x-right.x>Math.abs(left.z-right.z)&&Math.abs(heights[0].toe-heights[1].toe)<.05*heights[0].length
}

// Carry the ball of each foot along the source path, scaled to the character.
// source: the hip and balls of the clip's skeleton at rest.
export function footPlacer(body,rest,source,scale){
  const {id,at,turn,offsets,parents}=restPose(body,rest),pelvis=id('pelvis'),hip=at(pelvis)
  const legs=['l','r'].map(side=>{
    const ids=['thigh_','calf_','foot_','ball_'].map(name=>id(name+side)),[thigh,calf,foot,ball]=ids
    if(ids.some((i,k)=>parents[i]!==(k?ids[k-1]:pelvis)))throw Error('Unexpected leg hierarchy.')
    return {ids,side,ball,floor:at(ball).y,bone:offsets[calf].length(),next:offsets[foot].length(),
      facing:new Vector3(0,0,1).applyQuaternion(turn(thigh).invert())}
  })
  const h=new Vector3(),k=new Vector3(),a=new Vector3(),goal=new Vector3(),toe=new Vector3()
  // world: joint rotations, corrected in place. travel: the pelvis's offset
  // from its rest place. balls: the source's balls now, by side.
  return function place(world,travel,balls){
    for(const leg of legs){
      const {side,ids:[t,c,f],ball,floor}=leg
      h.copy(offsets[t]).applyQuaternion(world[pelvis]).add(hip).add(travel)
      k.copy(offsets[c]).applyQuaternion(world[t]).add(h)
      a.copy(offsets[f]).applyQuaternion(world[c]).add(k)
      goal.copy(balls[side]).sub(source.hip).multiplyScalar(scale).add(hip)
      goal.y=floor+scale*(balls[side].y-source.balls[side].y)
      goal.sub(toe.copy(offsets[ball]).applyQuaternion(world[f]))
      bendTo(leg,world,h,k,a,goal)
    }
  }
}
