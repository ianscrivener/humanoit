import * as three from 'three'
import {MeshBVH,ExtendedTriangle} from 'three-mesh-bvh'
import {inspectContact} from '../../src/accessories/contact.mjs'
import {bodyColliders} from '../../src/clothing/cloth-contact.js'
import {preservesProjectShape} from '../../src/clothing/project-geometry.js'
import {project} from '../../src/clothing/stretch-fit.js'

const T={...three,MeshBVH,ExtendedTriangle}
const mm=m=>m==null?null:Number((1000*m).toFixed(4))

function geometry(positions,indices){
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(positions,3))
  g.setIndex(new T.BufferAttribute(Uint32Array.from(indices),1))
  return g
}

// Sign comes from the nearest skin normal, with a second inside check.
// Disagreement (including back-facing open surfaces) needs visual review.
function measure(tree,positions,regions){
  const groups=new Map()
  for(let i=0;i<positions.length;i+=3){
    const region=regions[i/3]
    if(!groups.has(region))groups.set(region,{region,vertices:0,inside:0,unknown:0,minGapMm:null,worstVertex:null})
    const row=groups.get(region)
    row.vertices++
    const x=positions[i],y=positions[i+1],z=positions[i+2]
    if(!tree.closest(x,y,z,Infinity,null)){row.unknown++;continue}
    const d=Math.hypot(tree.dx,tree.dy,tree.dz)
    const dot=tree.dx*tree.nx+tree.dy*tree.ny+tree.dz*tree.nz
    const inside=d>1e-7&&tree.encloses(x,y,z)
    if(d>1e-7&&(Math.abs(dot)<1e-7||inside!==(dot<0))){row.unknown++;continue}
    if(inside)row.inside++
    const gap=mm(inside?-d:d)
    if(row.minGapMm===null||gap<row.minGapMm){
      row.minGapMm=gap
      row.worstVertex=i/3
      row.xyzMm=[mm(x),mm(y),mm(z)]
    }
  }
  return [...groups.values()]
}

// Keep all triangles in metres for both editor queries. Compare each pair
// of garments once, in the maker's supplied order, including triangle interiors.
function contacts(skin,tree,previous,id,cut,positions){
  const mesh=new T.Mesh(geometry(positions,cut.indices))
  mesh.name=id
  const report=inspectContact(T,[mesh],skin,{garments:previous})
  previous.push(mesh)
  return {
    regions:measure(tree,positions,cut.regions),
    complete:report.complete,reason:report.reason,collapsed:report.collapsed,
    surfaces:report.surfaces.map(({name,crossings,touches,near,minDistance})=>
      ({name,crossings,touches,near,minDistanceMm:mm(minDistance)})),
    samples:report.samples.map(({triangle,kind,surface,face,distance})=>({
      region:cut.regions[cut.indices[3*triangle]],triangle,kind,surface,face,distanceMm:mm(distance)
    }))
  }
}

export function compareFits(body,ref){
  const skin=geometry(ref.positions,body.triangles)
  const tree=bodyColliders(body,ref)[0].tree
  const before=[],after=[]
  return (item,cut)=>{
    const raw=cut.positions,base=raw.slice()
    const rigid=preservesProjectShape(item)
    // Same initial projection as refitStretch, before drape, layers and pose.
    if(!rigid)project(tree,base,new Float32Array(base.length))
    let moved=0,maxMoveMm=0,vertex=null
    for(let i=0;i<base.length;i+=3){
      const move=mm(Math.hypot(base[i]-raw[i],base[i+1]-raw[i+1],base[i+2]-raw[i+2]))
      if(move>0)moved++
      if(move>maxMoveMm){maxMoveMm=move;vertex=i/3}
    }
    const comparison={rigid,moved,maxMoveMm,vertex,region:vertex===null?null:cut.regions[vertex],
      raw:contacts(skin,tree,before,item.id,cut,raw),
      fitted:contacts(skin,tree,after,item.id,cut,base)}
    return {base,comparison}
  }
}
