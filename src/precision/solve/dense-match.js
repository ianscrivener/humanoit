// A residual fit has no freedom to re-register a feature. Match across the
// skin normal or the visible lip rim. All distances here are registered millimetres.
import {DoubleSide,Ray,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {smooth} from '../../math/mesh.js'
import {meshOf} from './head-parts.js'
import {vertexNormals,wrapTarget} from './wrap-target.js'
import {surfaceEvidence} from './dense-samples.js'

const dot=(n,a,b)=>n[a]*n[b]+n[a+1]*n[b+1]+n[a+2]*n[b+2]
const dist=(p,a,b)=>Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2])

// A strand, a spike tip or skin behind a fold may have a perfectly suitable
// nearest triangle. Require one unambiguous crossing and agreement with the
// tangent plane at the nearest point. Never slide over to a neighbouring wall.
function probe(bvh,source,max,{closest,flag}){
  const ray=new Ray(),p=new Vector3(),n=new Vector3(),q=new Vector3(),m=new Vector3(),hit=new Float64Array(7)
  function along(cosine,i,distance,confidence){
    if(cosine<=.45)return 'orientation'
    ray.origin.copy(p).addScaledVector(n,max)
    ray.direction.copy(n).negate()
    const crossings=bvh.raycast(ray,DoubleSide,0,2*max)
    if(!crossings.length)return 'noRay'
    const d=max-crossings[0].distance
    for(const h of crossings){
      const excluded=flag(h.faceIndex)
      if(excluded)return excluded&1?'strand':'border'
      if(Math.abs(max-h.distance-d)>.005)return 'occluded'
      if(h.face.normal.dot(n)<.3)return 'orientation'
    }
    // If the normal intersects another part of this head before reaching
    // the target, even a single scan crossing belongs to the wrong layer.
    ray.direction.copy(n).multiplyScalar(Math.sign(d)||1)
    ray.origin.copy(p).addScaledVector(ray.direction,.025)
    if(Math.abs(d)>.05&&source.raycastFirst(ray,DoubleSide,0,Math.abs(d)-.025))return 'occluded'
    const error=Math.abs(q.dot(m)-d*cosine),tolerance=.18+.12*Math.abs(d)
    if(error>=tolerance)return 'disagreement'
    const c=smooth(.45,.87,cosine)*smooth(tolerance,tolerance*.25,error)*smooth(max,.8*max,Math.abs(d))
    if(c<=.01)return 'lowConfidence'
    distance[i]=d
    confidence[i]=c
  }
  return (base,normals,i,distance,confidence,lip,direction,plane)=>{
    const j=3*i
    p.fromArray(base,j);n.fromArray(normals,j).normalize()
    if(!n.lengthSq()||!closest(p.x,p.y,p.z,max,hit))return 'outOfReach'
    if(hit[6])return hit[6]&1?'strand':'border'
    q.fromArray(hit).sub(p);m.fromArray(hit,3)
    if(plane)m.toArray(plane)
    const cosine=m.dot(n)
    const miss=along(cosine,i,distance,confidence)
    if(!lip||!miss||miss==='strand'||miss==='border')return miss
    // At the line between the lips the upper and lower normals point at
    // one another. A normal ray crosses both rolls. For a visible rim use
    // the anterior depth instead, leaving the separating height untouched.
    if(n.z<.84&&cosine>.3){
      ray.direction.set(0,0,1)
      ray.origin.copy(p).addScaledVector(ray.direction,.025)
      if(n.z<=0||source.raycastFirst(ray,DoubleSide,0,30))return 'hiddenLip'
      ray.origin.copy(p);ray.origin.z+=max
      ray.direction.z=-1
      const front=bvh.raycast(ray,DoubleSide,0,2*max)
      const h=front[0]
      if(h&&front.every(r=>!flag(r.faceIndex)&&Math.abs(h.distance-r.distance)<.005)){
        const d=max-h.distance,error=Math.abs(q.dot(m)-d*m.z)
        const c=smooth(.3,.8,cosine)*smooth(.12,.45,m.z)*smooth(.24,.07,error)*
          smooth(Math.min(max,1.5),Math.min(.7*max,.8),Math.abs(d))
        if(c>.05&&h.face.normal.dot(n)>.3&&h.face.normal.z>.1){
          distance[i]=d;confidence[i]=c;direction.set([0,0,1],j)
          return
        }
      }
    }
    return miss
  }
}

// Reject isolated spikes before filtering so they cannot bleed into adjacent
// skin. Work on signed residuals on this surface, never across the mouth or
// to the other side of a crease. Well-supported fine detail stays local.
function filter(links,base,n,active,d,c,reason,direction){
  const scores=c.slice()
  for(const i of active){
    if(!c[i])continue
    const around=[]
    let width=0
    for(const j of links[i]){
      if(!c[j]||dot(n,3*i,3*j)<.7)continue
      around.push(d[j]);width+=dist(base,3*i,3*j)
    }
    if(around.length<2){scores[i]=0;reason[i]='isolated';continue}
    around.sort((a,b)=>a-b)
    const median=.5*(around[around.length>>1]+around[(around.length-1)>>1])
    const tolerance=.18+.3*Math.min(2,width/around.length)
    scores[i]*=smooth(tolerance,tolerance*.35,Math.abs(d[i]-median))
    if(scores[i]<.01){scores[i]=0;reason[i]='spike'}
  }
  // Only borrow from credible neighbours. The correction remains between
  // zero and this vertex's own target so smoothing cannot introduce a dent.
  const result=new Float64Array(base.length)
  for(const i of active){
    if(!scores[i])continue
    let weight=0,sum=0
    for(const j of links[i]){
      if(!scores[j])continue
      const w=scores[j]*smooth(.65,.95,dot(n,3*i,3*j))/(1+((d[i]-d[j])/.4)**2)
      sum+=w*d[j];weight+=w
    }
    const local=weight ? .8*d[i]+.2*sum/weight : d[i]
    const step=Math.sign(d[i])*Math.min(Math.abs(d[i]),Math.max(0,Math.sign(d[i])*local))*scores[i]
    for(let k=0;k<3;k++)result[3*i+k]=step*direction[3*i+k]
  }
  return result
}

// A confidence cliff near a cut, a strand or a missing scan patch must also
// taper on the template. Bound the difference in travel across each edge,
// lowering the larger displacement first. Never fill in protected rows.
export function limitGradient(base,links,move,trust){
  for(let pass=0;pass<16;pass++){
    let changed=false
    for(let i=0;i<links.length;i++){
      const a=3*i
      let r=Math.hypot(move[a],move[a+1],move[a+2])
      if(!r)continue
      for(const j of links[i]){
        const b=3*j,other=Math.hypot(move[b],move[b+1],move[b+2])
        if(r<other)continue
        const verified=trust?Math.min(trust[i],trust[j]):0
        const limit=(.48+.26*verified)*dist(base,a,b),difference=dist(move,a,b)
        if(difference<=limit+.001)continue
        // Intersect this displacement direction with a ball about its
        // neighbour. Scaling the longer one by limit / difference alone
        // can overshoot the neighbour and leave a ripple on a flat patch.
        const parallel=dot(move,a,b)/r
        const reach=parallel+Math.sqrt(Math.max(0,limit**2-other**2+parallel**2))
        if(reach>=other){
          for(let k=0;k<3;k++)move[a+k]*=reach/r
          r=reach
        }else{
          // The directions diverge too far to fix one end alone.
          const radius=limit/Math.sqrt(2-2*parallel/other)
          for(let k=0;k<3;k++){
            move[a+k]*=radius/r
            move[b+k]*=radius/other
          }
          r=radius
        }
        changed=true
      }
    }
    if(!changed)break
  }
}

export function matchSkin({bvh,base,mask,parts,maxDistanceMm}){
  const {outer,links,regions}=parts,n=vertexNormals(base,outer),count=mask.length
  const source=new MeshBVH(meshOf(Float32Array.from(base),outer),{indirect:true})
  const target=wrapTarget(bvh),match=probe(bvh,source,maxDistanceMm,target)
  const d=new Float64Array(count),c=new Float64Array(count)
  const active=[],needed=new Set(),reason=new Array(count),lip=new Uint8Array(count),direction=n.slice()
  for(const [f,name] of regions.entries())if(name==='Lip seam'||name==='Lips')
    for(let k=0;k<3;k++)lip[outer[3*f+k]]=1
  // Sample one ring beyond the brush only for testing local support. No
  // vertex beyond the brush can receive a displacement.
  for(let i=0;i<count;i++)if(mask[i]){
    active.push(i);needed.add(i)
    for(const j of links[i])needed.add(j)
  }
  for(const i of needed)reason[i]=match(base,n,i,d,c,lip[i],direction)
  const offsets=filter(links,base,n,active,d,c,reason,direction)
  const {trust,step,report}=surfaceEvidence({match,parts,base,n,d,c,direction,mask,reason,active,lip,
    bvh,flag:target.flag,offsets})
  for(const i of active){
    if(!trust[i]||reason[i])continue
    const value=Math.max(-maxDistanceMm,Math.min(maxDistanceMm,step[i]))
    for(let j=3*i;j<3*i+3;j++)offsets[j]+=trust[i]*(value*direction[j]-offsets[j])
  }
  const rejected={},ids=[]
  for(const i of active){
    if(reason[i])rejected[reason[i]]=(rejected[reason[i]]??0)+1
    else ids.push(i)
  }
  const point=new Vector3(),hit={point:new Vector3()}
  const errors=positions=>ids.map(i=>bvh.closestPointToPoint(point.fromArray(positions,3*i),hit).distance)
  return {offsets,ids,rejected,errors,reason,direction,trust,evidence:report}
}
