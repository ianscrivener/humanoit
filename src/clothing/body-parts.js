import {layerTree} from './cloth-contact.js'

// Skin split into the trunk and the arms. A hand at the hip is often nearer to
// a shirt than the hip itself, and a lowered arm can overlap the ribs. Neither
// should decide where the cloth of the other part belongs.
const bodies=new WeakMap()
export function bodyParts(body,{positions,triangles}){
  let parts=bodies.get(body)
  if(parts?.source!==triangles||parts.positions!==positions){
    const rest=body.anchor,r=body.regions,trunk=[],arms=[]
    // The authored template keeps its arms away from the hips.
    const arm=i=>i<rest?.length/3&&(Math.abs(rest[3*i])>.225||
      (r?.bicep?.[i]||0)+(r?.forearm?.[i]||0)+(r?.hand?.[i]||0)+(r?.arms?.[i]||0)>.35)
    for(let k=0;k<triangles.length;k+=3){
      const [a,b,c]=triangles.subarray(k,k+3)
      ;(arm(a)||arm(b)||arm(c)?arms:trunk).push(a,b,c)
    }
    const part=list=>({positions,indices:Uint32Array.from(list)})
    parts={source:triangles,positions,trunk:part(trunk),arms:part(arms)}
    bodies.set(body,parts)
  }
  const tree=part=>{
    if(!part.indices.length)return null
    const tree=layerTree(part)
    tree.refit()
    return tree
  }
  return {trunk:tree(parts.trunk),arms:tree(parts.arms)}
}
