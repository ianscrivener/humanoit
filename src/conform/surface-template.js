import {surfaceFlow} from '../character/surface-flow.js'
import {applyLayout} from '../character/surface.js'

// Read the live material chart into a separate view. The renderer may also
// duplicate a row at the lip to change its shading with identical UVs.
export function nativeChart(body,version=body.surfaceFlow){
  const {triangles,quads,diagonal,baseIndex,layoutBytes,headEnd,vertexCount}=body
  const chart={indices:triangles,triangles,quads,diagonal,baseIndex,nativeOnly:true,headEnd,vertexCount,surfaceFlow:version}
  applyLayout(chart,layoutBytes)
  if(version!==undefined){
    // Use the same protected measurement and scan edges as the fitted body.
    // Rebuild earlier revisions from the subdivision, never the current quads.
    const {surfaceFit,originMesh,base,liningFaces,contours,keypoints,surface,scanSupports}=body
    Object.assign(chart,surfaceFlow({...chart,surfaceFit,originMesh,base,liningFaces,contours,keypoints,surface,scanSupports}))
  }
  return chart
}

// Keep the welded positions addressable in the editor. Only the body needs
// a local index because some of its neck vertices belong to the head range.
export function surfaceTemplate({indices,baseIndex,uv,vertexCount,headEnd},slot){
  if(!['combined','head','body'].includes(slot)||headEnd%6||indices.length%6||
    !(headEnd>0&&headEnd<indices.length)||uv.length!==2*baseIndex.length)
    throw Error('Invalid template surface')
  const start=slot==='body'?headEnd:0,end=slot==='head'?headEnd:indices.length
  const local=new Int32Array(vertexCount).fill(-1),rows=new Int32Array(baseIndex.length).fill(-1)
  const vertex=[],coords=[],faces=[]
  function corner(row){
    if(row>=baseIndex.length)throw Error('Invalid template corner')
    if(rows[row]>=0)return rows[row]
    const id=baseIndex[row],u=uv[2*row],v=uv[2*row+1]
    if(id>=vertexCount||!Number.isFinite(u+v))throw Error('Invalid template point')
    local[id]=0
    // Convert the editor's side-by-side atlas to tiles 1001 and 1002.
    coords.push(2*u,v)
    rows[row]=vertex.length
    vertex.push(id)
    return rows[row]
  }
  for(let i=start;i<end;i+=6){
    const a=corner(indices[i]),b=corner(indices[i+1]),c=corner(indices[i+2])
    const d=corner(indices[i+3]),e=corner(indices[i+4]),f=corner(indices[i+5])
    // Preserve the chosen diagonal with a quad where the chart is continuous.
    // Across a UV seam the same welded corner needs both texture coordinates.
    if(a===d&&c===e)faces.push(a,b,c,f)
    else if(b===d&&c===f)faces.push(d,e,f,a)
    else faces.push(a,b,c,-1,d,e,f,-1)
  }
  const ids=[]
  for(let i=0;i<local.length;i++)if(local[i]===0){
    local[i]=ids.length
    ids.push(i)
  }
  if(slot!=='body'&&ids.some((id,i)=>id!==i)||slot==='combined'&&ids.length!==vertexCount)
    throw Error('Incomplete template surface')
  return {slot,name:slot+'_lod0_mesh',count:ids.length,ids:slot==='body'?Uint32Array.from(ids):undefined,
    vertex:Uint32Array.from(vertex,id=>local[id]),uv:Float32Array.from(coords),tex:Uint32Array.from(vertex.keys()),
    faces:Int32Array.from(faces),triangleCount:(end-start)/3,nativeSurface:true}
}
