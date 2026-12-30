import {Triangle,Vector3} from 'three'

// Bind only: snapshot one ungrouped, indexed cover. The same rest mesh
// takes tens of thousands of queries. Decode each triangle once and
// preserve three-mesh-bvh 0.9.5's nearest-face order (see parity test).
export function legWitness(tree,faces,skin){
  const points=new Array(skin.length/3),path=[]
  const vertex=i=>points[i]??=new Vector3().fromArray(skin,3*i)
  tree.traverse((depth,leaf,box,start,count)=>{
    const node={box,left:null,right:null,items:null}
    if(depth){
      const parent=path[depth-1]
      if(parent.left)parent.right=node
      else parent.left=node
    }
    path[depth]=node
    if(!leaf)return
    node.items=[]
    for(let i=start;i<start+count;i++){
      const face=tree.resolveTriangleIndex(i),k=face*3
      const tri=new Triangle(vertex(faces[k]),vertex(faces[k+1]),vertex(faces[k+2]))
      node.items.push({face,tri})
    }
  })

  const closest=new Vector3(),root=path[0]
  const gap=(x,a,b)=>x<a?a-x:x>b?x-b:0
  let point,hit,best,limit
  function bound(b){
    const x=gap(point.x,b[0],b[3]),y=gap(point.y,b[1],b[4]),z=gap(point.z,b[2],b[5])
    return x*x+y*y+z*z
  }
  function visit(node,d){
    // Match closestPointToPoint: the radius prunes child boxes, not
    // individual triangles. The first face wins a shared-edge tie.
    if(d>=best||d>=limit)return
    const {left,right,items}=node
    if(items){
      for(const {face,tri} of items){
        tri.closestPointToPoint(point,closest)
        const dist=point.distanceToSquared(closest)
        if(dist<best){
          best=dist
          hit.point.copy(closest)
          hit.faceIndex=face
        }
      }
    }else{
      const a=bound(left.box),b=bound(right.box)
      if(a<=b){visit(left,a);visit(right,b)}
      else{visit(right,b);visit(left,a)}
    }
  }
  return (p,out,radius)=>{
    point=p;hit=out;best=Infinity;limit=radius*radius
    visit(root,-1) // The root is always visited, even for a single leaf.
    if(best===Infinity)return null
    hit.distance=Math.sqrt(best)
    return hit
  }
}
