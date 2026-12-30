// Version 1 refined just the display and export mesh. Version 2 also
// drives the fitter. Preserve the incoming chart for old project imports
// and calibrated shading in both versions.
import {pairQuads} from './quad-pairing.js'
import {fitEdges} from './fit-edges.js'
import {triangulate} from './surface.js'
import {localNormals} from '../extremities/local-normals.js'
import {normals} from '../math/mesh.js'

const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const sq=a=>dot(a,a)
const point=(p,i)=>[p[3*i],p[3*i+1],p[3*i+2]]
const at=(i,k)=>i-i%4+(i+k)%4

// Squared sine of the smallest interior angle. Unlike an area measure,
// this compares aspect ratio independently of the size of the patch.
function quality(a,b,c){
  const u=sub(b,a),v=sub(c,a)
  const x=sq(u),y=sq(v),z=sq(sub(c,b))
  return sq(cross(u,v))/Math.max(x*y,y*z,z*x)
}
function improves([a,b,c,d],ratio){
  const ac=Math.min(quality(a,b,c),quality(a,c,d))
  const bd=Math.min(quality(a,b,d),quality(b,c,d))
  return bd>ratio*ratio*ac
}

// Measure the gap between the old and new diagonals where they cross
// in the local tangent plane. Both intersections must be strictly inside.
function crossing([a,b,c,d],limit){
  const u=sub(c,a),v=sub(d,b),w=sub(b,a),n=cross(u,v)
  const den=sq(n),s=dot(cross(w,v),n)/den,t=dot(cross(w,u),n)/den
  if(s>0&&s<1&&t>0&&t<1&&dot(w,n)**2<=den*limit*limit)return [s,t]
}

function convex([a,b,c,d],minimum){
  const normal=cross(sub(c,a),sub(d,b))
  const u=sub(b,a),v=sub(c,b),w=sub(d,c),z=sub(a,d)
  const turn=(x,y)=>dot(cross(x,y),normal)>minimum*Math.sqrt(sq(normal)*sq(x)*sq(y))
  return turn(u,v)&&turn(v,w)&&turn(w,z)&&turn(z,u)
}

// The original chart must be continuous across every edge we replace.
// A row cut on the perimeter is fine. Preserve that exact corner row.
function chartRows({indices,diagonal,liningFaces}){
  const rows=new Uint32Array(4*diagonal.length),blocked=new Uint8Array(diagonal.length)
  for(const id of liningFaces??[])blocked[id>>1]=1
  for(let f=0;f<diagonal.length;f++){
    const i=6*f,j=4*f,flip=diagonal[f]
    if(indices[i+flip]!==indices[i+3]||indices[i+2]!==indices[i+4+flip])blocked[f]=1
    rows[j]=indices[i]
    rows[j+1]=indices[i+1]
    rows[j+2]=indices[i+4]
    rows[j+3]=indices[i+5]
  }
  return {rows,blocked}
}

// Reject crossings that displace the bind or solver surface by more than
// 20 micrometres (30 on elements up to 2.5 mm), or the material field
// by more than 0.1 texel on a 2K tile.
function accepts(p,base,uv,balanced=false){
  if(balanced){
    // On small elements, a nearly tied geometric score also allows an
    // improvement in the texture chart. The chart itself never moves.
    if(!improves(base,.95)||!improves(p,.995)||
       !improves(p,1.005)&&!improves(uv,1.015))return false
  }else if(!improves(p,1.02)||!improves(base,.98))return false
  const limit=balanced?.00003:.00002
  if(!crossing(base,100*limit))return false
  const x=crossing(p,limit)
  if(!x||!convex(uv,.05))return false
  const [s,t]=x,[a,b,c,d]=uv
  const delta=k=>a[k]*(1-s)+c[k]*s-b[k]*(1-t)-d[k]*t
  return delta(0)**2+delta(1)**2<=(.1/2048)**2
}

export function surfaceFlow(data){
  if(data.surfaceFlow===undefined)return
  const {originMesh:p,base,quads:q,diagonal,triangles,indices,uv,vertexCount:n,headEnd}=data
  const fit=data.surfaceFlow===2
  if((!fit&&data.surfaceFlow!==1)||!data.surfaceFit||!uv||q.length!==diagonal.length*4||
     triangles.length!==diagonal.length*6||indices.length!==triangles.length||
     p.length!==3*n||base.length!==3*n||headEnd%6||data.chartSource)
    throw Error('Invalid fitted surface flow')
  const {rows,blocked}=chartRows(data)
  const pinned=fit?fitEdges(data):null,rotations=[]
  const fixed=(a,b)=>pinned?.has(Math.min(a,b)*n+Math.max(a,b))
  const tex=i=>[uv[2*i]*2,uv[2*i+1],0]
  const quads=q.slice(),flip=diagonal.slice(),mapped=indices.slice()
  const changed=new Set()
  function cell(f,ids,chart,d){
    quads.set(ids,4*f)
    rows.set(chart,4*f)
    flip[f]=d
    changed.add(f)
    blocked[f]=1
  }
  function small(a,c,limit=.003){
    return sq(sub(point(p,a),point(p,c)))<=limit**2
  }

  // Index outgoing half-edges in compact per-vertex lists.
  const first=new Int32Array(n).fill(-1),next=new Int32Array(q.length)
  const degree=new Uint32Array(n)
  for(let i=0;i<q.length;i++){
    const v=q[i]
    next[i]=first[v]
    first[v]=i
    degree[v]++
  }
  function edge(a,b){
    for(let k=first[a];k>=0;k=next[k])if(q[at(k,1)]===b)return k
    return -1
  }
  // Version 1 rotated an edge shared by two quads when it was the
  // diagonal of the middle two triangles. Keep its exact import layout.
  // Version 2 only regroups across quads on an unchanged surface.
  const used=new Uint8Array(n)
  if(!fit)for(let i=0;i<q.length;i++){
    const f=i>>2,a=q[at(i,1)],c=q[i]
    if(blocked[f]||a>=c||degree[a]<=3||degree[c]<=3||!small(a,c))continue
    const j=edge(a,c),g=j>>2
    if(j<0||blocked[g]||(6*f<headEnd)!==(6*g<headEnd)||
       rows[i]!==rows[at(j,1)]||rows[at(i,1)]!==rows[j])continue
    // Walk the six boundary corners. A compatible pair uses one of the
    // two possible shifts, determined by the existing outer triangles.
    const d=diagonal[f]^(i&1)
    if(d!==(diagonal[g]^(j&1)))continue
    const shift=1+d
    const ring=[at(i,1),at(i,2),at(i,3),at(j,1),at(j,2),at(j,3)]
    const ids=ring.map(k=>q[k]),b=ids[shift],e=ids[shift+3]
    if(degree[b]>=5||degree[e]>=5||edge(b,e)>=0||!small(b,e)||
       ids.some(v=>used[v])||new Set(ids).size!==6)continue
    const inner=[0,shift,3,shift+3]
    if(!accepts(inner.map(k=>point(p,ids[k])),inner.map(k=>point(base,ids[k])),inner.map(k=>tex(rows[ring[k]]))))continue
    const cells=[0,3].map(start=>[0,1,2,3].map(k=>ring[(start+shift+k)%6]))
    if(!cells.every(r=>convex(r.map(k=>point(p,q[k])),.15)&&convex(r.map(k=>point(base,q[k])),.15)&&
       convex(r.map(k=>tex(rows[k])),.05)))continue
    const charts=cells.map(r=>r.map(k=>rows[k]))
    cell(f,cells[0].map(k=>q[k]),charts[0],d)
    cell(g,cells[1].map(k=>q[k]),charts[1],d)
    for(const v of ids)used[v]=1
  }

  // Re-score the remaining diagonals in the fitted frame. The original
  // choice minimized distortion on the solver base, in centimetres.
  for(let f=0;f<diagonal.length;f++){
    if(blocked[f])continue
    const i=4*f+diagonal[f]
    const a=q[i],b=q[at(i,1)],c=q[at(i,2)],d=q[at(i,3)]
    if(!small(a,c)||!small(b,d)||used[a]||used[b]||used[c]||used[d]||edge(b,d)>=0)continue
    if(fixed(a,c))continue
    const ids=[a,b,c,d]
    // Lip contact travels along triangle edges. The separate face-smoothing
    // brush weights samples by incident area, up to 2.9 * 9 mm behind its
    // frontmost eligible skin band (z > 52 mm). Keep those diagonals.
    // Regrouping the same triangles into new quads remains safe here.
    if(fit&&6*f<headEnd&&ids.some(v=>base[3*v+2]>=2.59))continue
    const balanced=fit&&small(a,c,.0025)&&small(b,d,.0025)
    if(!accepts(ids.map(i=>point(p,i)),ids.map(i=>point(base,i)),[0,1,2,3].map(j=>tex(rows[at(i,j)])),balanced))continue
    if(fit)rotations.push(a,c,b,d)
    flip[f]^=1
    changed.add(f)
  }
  const result=triangulate(quads,flip)
  for(const f of changed)for(let j=6*f;j<6*f+6;j++){
    const start=4*f,k=quads.subarray(start,start+4).indexOf(result[j])
    mapped[j]=rows[start+k]
    if(data.baseIndex[mapped[j]]!==result[j])throw Error('Invalid reconnected material corner')
  }
  const out={quads,diagonal:flip,triangles:result,indices:mapped,chartSource:{quads:q,triangles,indices}}
  if(fit){
    out.edgeRotations=Uint32Array.from(rotations)
    pairQuads(data,out,blocked,(ids,chart)=>
      convex(ids.map(i=>point(p,i)),.16)&&convex(ids.map(i=>point(base,i)),.16)&&convex(chart.map(tex),.05))
  }
  return out
}

// An edge rotation changes area-weighted normals even on the vertices
// whose positions are unchanged. Recover just those normals in the fitted
// frame, including when a playback worker supplied the latest positions.
// Never overwrite a worker buffer or nearby custom contact normals.
export function flowShading({vertexCount,triangles,chartSource}){
  if(!chartSource)return
  const old=chartSource.triangles,affected=new Set()
  for(let k=0;k<old.length;k+=3){
    if(old[k]===triangles[k]&&old[k+1]===triangles[k+1]&&old[k+2]===triangles[k+2])continue
    for(let i=k;i<k+3;i++)affected.add(old[i])
  }
  const shade=localNormals(vertexCount,old,[Array.from(affected,i=>({i}))],false)
  const output=new Float32Array(3*vertexCount)
  return (positions,input)=>{
    shade(positions,input,output)
    return output
  }
}

// Match the viewport's local shading corrections when baking morphs or
// previewing an eye pose. Keep the base and each target independently owned.
export function surfaceNormals(body,faces=body.triangles){
  const shade=flowShading(body)
  return (positions,out)=>{
    const field=normals(positions,faces,out)
    if(shade)field.set(shade(positions,field))
    return field
  }
}
