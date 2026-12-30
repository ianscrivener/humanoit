import {BufferGeometry,BufferAttribute,Triangle,Vector3} from 'three'
import {MeshBVH,CENTER} from 'three-mesh-bvh'
import {footBindingTriangles} from './foot-residual.js'
import {coverPoints} from './foot-contacts.js'

// Bind near-surface samples to skin in the fitted material chart. Never
// switch witnesses across a toe gap as the toes bend or touch. Distances
// are a cover estimate along the local normal, not an intersection test.
export function coverSearch(fit,map){
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(fit.position,3))
  geometry.setIndex(new BufferAttribute(fit.tri,1))
  const tree=new MeshBVH(geometry,{strategy:CENTER,indirect:true})
  const q=new Vector3(),n=new Vector3()
  const skin=new Triangle(),hit={point:new Vector3()}
  function collect(pts,rigid,min,binding){
    const samples=[]
    for(let k=0;k<pts.length;k+=3){
      if(!rigid&&binding.gap[k/3]>min+1.5)continue
      q.fromArray(pts,k)
      const near=tree.closestPointToPoint(q,hit,0,Math.max(5,min+2))
      if(!near)continue
      const j=near.faceIndex*3
      const a=fit.tri[j],b=fit.tri[j+1],c=fit.tri[j+2]
      skin.setFromAttributeAndIndices(geometry.attributes.position,a,b,c)
      // Ignore the open cut at the very top of the calf.
      if(Math.abs(q.sub(hit.point).dot(skin.getNormal(n)))<near.distance*.65)continue
      samples.push({k,a:3*map[a],b:3*map[b],c:3*map[c]})
    }
    return samples
  }
  return {collect,dispose:()=>geometry.dispose()}
}

// Only the original local study needs a mesh search at runtime.
export function coverSamples(fit,map,sign,body,imported){
  const cover=fit[sign>0?'left':'right'].cover
  const search=cover?null:coverSearch(fit,map)
  const bound=imported??(cover&&coverPoints(cover,footBindingTriangles(body,fit.topology),sign))
  const q=new Vector3(),n=new Vector3(),delta=new Vector3()
  const skin=new Triangle(),hit={point:new Vector3()}
  function collect({id,pts,kind},binding){
    let min=Infinity
    for(const d of binding.gap)min=Math.min(min,d)
    const rigid=kind==='bone'
    const samples=search?search.collect(pts,rigid,min,binding):bound.get(String(id))
    if(!samples||samples.some(s=>s.k>=pts.length))throw Error('Incompatible foot cover samples.')
    function measure(part,current){
      const out=part.positions
      delta.set(0,0,0)
      let cover=Infinity
      // Correct only the most exposed point per pass. Moving the whole
      // rigid part preserves the joint's cortical surface and its length.
      for(let pass=0;pass<(rigid?3:1);pass++){
        cover=Infinity
        let violation=0
        for(const {k,a,b,c} of samples){
          skin.a.fromArray(current,a)
          skin.b.fromArray(current,b)
          skin.c.fromArray(current,c)
          skin.getNormal(n).multiplyScalar(sign)
          if(!n.lengthSq())continue
          q.fromArray(out,k)
          if(rigid)q.add(delta)
          const d=n.dot(skin.a)-n.dot(q)
          if(d>cover&&(rigid||d>=.0002))continue
          // Only constrain points over the face. A folded web can be
          // alongside the sample on the far extension of the same plane.
          q.addScaledVector(n,d)
          skin.closestPointToPoint(q,hit.point)
          if(hit.point.distanceToSquared(q)>.0015**2)continue
          cover=Math.min(d,cover)
          const amount=.0002-d
          if(amount<=0)continue
          if(rigid){
            violation=amount
            correction.copy(n).multiplyScalar(-amount)
          }else q.addScaledVector(n,-.0002).toArray(out,k)
        }
        if(!violation||pass===2)break
        delta.add(correction).clampLength(0,.0035)
      }
      if(rigid&&delta.lengthSq()){
        for(let i=0;i<out.length;i+=3)q.fromArray(out,i).add(delta).toArray(out,i)
      }
      part.thickness=Math.max(0,Number.isFinite(cover)?1000*cover:min)
    }
    const correction=new Vector3()
    return measure
  }
  return {collect,dispose:()=>search?.dispose()}
}
