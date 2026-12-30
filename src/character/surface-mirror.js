import {Triangle,Vector3} from 'three'
import {topology} from '../math/mesh.js'

// Reflect in the fitted bind. Search by height first, then minimize 3D
// distance, keeping the two banks of tight creases distinct. Store only
// the spatial order. Saved discrete addresses must be reciprocal even
// when the reflected position falls between samples.
export function surfaceMirror({originMesh:p,triangles,headEnd},size){
  if(!Number.isInteger(size)||size<3||size>65536||!p||p.length<3*size||p.length%3||!triangles||
     !Number.isInteger(headEnd)||headEnd<3||headEnd%3||headEnd>triangles.length)
    throw Error('Invalid symmetry surface dimensions')
  let extent=0
  for(let i=0;i<3*size;i++){
    if(!Number.isFinite(p[i]))throw Error('Invalid symmetry surface coordinate')
    if(i%3===0)extent=Math.max(extent,Math.abs(p[i]))
  }
  if(!extent)throw Error('Invalid symmetry surface extent')
  const faces=triangles.subarray?.(0,headEnd)??triangles.slice(0,headEnd)
  const covered=new Uint8Array(size)
  for(let i=0;i<faces.length;i++){
    const id=faces[i]
    if(!Number.isInteger(id)||id<0||id>=size||id===faces[i-i%3+(i+1)%3])
      throw Error('Invalid symmetry surface triangle')
    covered[id]=1
  }
  if(covered.includes(0))throw Error('Incomplete symmetry surface')
  const order=Uint16Array.from({length:size},(_,i)=>i).sort((a,b)=>p[3*a+1]-p[3*b+1])
  const limit=(extent/128)**2
  function vertex(id){
    if(!Number.isInteger(id)||id<0||id>=size)return
    const x=-p[3*id],y=p[3*id+1],z=p[3*id+2]
    let lo=0,hi=size
    while(lo<hi){
      const mid=(lo+hi)>>1
      if(p[3*order[mid]+1]<y)lo=mid+1
      else hi=mid
    }
    let best=limit,nearest
    for(const step of [-1,1]){
      for(let j=step<0?lo-1:lo;j>=0&&j<size;j+=step){
        const v=order[j],k=3*v,dy=(p[k+1]-y)**2
        if(dy>best)break
        const distance=dy+(p[k]-x)**2+(p[k+2]-z)**2
        if(distance<best){best=distance;nearest=v}
        else if(distance===best)nearest=undefined
      }
    }
    return nearest
  }
  for(let i=0;i<size;i++){
    const mate=vertex(i)
    if(vertex(mate)!==i||mate!==i&&p[3*i]*p[3*mate]>=0)
      throw Error('Ambiguous or asymmetric reflected bind')
  }

  // Project onto the incident triangles only. The barycentric coordinates
  // belong to the bind, so a posed lip cannot jump to the other lip and
  // the same brush center follows a rotated or sculpted working surface.
  let mesh
  function point(id,positions){
    const mate=vertex(id)
    if(mate===undefined||positions.length<3*size)throw Error('Invalid mirrored brush point')
    const value=new Vector3().fromArray(positions,3*mate)
    if(id===mate)return value.toArray()
    const target=new Vector3().fromArray(p,3*id)
    target.x=-target.x
    const triangle=new Triangle(),closest=new Vector3(),weights=new Vector3()
    triangle.a.fromArray(p,3*mate)
    let best=target.distanceToSquared(triangle.a)
    if(!best)return value.toArray()
    mesh??=topology(size,faces)
    for(let k=mesh.offsets[mate];k<mesh.offsets[mate+1];k+=2){
      const b=mesh.neighbors[k],c=mesh.neighbors[k+1]
      triangle.b.fromArray(p,3*b)
      triangle.c.fromArray(p,3*c)
      triangle.closestPointToPoint(target,closest)
      const d=closest.distanceToSquared(target)
      if(!(d<best)||!triangle.getBarycoord(closest,weights))continue
      best=d
      for(let j=0;j<3;j++){
        const a=positions[3*mate+j]
        value.setComponent(j,a+weights.y*(positions[3*b+j]-a)+weights.z*(positions[3*c+j]-a))
      }
    }
    return value.toArray()
  }
  return {size,vertex,point}
}
