import {seededLashRows} from '../character/lash-layout.js'
import {Matrix4,Vector3} from 'three'
import {lids,lidRims} from './cornea.js'
import {lerp,sat} from './surface.js'

// Eye shading samples the lid sparsely at the nasal corner. Interpolating
// over that entire gap cuts across moving tissue. Fill missing edges with
// the shortest local path on the neutral skin before placing any roots.
const cache=new WeakMap()
function lidEdges(data){
  if(!data?.topology)return lids
  if(cache.has(data))return cache.get(data)
  const {anchor:a,topology:{neighbors,offsets}}=data
  const distance=(i,j)=>Math.hypot(a[i*3]-a[j*3],a[i*3+1]-a[j*3+1],a[i*3+2]-a[j*3+2])
  function connect(start,end){
    for(let i=offsets[start];i<offsets[start+1];i++)if(neighbors[i]===end)return [end]
    const limit=2*distance(start,end),open=new Map([[start,0]]),closed=new Set(),prev=new Map()
    while(open.size){
      let id,best=Infinity
      for(const [i,cost] of open)if(cost<best){id=i;best=cost}
      if(id===end){
        const path=[]
        for(let i=end;i!==start;i=prev.get(i))path.push(i)
        return path.reverse()
      }
      open.delete(id);closed.add(id)
      for(let i=offsets[id];i<offsets[id+1];i++){
        const next=neighbors[i]
        if(closed.has(next))continue
        const cost=best+distance(id,next)
        if(cost<(open.get(next)??limit)){open.set(next,cost);prev.set(next,id)}
      }
    }
    return [end]
  }
  const rows=lids.map(pair=>pair.map(row=>row.flatMap((id,i)=>i?connect(row[i-1],id):[id])))
  cache.set(data,rows)
  return rows
}

// A coupled body can reposition local facial landmarks after the head
// solve. Read just the rendered margins back into portrait space so that
// roots and exported skin bindings coincide at every head scale.
export function movingLids(data){
  const inverse=new Matrix4(),v=new Vector3()
  const ids=[...new Set([...lidEdges(data).flat(2),...lidRims.flat()])]
  const rim=new Float32Array(3*(Math.max(...ids)+1))
  return (positions,matrix)=>{
    inverse.copy(matrix).invert()
    for(const id of ids)v.fromArray(positions,id*3).applyMatrix4(inverse).toArray(rim,id*3)
    return rim
  }
}

// Bind in the neutral frame. Looking up the nearest eyelid by animated X
// makes follicles slide sideways and can switch rows near a closed eye.
export function lashBinding(data,{strips,lashBase}){
  const {anchor,triangles}=data,rows=lidEdges(data),edges=new Map()
  for(const row of rows.flat())for(let i=1;i<row.length;i++){
    const a=row[i-1],b=row[i]
    edges.set(Math.min(a,b)*anchor.length+Math.max(a,b),-1)
  }
  // The third vertex has zero weight but supplies a local frame for rig
  // export. Prefer the outer face of the lid to the inner wet margin.
  for(let i=0;i<triangles.length;i+=3)for(let k=0;k<3;k++){
    const a=triangles[i+k],b=triangles[i+(k+1)%3],c=triangles[i+(k+2)%3]
    const key=Math.min(a,b)*anchor.length+Math.max(a,b),prev=edges.get(key)
    if(prev!==undefined&&(prev===-1||anchor[c*3+2]>anchor[prev*3+2]))edges.set(key,c)
  }
  return ({cursor,across,top},id)=>{
    const x=lerp(lashBase[3*strips[cursor]],lashBase[3*strips[cursor+1]],across)
    const row=rows[x<0?0:1][top?0:1],side=x<0?-1:1
    let i=1
    while(i<row.length-1&&side*(x-anchor[3*row[i]])>0)i++
    const a=row[i-1],b=row[i],j=3*a,k=3*b
    const c=edges.get(Math.min(a,b)*anchor.length+Math.max(a,b))
    const u=sat((x-anchor[j])*side/Math.max(.00001,side*(anchor[k]-anchor[j])))
    const distance=side*(x-anchor[3*row[0]])
    const span=side*(anchor[3*row.at(-1)]-anchor[3*row[0]])
    return {j,k,l:c<0?k:3*c,u,v:0,id,side,top:!!top,along:sat(distance/Math.max(.001,span))}
  }
}

// Keep both edges of each card attached independently, retaining the
// authored curl and motion relative to its root. Never modify rig buffers.
export function fitLashCards(layout,data){
  const {strips,lashBase}=layout
  const bind=lashBinding(data,layout),columns=[],byVertex=[],out=new Float32Array(lashBase.length)
  // Column IDs also identify the exported root palette. Keep the same
  // labels when an eye's attachment and atlas traversal changes.
  for(const {cursor:offset,steps:count,top} of seededLashRows(layout)){
    for(let across=0;across<2;across++){
      const root=bind({cursor:offset,across,top},columns.length)
      const col={...root,guide:strips[offset+across],offset:offset+across,count}
      columns.push(col)
      for(let k=0;k<count;k++)byVertex[strips[col.offset+k*2]]=col
    }
  }
  const fit=({lashes,anchor:local},anchor=local)=>{
    for(const {offset,count,j,k,u} of columns){
      for(let axis=0;axis<3;axis++){
        const root=lerp(anchor[j+axis],anchor[k+axis],u)
        const displacement=root-lashes[3*strips[offset]+axis]
        for(let i=0;i<count;i++){
          const p=3*strips[offset+i*2]+axis
          out[p]=lashes[p]+displacement
        }
      }
    }
    return out
  }
  // A UV seam can duplicate a source vertex. Carry each copy's column
  // through geometry.clone() for the portable rig and expression targets.
  fit.bindings=Array.from(layout.lashAtlas.vertex,id=>byVertex[id])
  return fit
}
