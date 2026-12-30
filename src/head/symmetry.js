import {lipSeam} from '../lips/seam.js'

// Legacy archives carry vertex pairs. New profiles query the reflected
// bind for each discrete landmark or precision point.
export function mirrorVertex(db,id){
  // JSON object keys can be canonical vertex numbers stored as strings.
  if(typeof id==='string'&&String(+id)===id)id=+id
  return db.symmetry?db.symmetry.vertex(id):db.mirror[id]
}

// New dabs follow the projected point on the working surface. The snapped
// vertex remains the seed for connected traversal and pin protection.
export function mirroredDab(head,id,positions,dab){
  const mate=head.mirrorVertex(id)
  if(mate===id)return false
  return dab(mate,head.mirrorPoint?.(id,positions))
}

// Contact and cheek correctives only use these fixed landmarks. Transfer
// their addresses to workers without cloning the surface search index.
export const cheekSites=[11424,6135,5111]
const sites=[...new Set([...cheekSites,...lipSeam.flatMap(path=>path.slice(1))])]
export function motionMirror(db){
  if(!db.symmetry)return db.mirror
  return Object.fromEntries(sites.map(i=>[i,db.symmetry.vertex(i)]))
}
