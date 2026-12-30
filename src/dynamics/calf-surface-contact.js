import {Triangle,Vector3} from 'three'

// Even with all vertices clear, a coarse chord may enter a curved probe.
// Project the closest triangle point, distributing the minimum correction
// back to the three vertices with the very same barycentric weights.
export function seatProbe(positions,triangles,center,radius){
  const tri=new Triangle(),near=new Vector3(),weights=new Vector3()
  const r2=radius*radius
  let max=0
  for(let pass=0;pass<10;pass++){
    let depth=0
    for(let k=0;k<triangles.length;k+=3){
      const a=triangles[k],b=triangles[k+1],c=triangles[k+2]
      tri.a.fromArray(positions,a);tri.b.fromArray(positions,b);tri.c.fromArray(positions,c)
      tri.closestPointToPoint(center,near)
      const d2=near.distanceToSquared(center)
      if(d2>=r2||d2<1e-16||!tri.getBarycoord(near,weights))continue
      const d=Math.sqrt(d2)
      depth=Math.max(depth,radius-d)
      if(radius-d<1e-6)continue
      near.sub(center).multiplyScalar((radius-d+.000003)/(d*weights.lengthSq()))
      tri.a.addScaledVector(near,weights.x).toArray(positions,a)
      tri.b.addScaledVector(near,weights.y).toArray(positions,b)
      tri.c.addScaledVector(near,weights.z).toArray(positions,c)
    }
    max=Math.max(max,depth)
    if(depth<.000002)return {max,remaining:depth}
  }
  return {max,remaining:undefined}
}
