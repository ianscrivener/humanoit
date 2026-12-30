import {Vector3} from 'three'
import {createNativeBody} from '../epic/native.js'
import {solveDesign} from '../epic/design.js'
import {deform} from '../epic/shape.js'
import {asianPreset} from '../survey/asian.js'
import {headLandmarks} from '../epic/head-landmarks.js'
import {headFrame} from '../head/index.js'

// The same bind as the body editor, in Face Studio's fixed camera
// frame. The head itself is applied only once, after this rigid + scale fit.
export async function previewBody(data,options){
  const native=await createNativeBody(data,options)
  const {raw}=solveDesign(native,{asian:asianPreset},'asian')
  const p=deform(data,raw)
  const frame=headFrame(data.anchor,headLandmarks).multiply(headFrame(p,headLandmarks).invert())
  const mid=a=>new Vector3().fromArray(a,headLandmarks.left.cheek*3).lerp(new Vector3().fromArray(a,headLandmarks.right.cheek*3),.5)
  const offset=mid(data.anchor).sub(mid(p).applyMatrix4(frame))
  const v=new Vector3()
  for(let i=0;i<p.length;i+=3)v.fromArray(p,i).applyMatrix4(frame).add(offset).toArray(p,i)
  return p
}
