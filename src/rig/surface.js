import {BufferAttribute,BufferGeometry,Vector3} from 'three'
import {surfaceNormals} from '../character/surface-flow.js'
import {HEAD} from '../head/archive.js'

// Calculate normal deltas on the fitted welded mesh. The exported UV
// split copies are identical, including the seams around the ears and lips.
export function shapeNormals(g,b,m){
  if(!g.morphAttributes.position?.length)return
  const ids=b.baseIndex,base=m.positions,temp=base.slice(),normal=new Float32Array(base.length)
  const field=surfaceNormals(b)
  const src=field(base)
  g.morphAttributes.normal=g.morphAttributes.position.map(attr=>{
    const delta=attr.array
    for(let i=0;i<ids.length;i++){
      const k=ids[i]*3
      if(k>=HEAD*3)continue
      for(let t=0;t<3;t++)temp[k+t]=base[k+t]+delta[i*3+t]
    }
    field(temp,normal)
    const dst=new Float32Array(delta.length)
    for(let i=0;i<ids.length;i++){
      const k=ids[i]*3
      if(k>=HEAD*3)continue
      for(let t=0;t<3;t++){
        const d=normal[k+t]-src[k+t]
        dst[i*3+t]=Math.abs(d)>.0002?d:0
      }
    }
    const out=new BufferAttribute(dst,3);out.name=attr.name
    return out
  })
}
// Three's default tangent builder yields a zero for degenerate UV triangles.
// Fall back to an orthogonal frame there to avoid invalid glTF tangents.
export function portableTangents(g,original){
  if(!g.index||!g.attributes.normal||!g.attributes.uv)return
  if(original){
    // A new chart seam is not a tangent seam for the existing normal map.
    // Average contributions on its authored index set, then copy the frame.
    const compact=new BufferGeometry()
    compact.setIndex(new BufferAttribute(original.indices,1))
    for(const key of ['position','normal','uv']){
      const attr=g.attributes[key],n=attr.itemSize
      compact.setAttribute(key,new BufferAttribute(attr.array.subarray(0,n*original.baseIndex.length),n))
    }
    portableTangents(compact)
    const frames=compact.attributes.tangent.array,out=new Float32Array(original.source.length*4)
    for(let i=0;i<original.source.length;i++){
      const j=4*original.source[i]
      for(let k=0;k<4;k++)out[4*i+k]=frames[j+k]
    }
    g.setAttribute('tangent',new BufferAttribute(out,4))
    compact.dispose()
    return
  }
  g.computeTangents()
  const t=g.attributes.tangent,n=g.attributes.normal
  const v=new Vector3(),p=new Vector3()
  for(let i=0;i<t.count;i++){
    v.fromBufferAttribute(t,i)
    if(v.lengthSq()>.99&&v.lengthSq()<1.01)continue
    p.fromBufferAttribute(n,i)
    if(Math.abs(p.y)<.9)v.set(0,1,0)
    else v.set(1,0,0)
    v.cross(p).normalize()
    t.setXYZW(i,v.x,v.y,v.z,1)
  }
}
