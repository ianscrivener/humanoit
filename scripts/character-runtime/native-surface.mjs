import {spatialParents} from '../../src/character/spatial.js'
import {decodeOrder} from './order.mjs'
import {assemble,subdivide} from './topology.mjs'
import {unwrap} from './layout/unwrap.mjs'
import {combine} from './layout/combine.mjs'
import {triangulate} from '../../src/character/surface.js'

// No material or texture data enters surface reconstruction.
export function nativeSurface({base,blocks,traversal}){
  const head=blocks[0]+blocks[1]+blocks[2]
  const parents=spatialParents(base,blocks)
  const baseIndex=Uint32Array.from({length:base.length/3},(_,i)=>i)
  const starts=decodeOrder(parents,baseIndex,head,traversal)
  const {quads,diagonal}=assemble({base,baseIndex},parents,starts)
  const triangles=triangulate(quads,diagonal)
  const layout=unwrap(base,triangles)
  const headEnd=parents.slice(0,blocks[2]).reduce((n,p)=>n+6*p.corners.length,0)
  return {base,quads,diagonal,triangles,baseIndex,starts,layout,headEnd}
}

// Give the face its own full-resolution tile for makeup. UVs on
// each half are computed from the neutral mesh independently.
export function nativeTiles({base,triangles,headEnd}){
  const face=unwrap(base,triangles.subarray(0,headEnd))
  const body=unwrap(base,triangles.subarray(headEnd))
  return joinTiles(face,body)
}

export function joinTiles(face,body){
  const indices=new Uint32Array(face.indices.length+body.indices.length)
  indices.set(face.indices)
  indices.set(body.indices.map(i=>i+face.uv.length/2),face.indices.length)
  const uv=new Float32Array(face.uv.length+body.uv.length)
  uv.set(face.uv)
  uv.set(body.uv,face.uv.length)
  for(let i=0;i<uv.length;i+=2)uv[i]=(uv[i]+Number(i>=face.uv.length))*.5
  return {indices,uv,face,body}
}

// Attach existing painted maps by triangle corner without resampling them.
// Reconstructing the geometry is already complete before this step.
export function materialSurface(surface,legacy,tiles){
  const {layout,starts,diagonal,triangles}=surface
  let {baseIndex,quads}=surface
  if(legacy){
    baseIndex=legacy.baseIndex
    quads=subdivide(legacy.parents,starts)
    if(quads.length!==surface.quads.length||quads.some((id,i)=>baseIndex[id]!==surface.quads[i]))
      throw Error('Material mapping does not fit this surface')
  }
  const indices=legacy?triangulate(quads,diagonal):triangles
  const chart=legacy?layout:tiles??nativeTiles(surface)
  const merged=combine(baseIndex.length,indices,chart)
  const buffers=arrays=>Buffer.concat(arrays.map(a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength)))
  return new Map([
    ['layout.bin',buffers([merged.indices,merged.source,merged.uv])],
    ['surface.bin',buffers(legacy?[quads,baseIndex,legacy.uv,diagonal]:[quads,diagonal])]
  ])
}
