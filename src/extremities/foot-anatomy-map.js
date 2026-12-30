import {matchesFootTopology} from './foot-residual.js'

// Reconstruct the fitted cage's UV split from Humanoit's indexed material
// chart. The study exported a horizontal cut through each shin in triangle
// order. Recover that cut by face count so no private indices live here.
export function footCageMap(body,fit,side){
  const {anchor}=body,{baseIndex,indices}=body.originalLayout??body
  const sign=side==='left'?1:-1,uv=fit[side]?.map
  const count=fit.position?.length/3
  const mismatch=()=>{throw Error('Footsie 2 requires the matching Humanoit body topology.')}
  if(fit.topology!==undefined){
    if(!matchesFootTopology(body,fit.topology)||!uv?.length||uv.some(i=>!Number.isInteger(i)||i<0||i>=anchor.length/3))mismatch()
    return Uint32Array.from(uv)
  }
  if(!anchor||!baseIndex||!indices||!uv||!Number.isInteger(count)||!count||!fit.tri?.length)mismatch()
  const levels=[]
  for(let k=0;k<indices.length;k+=3){
    const a=3*baseIndex[indices[k]],b=3*baseIndex[indices[k+1]],c=3*baseIndex[indices[k+2]]
    if(sign*anchor[a]<=0||sign*anchor[b]<=0||sign*anchor[c]<=0)continue
    levels.push(Math.max(anchor[a+1],anchor[b+1],anchor[c+1]))
  }
  const cut=levels.sort((a,b)=>a-b)[fit.tri.length/3-1]
  if(!Number.isFinite(cut))mismatch()
  const valid=Array.from(baseIndex,id=>sign*anchor[id*3]>0&&anchor[id*3+1]<=cut)
  const split=new Map(),map=new Uint32Array(count).fill(0xffffffff)
  const face=(a,b,c)=>{
    const lo=Math.min(a,b,c),hi=Math.max(a,b,c)
    return (lo*count+a+b+c-lo-hi)*count+hi
  }
  const expected=new Set()
  for(let k=0;k<fit.tri.length;k+=3)expected.add(face(fit.tri[k],fit.tri[k+1],fit.tri[k+2]))
  function bind(i){
    if(split.has(i))return split.get(i)
    const vertex=uv[split.size]
    if(vertex>=count||vertex===undefined||map[vertex]!==0xffffffff&&map[vertex]!==baseIndex[i])mismatch()
    split.set(i,vertex)
    map[vertex]=baseIndex[i]
    return vertex
  }
  for(let k=0;k<indices.length;k+=3){
    const a=indices[k],b=indices[k+1],c=indices[k+2]
    if(!valid[a]||!valid[b]||!valid[c])continue
    if(!expected.delete(face(bind(a),bind(b),bind(c))))mismatch()
  }
  if(split.size!==uv.length||expected.size||map.includes(0xffffffff))mismatch()
  return map
}
