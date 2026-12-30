import {Box3,Vector3} from 'three'
import {headLandmarks} from '../epic/head-landmarks.js'
import {headFrame} from '../head/projection.js'
import {allExpressionPresets} from '../head/catalog.js'

const direction=/^(?:CTRL_expressions\.)?eyeLook(Up|Down|Left|Right)[LR]$/
export function gazeKey(key,axis){
  const match=direction.exec(key)
  return !!match&&(!axis||axis===(['Left','Right'].includes(match[1])?'lookX':'lookY'))
}

export function gazeChanged(before,after){
  if(before.expression?.lookX!==after.expression?.lookX||before.expression?.lookY!==after.expression?.lookY)return true
  const keys=new Set([...Object.keys(before.rawExpression??{}),...Object.keys(after.rawExpression??{})])
  for(const key of keys){
    if(gazeKey(key)&&
      before.rawExpression?.[key]!==after.rawExpression?.[key])return true
  }
  return false
}

// Same space as the portrait attachments: the eyes are detached and
// follow the welded cheeks, brow and nose, not the viewport camera.
function frame(points){
  const middle=new Vector3().fromArray(points,3*headLandmarks.left.cheek).lerp(new Vector3().fromArray(points,3*headLandmarks.right.cheek),.5)
  return headFrame(points,headLandmarks).setPosition(middle)
}
function eyeFrames({head,positions}){
  if(!head?.eyeLeft?.length||!head.eyeRight?.length)return null
  const world=frame(positions).multiply(frame(head.anchor).invert())
  const centre=eye=>new Box3().setFromArray(eye).getCenter(new Vector3()).applyMatrix4(world)
  const left=centre(head.eyeLeft),right=centre(head.eyeRight)
  return {world:world.setPosition(left.clone().lerp(right,.5)),left,right}
}
export function gazeFrame(model){
  return eyeFrames(model)?.world??null
}

// Project in each globe's own frame. Retain the midpoint so the existing
// gaze pad can display and resume manual control of a binocular pose.
export function binocularGaze(model,point){
  const frames=eyeFrames(model)
  if(!frames)return null
  const {world}=frames
  const mid=gazeAt(world,point)
  const left=gazeAt(world.setPosition(frames.left),point)
  const right=gazeAt(world.setPosition(frames.right),point)
  if(!mid||!left||!right)return null
  return {...mid,left,right,limited:mid.limited||left.limited||right.limited}
}

// Raw channels override the shared controls in the rig. Write the opposing
// zeros too, otherwise a target between the eyes can make one side cancel.
export function writeGaze(head,{x,y,left,right}){
  if(typeof head.expression==='string')head.expression={...allExpressionPresets[head.expression]?.values}
  Object.assign(head.expression??={},{lookX:x,lookY:y})
  for(const key of Object.keys(head.rawExpression??{}))if(gazeKey(key))delete head.rawExpression[key]
  if(!left||!right)return
  const raw=head.rawExpression??={}
  for(const [side,aim] of [['L',left],['R',right]]){
    raw['eyeLookLeft'+side]=Math.max(0,-aim.x)
    raw['eyeLookRight'+side]=Math.max(0,aim.x)
    raw['eyeLookDown'+side]=Math.max(0,-aim.y)
    raw['eyeLookUp'+side]=Math.max(0,aim.y)
  }
}

// One shared direction, not binocular convergence. Approximate full
// travel of the native look controls, in degrees; positive X on the
// pad is the character's right (negative local X).
export function gazeAt(eyes,point){
  if(!eyes)return null
  const {x,y,z}=point.clone().applyMatrix4(eyes.clone().invert())
  if(!Number.isFinite(x+y+z)||z<=1e-6)return null
  const yaw=Math.atan2(-x,z)*180/Math.PI
  const pitch=Math.atan2(y,Math.hypot(x,z))*180/Math.PI
  const u=yaw/40,v=pitch/(pitch<0?40:30)
  const clamp=n=>Math.max(-1,Math.min(1,n))
  return {x:clamp(u),y:clamp(v),limited:Math.abs(u)>1||Math.abs(v)>1}
}
