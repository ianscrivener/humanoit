import {expand,normals} from '../math/mesh.js'

// A lifted point changes every corner of every incident triangle. For an
// exact normal at those corners, sum *all* their faces in the original order.
// Keep the second ring in the compact working mesh only. Its normals and
// those of the rest of the body stay under the caller's control.
export function localNormals(count,indices,charts,includeNeighbors=true){
  const active=new Uint8Array(count)
  for(const chart of charts)for(const {i} of chart)active[i]=1
  const ring=active.slice()
  if(includeNeighbors)for(let j=0;j<indices.length;j+=3){
    const a=indices[j],b=indices[j+1],c=indices[j+2]
    if(active[a]||active[b]||active[c])ring[a]=ring[b]=ring[c]=1
  }
  const map=new Int32Array(count).fill(-1),ids=[],faces=[]
  function add(i){
    if(map[i]<0){map[i]=ids.length;ids.push(i)}
    return map[i]
  }
  for(let i=0;i<count;i++)if(ring[i])add(i)
  const affected=ids.length
  for(let j=0;j<indices.length;j+=3){
    const a=indices[j],b=indices[j+1],c=indices[j+2]
    if(ring[a]||ring[b]||ring[c])faces.push(add(a),add(b),add(c))
  }
  const local=Uint32Array.from(ids),triangles=Uint32Array.from(faces)
  const points=new Float32Array(3*local.length),normal=new Float32Array(points.length)
  return function shade(positions,source,out){
    expand(positions,local,points)
    normals(points,triangles,normal)
    if(source!==out)out.set(source)
    for(let i=0,j=0;i<affected;i++,j+=3){
      const k=3*local[i]
      out[k]=normal[j];out[k+1]=normal[j+1];out[k+2]=normal[j+2]
    }
  }
}
