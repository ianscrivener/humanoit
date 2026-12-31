// Which body vertices to hide under a fitted garment: one static set which, over
// all the given poses, leaves neither more hole nor more skin through the cloth
// than showing another vertex would. Metres, triangles wound outward on the body.
import {BufferAttribute,BufferGeometry,DoubleSide,Ray,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {normals} from '../math/mesh.js'
import {ownSkin} from '../clothing/own-skin.js'
import {openEdges} from './clothing-wear.js'

export const cover=.06,depth=.04    // cloth this far outward or inward of the skin covers it
export const facing=.3              // least agreement of the two normals for that
const margin=.01                    // hidden skin stays this far from uncovered skin
const through=.02,edge=.006         // skin this far outside the cloth, away from its open edges, pokes through it
const backing=.012                  // shown skin this far behind a hidden point fills it
// Points of a triangle which are looked at: the centre, near each corner and
// near the middle of each edge. Without the last three a hole can stay between them.
const samples=[[1/3,1/3,1/3],[.9,.05,.05],[.05,.9,.05],[.05,.05,.9],[.48,.48,.04],[.04,.48,.48],[.48,.04,.48]]
const views=[-25,0,40].flatMap(elevation=>Array.from({length:8},(_,i)=>{
  const a=Math.PI/4*i,b=Math.PI/180*elevation
  return new Vector3(Math.sin(a)*Math.cos(b),Math.sin(b),Math.cos(a)*Math.cos(b))
}))

export const base64=a=>{
  const bytes=new Uint8Array(a.buffer,a.byteOffset,a.byteLength)
  let text=''
  for(let i=0;i<bytes.length;i+=0x8000)text+=String.fromCharCode(...bytes.subarray(i,i+0x8000))
  return btoa(text)
}

export function tree(positions,triangles){
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(
    positions instanceof Float32Array?positions:new Float32Array(positions),3))
  geometry.setIndex(new BufferAttribute(triangles,1))
  return new MeshBVH(geometry,{indirect:true,setBoundingBox:false})
}

export function faceNormals(points,triangles,sign){
  const a=new Vector3(),b=new Vector3()
  return (f,out)=>{
    a.fromArray(points,3*triangles[3*f])
    out.fromArray(points,3*triangles[3*f+1]).sub(a)
    b.fromArray(points,3*triangles[3*f+2]).sub(a)
    return out.cross(b).normalize().multiplyScalar(sign)
  }
}

// Whether any of the points lies within the radius of p.
function within(points,ids,radius){
  const key=(x,y,z)=>x+','+y+','+z,cells=new Map()
  const cell=(points,i)=>[0,1,2].map(a=>Math.floor(points[3*i+a]/radius))
  for(const i of ids){
    const k=key(...cell(points,i))
    if(!cells.has(k))cells.set(k,[])
    cells.get(k).push(i)
  }
  return p=>{
    const at=p.map(v=>Math.floor(v/radius))
    for(let x=-1;x<2;x++)for(let y=-1;y<2;y++)for(let z=-1;z<2;z++)
      for(const i of cells.get(key(at[0]+x,at[1]+y,at[2]+z))??[])
        if(Math.hypot(points[3*i]-p[0],points[3*i+1]-p[1],points[3*i+2]-p[2])<=radius)return true
    return false
  }
}

// garment: {triangles,meshVertex}. fitted: {positions,skin} as wearAsStored gives
// them. model: {jointNames,triangles,restPositions,restRotations}. Vertices below
// headVertices stay. poses: [{positions,joints,rotations,skinMatrices,posed?}].
// Returns {hidden?:{count,bits},restored,empty?}: hidden as own-skin.js reads it,
// restored the vertices which the rays took back.
export function clothingMask({garment,fitted,model,headVertices,poses}){
  const {triangles,restPositions}=model,count=restPositions.length/3
  const cloth=garment.triangles,clothPoints=fitted.positions
  const ray=new Ray(),n=new Vector3(),m=new Vector3(),p=new Vector3()
  const cast=(origin,direction,offset)=>{
    ray.origin.copy(origin).addScaledVector(direction,offset)
    ray.direction.copy(direction)
    return ray
  }

  // Covered and uncovered skin in the rest pose.
  const rest=Float32Array.from(restPositions),skinNormals=normals(rest,triangles)
  const restCloth=tree(clothPoints,cloth),restNormal=faceNormals(clothPoints,cloth,1)
  // The winding of the garment is not known: it looks away from the body.
  const restBody=tree(rest,triangles),bodyNormal=faceNormals(rest,triangles,1)
  let vote=0
  for(let f=0,step=Math.max(1,Math.floor(cloth.length/3/2000));f<cloth.length/3;f+=step){
    p.set(0,0,0)
    for(let k=0;k<3;k++)p.add(m.fromArray(clothPoints,3*cloth[3*f+k]))
    const hit=restBody.closestPointToPoint(p.divideScalar(3))
    vote+=restNormal(f,n).dot(bodyNormal(hit.faceIndex,m))
  }
  const sign=vote<0?-1:1

  const used=new Uint8Array(count),under=new Uint8Array(count)
  for(const v of triangles)used[v]=1
  const up=new Vector3(),down=new Vector3()
  const meets=(direction,far)=>restCloth.raycast(cast(p,direction,0),DoubleSide,0,far)
    .some(hit=>restNormal(hit.faceIndex,n).dot(up)*sign>facing)
  for(let v=0;v<count;v++){
    if(!used[v])continue
    p.fromArray(rest,3*v)
    up.fromArray(skinNormals,3*v)
    // Cloth beyond the other side of a hand or an arm is not sunk into it.
    down.copy(up).negate()
    const exit=restBody.raycastFirst(cast(p,down,1e-4),DoubleSide,0,depth)
    under[v]=meets(up,cover)||meets(down,exit?exit.distance+1e-4:depth)
  }
  const free=[]
  for(let v=0;v<count;v++)if(used[v]&&!under[v])free.push(v)
  const nearFree=within(rest,free,margin)
  const hidden=new Uint8Array(count)
  let first=0
  for(let v=headVertices;v<count;v++){
    hidden[v]=under[v]&&!nearFree([rest[3*v],rest[3*v+1],rest[3*v+2]])
    first+=hidden[v]
  }

  const covered=f=>hidden[triangles[3*f]]&&hidden[triangles[3*f+1]]&&hidden[triangles[3*f+2]]

  // Hidden points which can be seen, weighed by the area which a view has of
  // them: plus where hiding leaves a hole, minus where showing the skin would put
  // a patch over the cloth. backed: a hole only while the skin behind does not fill it.
  const net=new Float64Array(triangles.length/3),backed=new Map()
  const border=openEdges(cloth,garment.meshVertex)
  const move=ownSkin(model,record(fitted.skin),clothPoints.length/3)
  const corners=[new Vector3(),new Vector3(),new Vector3()]
  const side=new Vector3(),back=new Vector3(),normal=new Vector3()
  for(const pose of poses){
    const body=pose.positions
    const shirt=move({...pose,restRotations:model.restRotations},clothPoints,new Float32Array(clothPoints.length))
    const bodyTree=tree(body,triangles),clothTree=tree(shirt,cloth)
    const skinNormal=faceNormals(body,triangles,1),clothNormal=faceNormals(shirt,cloth,sign)
    const onEdge=within(shirt,border,edge)
    const pokes=()=>{
      // The limit only prunes the tree: the answer may lie beyond it.
      const near=clothTree.closestPointToPoint(p,{},0,through)
      return near?.distance<=through&&m.copy(p).sub(near.point).dot(clothNormal(near.faceIndex,n))>0&&!onEdge(near.point.toArray())
    }
    for(let f=0;f<triangles.length/3;f++){
      if(!covered(f))continue
      corners.forEach((c,k)=>c.fromArray(body,3*triangles[3*f+k]))
      normal.subVectors(corners[1],corners[0]).cross(side.subVectors(corners[2],corners[0]))
      const part=normal.length()/2/samples.length
      normal.normalize()
      for(const weights of samples){
        p.set(0,0,0)
        weights.forEach((w,k)=>p.addScaledVector(corners[k],w))
        let poke
        for(const view of views){
          const seen=part*normal.dot(view)
          if(!(seen>0))continue
          // Cloth cannot be hit by its own ray, so it covers from the skin on.
          if(clothTree.raycastFirst(cast(p,view,0),DoubleSide)||bodyTree.raycastFirst(cast(p,view,1e-4),DoubleSide))continue
          if(poke??=pokes()){net[f]-=seen;continue}
          back.copy(view).negate()
          const lining=clothTree.raycastFirst(cast(p,back,1e-5),DoubleSide,0,depth)
          if(lining&&clothNormal(lining.faceIndex,n).dot(view)>0){net[f]-=seen;continue}
          const behind=bodyTree.raycast(ray,DoubleSide,0,backing).filter(hit=>hit.faceIndex!==f)
            .sort((a,b)=>a.distance-b.distance).map(hit=>2*hit.faceIndex+(skinNormal(hit.faceIndex,n).dot(view)>0))
          // Skin which is shown already stays shown, so this answer is final.
          if(behind.length&&!covered(behind[0]>>1)){
            if(!(behind[0]&1))net[f]+=seen
          }else if(behind.length){
            const key=f+':'+behind
            if(!backed.has(key))backed.set(key,[f,behind,0])
            backed.get(key)[2]+=seen
          }else net[f]+=seen
        }
      }
    }
  }
  // Show the corner which takes away the most hole less patch, while one takes
  // away more than it adds. Skin is only ever shown, so this ends.
  const weighed=[]
  for(let f=0;f<net.length;f++)if(net[f])weighed.push(f)
  const gain=new Float64Array(count)
  const add=(f,x)=>{for(let k=0;k<3;k++)gain[triangles[3*f+k]]+=x}
  for(;;){
    gain.fill(0)
    for(const f of weighed)if(covered(f))add(f,net[f])
    for(const [f,behind,seen] of backed.values())
      if(covered(f)&&!(behind.find(x=>!covered(x>>1))&1))add(f,seen)
    let best=-1,most=0
    for(let v=0;v<count;v++)if(gain[v]>most){most=gain[v];best=v}
    if(best<0)break
    hidden[best]=0
  }

  const bits=new Uint8Array(Math.ceil(count/8))
  let left=0
  for(let v=0;v<count;v++)if(hidden[v]){bits[v>>3]|=1<<(v&7);left++}
  return left?{hidden:{count,bits:base64(bits)},restored:first-left}:{restored:first,empty:true}
}

// The skin of a fitted garment as a saved record.
function record({joints,bindJoints,influences,indices,weights}){
  return {version:1,joints,bindJoints,influences,indices:base64(indices),
    weights:base64(Uint16Array.from(weights,w=>Math.round(65535*w)))}
}
