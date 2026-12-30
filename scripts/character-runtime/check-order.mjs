// Private diagnostic. Compare stable material layout with order-sensitive
// editor data without modifying any installed files.
import assert from 'node:assert/strict'
import {readProfileFiles} from './profile.mjs'
import {decodeComponent} from '../../src/character/arrays.js'
import {triangulate} from '../../src/character/surface.js'
import {spatialParents} from '../../src/character/spatial.js'
import {decodeOrder} from './order.mjs'
import {assemble} from './topology.mjs'
import {unwrap} from './layout/unwrap.mjs'
import {HEAD} from '../../src/head/archive.js'
import {footTopology} from '../../src/extremities/foot-residual.js'
import {normals} from '../../src/math/mesh.js'

const files=await readProfileFiles()
const {base,blocks,traversal}=decodeComponent('body',files.get('body.v8'),files.get('body.hcs'))
const parents=spatialParents(base,blocks)
const baseIndex=Uint32Array.from({length:base.length/3},(_,i)=>i)
const anchor=Float32Array.from(base,x=>x*.01)
function evaluate(starts){
  const {quads,diagonal}=assemble({base,baseIndex},parents,starts)
  const triangles=triangulate(quads,diagonal).map(i=>baseIndex[i])
  const signature=footTopology({anchor,triangles})
  const layout=unwrap(base,triangles)
  // Compare seam assignment by welded point, not just the packed UV list.
  const welded=new Uint32Array(layout.uv.length/2)
  for(const [k,id] of layout.indices.entries())welded[id]=triangles[k]
  return {triangles,signature,normal:normals(anchor,triangles),layout,welded}
}
const ref=evaluate(decodeOrder(parents,baseIndex,HEAD,traversal))
console.log({orderBytes:traversal.length,signature:ref.signature,...ref.layout.stats})
const first=decodeOrder(parents,baseIndex,HEAD,new Uint8Array(traversal.length))
for(const [mode,starts] of [['lowest corner',undefined],['first legal rotation',first]]){
  const c=evaluate(starts)
  assert.deepEqual(c.layout.uv,ref.layout.uv)
  assert.deepEqual(c.welded,ref.welded)
  let changedFaces=0,changedNormals=0
  for(let i=0;i<c.triangles.length;i+=3){
    if(c.triangles[i]!==ref.triangles[i]||c.triangles[i+1]!==ref.triangles[i+1]||c.triangles[i+2]!==ref.triangles[i+2])changedFaces++
  }
  for(let i=0;i<c.normal.length;i++)if(c.normal[i]!==ref.normal[i])changedNormals++
  console.log({mode,signature:c.signature,changedFaces,changedNormals,sameNativeUV:true})
}
