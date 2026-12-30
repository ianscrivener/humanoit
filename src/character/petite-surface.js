import {spatialParents} from './spatial.js'
import {assemble} from './subdivision.js'
import {triangulate} from './surface.js'

// Recover the quads from the fitted bind. Use the lowest corner of each
// polygon as its start. The solver's zero pose only scores the two diagonals
// of each recovered quad, keeping the native material charts stable.
export function petiteSurface({originMesh,base,vertexCount},blocks,headCount){
  if(!Array.isArray(blocks)||blocks.length!==6||blocks[0]+blocks[1]+blocks[2]!==headCount||
     originMesh.length!==vertexCount*3||base.length!==originMesh.length||!base.every(Number.isFinite))
    throw Error('Invalid Petite surface dimensions')
  const parents=spatialParents(originMesh,blocks)
  const baseIndex=Uint32Array.from({length:vertexCount},(_,i)=>i)
  const {quads,diagonal}=assemble({base,baseIndex},parents)
  const triangles=triangulate(quads,diagonal)
  const headEnd=parents.slice(0,blocks[2]).reduce((n,p)=>n+6*p.corners.length,0)
  return {quads,diagonal,triangles,baseIndex,headEnd}
}
