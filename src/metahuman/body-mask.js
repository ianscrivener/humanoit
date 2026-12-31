// Which body skin to hide under a garment: what its author painted, or else what
// clothing-mask.js finds. Metres, triangles wound outward on the body. Also which
// halves of the built-in garment it replaces.
import {DoubleSide,Ray,Vector3} from 'three'
import {normals} from '../math/mesh.js'
import {base64,clothingMask,cover,depth,faceNormals,facing,tree} from './clothing-mask.js'

// The share of the skin of the chest or the hips which a garment has to cover to
// take the place of that half of the built-in one.
const halves={top:[/^(spine_0[345]|breast|clavicle_pec)/,.25],bottom:[/^pelvis/,.4]}

// The map of the author, one channel: 0 hides, 255 shows. It is drawn in the
// body tile of the layout template, whose origin is at the bottom left. A vertex
// on a seam of the layout is hidden only when all its copies are. Returns nothing
// when the map cannot be carried to a body of so many vertices.
export function authorHidden(map,template,count,headVertices){
  if(!map||template?.count!==count)return
  const {width,height,data}=map,{uv,vertex,tex,faces}=template
  // A map which hides everything tells nothing about this garment.
  if(data.every(x=>x<128))return
  const hide=new Uint8Array(count),show=new Uint8Array(count)
  const inside=(x,side)=>Math.min(side-1,Math.max(0,Math.floor(x*side)))
  for(const corner of faces){
    if(corner<0)continue
    const v=vertex[corner],u=uv[2*tex[corner]]-1,y=1-uv[2*tex[corner]+1]
    if(v<headVertices)continue
    if(u>=0&&data[inside(y,height)*width+inside(u,width)]<128)hide[v]=1
    else show[v]=1
  }
  const bits=new Uint8Array(Math.ceil(count/8))
  let found=0
  for(let v=0;v<count;v++)if(hide[v]&&!show[v]){bits[v>>3]|=1<<(v&7);found++}
  if(found)return {count,bits:base64(bits)}
}

// The skin vertices which the cloth covers in the rest pose, whichever side it
// turns to them.
function coverage({garment,fitted,model}){
  const {triangles,restPositions}=model,count=restPositions.length/3
  const rest=Float32Array.from(restPositions),skinNormals=normals(rest,triangles)
  const restCloth=tree(fitted.positions,garment.triangles)
  const clothNormal=faceNormals(fitted.positions,garment.triangles,1)
  const n=new Vector3(),p=new Vector3(),up=new Vector3(),ray=new Ray()
  const covers=hit=>Math.abs(clothNormal(hit.faceIndex,n).dot(up))>facing
  const hits=(way,far)=>{
    ray.origin.copy(p)
    ray.direction.copy(up).multiplyScalar(way)
    return restCloth.raycast(ray,DoubleSide,0,far)
  }
  const under=new Uint8Array(count)
  for(const v of new Set(triangles)){
    p.fromArray(rest,3*v)
    up.fromArray(skinNormals,3*v)
    under[v]=hits(1,cover).some(covers)||hits(-1,depth).some(covers)
  }
  return under
}

// top, bottom, both or none, by the area of the covered skin.
function category({model:{jointNames,triangles,restPositions,skin:{offsets,jointIds,weights}}},under){
  const joint=v=>{
    let most=offsets[v]
    for(let h=most+1;h<offsets[v+1];h++)if(weights[h]>weights[most])most=h
    return jointNames[jointIds[most]]
  }
  const corners=[new Vector3(),new Vector3(),new Vector3()]
  const [top,bottom]=Object.values(halves).map(([name,least])=>{
    let all=0,covered=0
    for(let f=0;f<triangles.length;f+=3){
      const three=[triangles[f],triangles[f+1],triangles[f+2]]
      if(!three.every(v=>name.test(joint(v))))continue
      corners.forEach((c,k)=>c.fromArray(restPositions,3*three[k]))
      const [a,b,c]=corners
      const area=b.sub(a).cross(c.sub(a)).length()/2
      all+=area
      if(three.every(v=>under[v]))covered+=area
    }
    return all>0&&covered>=least*all
  })
  return top?bottom?'both':'top':bottom?'bottom':'none'
}

// input: what clothingMask takes, the map of the author or null and the layout
// template of the body. Returns {mask,category}: mask as clothingMask gives it,
// or only hidden when it comes from the map of the author.
export function outfitSkin({authorMask,template,...input},compute=clothingMask){
  const hidden=authorHidden(authorMask,template,input.model.restPositions.length/3,input.headVertices)
  return {category:category(input,coverage(input)),mask:hidden?{hidden}:compute(input)}
}
