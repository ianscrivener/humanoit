// All surface distances are in the frozen head frame, in millimetres.
// No scan texture, authored normals or lighting enter this calculation.
import {DoubleSide,Ray} from 'three'
import {smooth} from '../../../src/math/mesh.js'
import {classifyScan} from '../../../src/precision/solve/wrap-target.js'

// One short segment, centered on the wearer and parallel to the interpolated
// shading normal. A hit behind an eyelid or a thin sheet is ambiguous. An
// exact edge may be returned by both triangles at the same depth.
export function normalProbe(bvh,reach,scan=classifyScan(bvh)){
  const {normal,flags,t}=scan,ray=new Ray()
  return (point,axis,out)=>{
    ray.origin.copy(point).addScaledVector(axis,reach)
    ray.direction.copy(axis).negate()
    const hits=bvh.raycast(ray,DoubleSide,0,2*reach)
    if(!hits.length)return 'miss'
    const hit=hits[0]
    for(const other of hits){
      const k=3*other.faceIndex,excluded=flags[t[k]]|flags[t[k+1]]|flags[t[k+2]]
      if(excluded)return excluded&1?'strand':'cut'
      if(Math.abs(other.distance-hit.distance)>.005)return 'occluded'
      if(other.face.normal.dot(axis)<.35)return 'fold'
    }
    const {x,y,z}=hit.barycoord
    const j=3*hit.faceIndex,a=3*t[j],b=3*t[j+1],c=3*t[j+2]
    const n=out.normal
    n.set(x*normal[a]+y*normal[b]+z*normal[c],
      x*normal[a+1]+y*normal[b+1]+z*normal[c+1],
      x*normal[a+2]+y*normal[b+2]+z*normal[c+2]).normalize()
    // A large change in one facet is more likely a stray spike or a
    // ridge of hair than reliable fine relief. Fade at both limits.
    const cosine=n.dot(axis),flat=n.dot(hit.face.normal)
    const depth=reach-hit.distance
    const confidence=smooth(.64,.91,cosine)*smooth(.77,.96,flat)*
      smooth(reach,Math.min(.55,.55*reach),Math.abs(depth))
    if(!(confidence>.01))return 'lowConfidence'
    out.depth=depth
    out.confidence=confidence
    out.cosine=cosine
  }
}
