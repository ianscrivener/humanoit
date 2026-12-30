import {Matrix4,Vector3} from 'three'
import {HEAD,JOINTS,TEETH} from './archive.js'
import {jawMatrix} from './dental-frame.js'

// Dental offsets and face archives are indexed against a fixed-size part.
// Only the crowns and their supports still correspond to imported samples.
// Place the generated soft tissue with the fitted jaws before animation.
// Keep the imported buffers and the identity caches immutable.
export function seatMouth(db,delta){
  if(!db.teethMask)return delta
  const {fit,native,teethMask,toothUV,jaws}=db
  const origin=3*(HEAD+JOINTS)
  const frame=new Matrix4().set(...fit,0,0,0,1)
  const back=frame.clone().invert()
  const pins=new Float64Array(3*TEETH)
  const p=new Vector3(),q=new Vector3()
  for(const {ids} of jaws)for(const id of ids){
    const i=3*id
    if(!teethMask[id])throw Error('Invalid procedural jaw attachment')
    p.fromArray(native,3*HEAD+i).add(q.fromArray(delta,origin+i))
      .applyMatrix4(frame).multiplyScalar(.01).toArray(pins,i)
  }
  const [upper,lower]=jaws.map(j=>jawMatrix(j,pins))
  const out=delta.slice()
  for(let id=0;id<TEETH;id++){
    if(teethMask[id])continue
    const i=3*id,j=3*HEAD+i
    p.fromArray(native,j).applyMatrix4(frame).multiplyScalar(.01)
    // The tongue rests on the mandible. Only the pharyngeal wall
    // interpolates up to the palate, as in the procedural skin binding.
    const t=toothUV[2*id+1]>.30?0:Math.min(1,Math.max(0,(p.y-1.530)/.020))
    q.copy(p).applyMatrix4(upper)
    p.applyMatrix4(lower).lerp(q,t*t*(3-2*t))
    p.multiplyScalar(100).applyMatrix4(back).sub(q.fromArray(native,j)).toArray(out,origin+i)
  }
  return out
}
