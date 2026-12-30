// Offline only. Refine the private fitted ribbons, keeping the guide IDs
// used by imported corrections, eyelid pinning and learned style offsets.
import {readArray} from '../../src/character/arrays.js'

// Tiny diffusion of the dominant pair towards the local ribbon average.
// Equal and opposite Float32 steps keep each row sum exact and the order
// of the four most influential joints stable for exports.
function refineSkin(head,out,id,neighbors){
  const {skinOffsets:o,skinIds:ids,skinWeights:w}=head
  const row=Array.from({length:o[id+1]-o[id]},(_,i)=>o[id]+i).sort((i,j)=>w[j]-w[i])
  const [a,b,c]=row
  if(b===undefined||w[a]===w[b])return 0
  let left=0,right=0
  for(const v of neighbors)for(let k=o[v];k<o[v+1];k++){
    if(ids[k]===ids[a])left+=w[k]
    if(ids[k]===ids[b])right+=w[k]
  }
  const step=2**-24,diff=left*w[b]-right*w[a]
  let delta=Math.sign(diff)*Math.min(.00001,Math.max(step,Math.abs(diff)*.001))
  delta=Math.trunc(Math.max((w[b]-w[a])/3,Math.min(delta,(w[b]-(w[c]??0))/2))/step)*step
  if(!delta||Math.fround(w[a]+delta)!==w[a]+delta||Math.fround(w[b]-delta)!==w[b]-delta)return 0
  out[a]+=delta
  out[b]-=delta
  return Math.abs(delta)
}

export function installLashCompletion({head,assets}){
  const spec=JSON.parse(assets.get('model.json'))
  const {face,portrait}=spec,{layout,roots,rootOffsets}=portrait
  const {strips,stripCounts,stripTop,cardvertex,cardfaces}=layout
  const {assetLashes:p,skinOffsets}=head
  const n=strips.length,first=skinOffsets.length-1-n
  if(portrait.rootWeights!==undefined)throw Error('Lash bindings already installed')
  if(!face.petiteFrame||layout.lashVariation!==1||!n||p.length!==3*n||!p.every(Number.isFinite)||
    n!==cardvertex.length||!cardvertex.every((x,i)=>x===i)||new Set(strips).size!==n||
    !strips.every(i=>Number.isInteger(i)&&i>=0&&i<n)||layout.carduv.length!==n*2||
    !layout.carduv.every(x=>Number.isFinite(x)&&x>=0&&x<=1)||
    stripTop.length!==stripCounts.length||!stripCounts.every(x=>Number.isInteger(x)&&x>=2)||
    stripCounts.reduce((x,y)=>x+2*y,0)!==n||rootOffsets.length!==stripCounts.length+1||
    rootOffsets[0]!==0||rootOffsets.at(-1)!==roots.length||!roots.every(i=>Number.isInteger(i)&&i>=0&&i<head.mask.length)||
    !cardfaces.every(x=>Number.isInteger(x)&&x>=0&&x<n)||cardfaces.length!==6*(n/2-stripCounts.length))throw Error('Invalid lash ribbon layout')
  const bytes=Buffer.from(assets.get('face.student'))
  const weights=readArray(bytes,face.parameters.skinWeights)
  if(!(weights instanceof Float32Array)||weights.buffer!==bytes.buffer||
     !weights.every((x,i)=>x===head.skinWeights[i])||first<head.mask.length||
     weights.length!==skinOffsets.at(-1)||weights.length!==head.skinIds.length)throw Error('Stale lash skin')
  const edge=(a,b)=>Math.min(a,b)*n+Math.max(a,b)
  const oldEdges=new Set()
  for(let i=0;i<cardfaces.length;i+=3)for(let k=0;k<3;k++)
    oldEdges.add(edge(cardfaces[i+k],cardfaces[i+(k+1)%3]))
  const faces=[],uv=Float32Array.from(layout.carduv),rootWeights=[]
  let cursor=0,changed=0,peak=0,peakUV=0
  for(const [i,count] of stripCounts.entries()){
    const rows=Array.from({length:count},(_,k)=>strips.slice(cursor+k*2,cursor+k*2+2))
    cursor+=2*count
    const [l,r]=rows[0],v0=uv[l*2+1],v1=uv[rows.at(-1)[0]*2+1]
    if(!(v0>v1&&uv[2*l]<uv[2*r]))throw Error('Invalid lash chart')
    // Keep the driver neighborhood as a prior. Give vertices close to the
    // follicle slightly more influence than the far side of the eyelid.
    const drivers=roots.slice(rootOffsets[i],rootOffsets[i+1])
    if(!Number.isInteger(rootOffsets[i+1])||rootOffsets[i+1]>roots.length||!drivers.length)throw Error('Missing lash root')
    const proximity=drivers.map(v=>1/(.01+[0,1,2].reduce((s,k)=>
      s+(head.native[3*v+k]-(p[l*3+k]+p[r*3+k])/2)**2,0)))
    const sum=proximity.reduce((a,b)=>a+b,0)
    for(const x of proximity)rootWeights.push(.99996/drivers.length+.00004*x/sum)
    // A folded root can have two rows sharing a V value. Start with the
    // tucked row, keeping both IDs and their coincident UV seam intact.
    const fold=uv[rows[1][0]*2+1]===v0?1:0
    if(fold)[rows[0],rows[1]]=[rows[1],rows[0]]
    for(const [j,row] of rows.entries()){
      for(const [side,id] of row.entries()){
        const neighbors=[row[1-side],rows[j-1]?.[side],rows[j+1]?.[side]].filter(x=>x!==undefined)
        const move=refineSkin(head,weights,id+first,neighbors.map(x=>x+first))
        if(move)changed++
        peak=Math.max(peak,move)
        // Keep the exact painting rectangle and lightly straighten the
        // interior stations. The generated coverage texture stays identical.
        if(j>fold&&j<count-1){
          const k=2*id,v=uv[k+1],t=(j-fold)/(count-1-fold)
          uv[k]=uv[2*(side?r:l)]
          uv[k+1]+=Math.max(-1e-6,Math.min(1e-6,(v0+(v1-v0)*t-v)*.001))
          peakUV=Math.max(peakUV,Math.hypot(uv[k]-layout.carduv[k],uv[k+1]-v))
        }
      }
      if(!j)continue
      const [a,b]=rows[j-1],[c,d]=row
      // A new diagonal changes UV interpolation and normals on curved
      // cards, especially during a blink. Keep the previous split while
      // rebuilding each pair of triangles in root-to-tip order.
      const diagonal=oldEdges.has(edge(a,d))
      if(diagonal===oldEdges.has(edge(b,c)))throw Error('Ambiguous lash seam')
      if(diagonal)faces.push(a,c,d,a,d,b)
      else faces.push(a,c,b,b,c,d)
    }
  }
  if(peakUV>2e-6||!rootWeights.every(x=>x>0&&Number.isFinite(x)))throw Error('Invalid lash refinement')
  layout.carduv=Array.from(uv)
  layout.cardfaces=faces
  portrait.rootWeights=rootWeights
  assets.set('face.student',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {points:n,cards:stripCounts.length,triangles:faces.length/3,changed,peak,peakUV,drivers:roots.length}
}
