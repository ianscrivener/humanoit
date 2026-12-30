// Reconstruct one level of subdivision from a seam-split UV layout.
// The input contains two ordered regions, each with corners, edge points,
// then face points. No face or triangle indices are inputs to this search.
import {midpointCandidates} from './midpoints.mjs'
export {assemble,subdivide} from '../../src/character/subdivision.js'

const tolerance=1.3e-6
const candidates=(uv,vertices,queries)=>midpointCandidates(uv,vertices,queries,32,tolerance)

// Fit three nonempty runs. A corner usually has no symmetric pair, an
// edge has one, and a face point has two or more. Minimize disagreements
// over the whole region so a chance alignment cannot relabel one point.
function runs(ids,votes){
  let costs=[0,Infinity,Infinity],starts=[[],[],[]]
  for(let i=0;i<ids.length;i++){
    const vote=Math.min(2,votes.get(ids[i]).length)
    for(let s=2;s>=0;s--){
      if(s>0&&i>=s&&costs[s-1]<costs[s]){
        starts[s]=[...starts[s-1],i]
        costs[s]=costs[s-1]
      }
      costs[s]+=Number(s!==vote)
    }
  }
  if(!Number.isFinite(costs[2]))throw Error('Missing subdivision runs')
  const [e,f]=starts[2]
  return [ids.slice(0,e),ids.slice(e,f),ids.slice(f)]
}

export function splitRegions({uv,baseIndex},headCount){
  const split=baseIndex.indexOf(headCount)
  if(split<=0||uv.length!==2*baseIndex.length||!uv.every(Number.isFinite))throw Error('Invalid UV layout')
  const ids=Array.from(baseIndex,(_,i)=>i)
  const votes=candidates(uv,ids,ids)
  return [ids.slice(0,split),ids.slice(split)].map(part=>runs(part,votes))
}

export function recoverParents(input,headCount){
  const {uv}=input,regions=splitRegions(input,headCount)
  const [vertices,edges,centers]=[0,1,2].map(i=>regions.flatMap(r=>r[i]))
  return connect(uv,vertices,edges,centers)
}

export function findLoops(uv,vertices,edges){
  // Each UV island is separate here. Resolve chance midpoint matches by
  // choosing the shortest edge, then reject any inconsistent surface.
  const graph=new Map(vertices.map(i=>[i,new Map()]))
  for(const [mid,pairs] of candidates(uv,vertices,edges)){
    if(!pairs.length)throw Error('Missing midpoint match at '+mid)
    const [a,b]=pairs[0]
    if(graph.get(a).has(b))throw Error('Duplicate edge at '+mid)
    graph.get(a).set(b,mid)
    graph.get(b).set(a,mid)
  }
  const loops=[]
  function visit(loop){
    let x=0,y=0,area=0
    for(const [k,i] of loop.entries()){
      const j=loop[(k+1)%loop.length]
      x+=uv[2*i];y+=uv[2*i+1]
      area+=uv[2*i]*uv[2*j+1]-uv[2*j]*uv[2*i+1]
    }
    x/=loop.length;y/=loop.length
    if(!area)return
    if(area<0)loop=[loop[0],...loop.slice(1).reverse()]
    const mids=loop.map((c,i)=>graph.get(c).get(loop[(i+1)%loop.length]))
    loops.push({corners:loop,mids,x,y})
  }
  // Visit each triangle and quad once, starting at its lowest corner.
  for(const a of vertices)for(const b of graph.get(a).keys())if(b>a){
    for(const c of graph.get(b).keys())if(c>a){
      if(c>b&&graph.get(c).has(a))visit([a,b,c])
      for(const d of graph.get(c).keys())if(d>b&&graph.get(d).has(a))visit([a,b,c,d])
    }
  }
  return loops
}

export function connect(uv,vertices,edges,centers){
  const bins=new Map(),matches=new Map()
  const cell=x=>Math.floor(x/(2*tolerance))
  for(const id of centers){
    const key=cell(uv[2*id])+','+cell(uv[2*id+1])
    if(!bins.has(key))bins.set(key,[])
    bins.get(key).push(id)
  }
  for(const {corners,mids,x,y} of findLoops(uv,vertices,edges)){
    let found=false
    for(let u=cell(x)-1;u<=cell(x)+1;u++)for(let v=cell(y)-1;v<=cell(y)+1;v++){
      for(const id of bins.get(u+','+v)??[]){
        if(Math.abs(uv[2*id]-x)>tolerance||Math.abs(uv[2*id+1]-y)>tolerance)continue
        if(found||matches.has(id))throw Error('Ambiguous polygon at '+id)
        found=true
        matches.set(id,{center:id,corners,mids})
      }
    }
  }
  return centers.map(center=>{
    if(!matches.has(center))throw Error('No polygon for center '+center)
    return matches.get(center)
  })
}
