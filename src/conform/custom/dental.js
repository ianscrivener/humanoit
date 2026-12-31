import {Matrix4,Vector3} from 'three'
import {solveAlignment} from '../alignment.js'

// A scan constrains the skin, never the teeth. Compare the inferred supports
// with the motion of the *finished* lower face, including refinement. Work in
// native centimetres before the body weld, so stature and pose cancel out.
export function seatScanMouth(head,base,snapshot){
  const ids=new Set()
  for(const {vertex,region} of head.landmarks){
    if(!/^(mouth|chin|jaw)(_[LR])?$/.test(region))continue
    ids.add(vertex)
    ids.add(head.mirrorVertex(vertex))
  }
  if(ids.size<4)return false
  const points=positions=>{
    const out=[]
    for(const v of ids)out.push(positions[3*v],positions[3*v+1],positions[3*v+2])
    return out
  }
  const {matrix,scale}=solveAlignment(points(base.head),points(snapshot.head))
  if(scale<.1||scale>5)throw Error('Could not verify the fitted jaw. Check the scan and pins.')
  const move=new Matrix4().fromArray(matrix).scale(new Vector3().setScalar(scale))
  const p=new Vector3(),q=new Vector3()
  const expected=(part,k)=>p.fromArray(base[part],k).applyMatrix4(move)
  const error=(part,k)=>expected(part,k).distanceToSquared(q.fromArray(snapshot[part],k))
  let residual=0
  for(const v of ids)residual+=error('head',3*v)
  // Preserve the solver's natural differences between the two arches. Require
  // drift beyond both 6 mm at template scale and three times the local RMS.
  const limit=Math.max((.6*scale)**2,9*residual/ids.size)
  // Use the actual six rigid samples that drive the two moving jaw frames.
  // Crown details, tongue and lining vertices do not determine placement.
  const detached=base.jawPins.some(id=>error('teeth',3*id)>limit)
  if(detached){
    // Transport the whole dental block together, keeping the neutral bite.
    for(let k=0;k<base.teeth.length;k+=3)expected('teeth',k).toArray(snapshot.teeth,k)
  }
  // An intact rest surface can still rotate around detached bind pivots
  // during a smile. Only replace outlying oral joints, never skin controls.
  let repaired=detached
  for(const [i,name] of base.jointNames.entries()){
    if(!/^FACIAL_C_(Jaw$|Teeth|Tongue)/.test(name))continue
    const k=3*i
    if(error('joints',k)>limit){
      expected('joints',k).toArray(snapshot.joints,k)
      repaired=true
    }
  }
  return repaired
}
