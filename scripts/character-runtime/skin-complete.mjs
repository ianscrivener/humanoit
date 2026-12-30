// Offline refinement of an already fitted private profile. The mixed
// influences and the partition into rigid islands come from that profile.
import {repack} from './procedural-mouth.mjs'

const step=2**-24, budget=16*step

function quadEdges({originMesh:p,quads:q},n){
  if(p.length%3||p.length<3*n||!q.length||q.length%4)throw Error('Invalid skin surface')
  const edges=Array.from({length:n},()=>new Map())
  for(let i=0;i<q.length;i+=4)for(let k=0;k<4;k++){
    const a=q[i+k],b=q[i+(k+1)%4]
    if(!Number.isInteger(a)||a<0||3*a>=p.length||a===b)throw Error('Invalid skin edge')
    if(a>=n||b>=n)continue
    const distance=Math.hypot(p[3*a]-p[3*b],p[3*a+1]-p[3*b+1],p[3*a+2]-p[3*b+2])
    if(!distance||!Number.isFinite(distance))throw Error('Invalid skin distance')
    edges[a].set(b,1/distance)
    edges[b].set(a,1/distance)
  }
  return edges
}

// Flood through rigid vertices, deriving a single attachment from the
// entire mixed boundary. An ambiguous or incompatible boundary is unsafe.
function bindIsland(start,edges,rows,ids,weights,visited){
  const boundary=new Set(),island=new Set([start])
  for(const v of island)for(const u of edges[v].keys()){
    const row=rows[u]
    if(row.length===1)island.add(u)
    else {
      if(row[0].weight===row[1].weight)throw Error('Ambiguous rigid boundary')
      boundary.add(row[0].id)
    }
  }
  if(boundary.size!==1)throw Error('Ambiguous rigid boundary')
  const [id]=boundary
  for(const v of island){
    const [prior]=rows[v]
    if(prior.id!==id||prior.weight!==1)throw Error('Rigid attachment would change')
    ids[prior.index]=id
    weights[prior.index]=1
    visited.add(v)
  }
}

// Move a tiny amount between the dominant joint group and the rest of
// the row in the direction favored by the neighboring skin weights.
// An equal shift on every secondary joint preserves all their ranks and
// ties. Use whole Float32 steps and keep the original sum exactly.
function adjust(row,edges,rows,mask,weights){
  const high=row.filter(r=>r.weight===row[0].weight)
  const n=high.length,m=row.length-n
  if(!m||!edges.size)return 0
  const dominant=new Set(high.map(r=>r.id)),active=new Set(row.map(r=>r.id))
  let total=0,local=0
  for(const [u,gain] of edges){
    for(const {id,weight} of rows[u])if(active.has(id)){
      if(dominant.has(id))local+=gain*weight
      total+=gain*weight
    }
  }
  const slope=total?local/total-n*row[0].weight:0
  // Below 0.5 the Float32 spacing is at most half the usual step.
  // This also accommodates two tied leaders on dense facial rows.
  const quantum=row[0].weight<.5-budget?step/2:step,unit=n*m*quantum
  const target=Math.abs(slope)*.00001*(.25+.75*mask)
  const count=Math.min(Math.floor(budget/unit),Math.max(1,Math.round(target/unit)))
  if(!count)return 0
  const attempts=Array.from({length:count},(_,k)=>(count-k)*Math.sign(slope||1))
  // Near a tie or a zero, only one direction may be representable.
  attempts.push(slope<0?1:-1)
  for(const shift of attempts){
    const up=shift*m*quantum,down=shift*n*quantum
    if(row[0].weight+up>1||row.at(-1).weight-down<=0||row[0].weight+up<=row[n].weight-down)continue
    const next=row.map(({weight},k)=>weight+(k<n?up:-down))
    if(next.some(a=>Math.fround(a)!==a))continue
    for(const [k,r] of row.entries())weights[r.index]=next[k]
    return Math.abs(n*up)
  }
  return 0
}

export function completeWeights(head,body){
  const {skinOffsets:starts,skinIds,skinWeights,mask,jointNames}=head,n=mask.length
  if(!n||starts.length<=n||starts[0]!==0||starts.at(-1)!==skinIds.length||
     !(skinWeights instanceof Float32Array)||skinWeights.length!==skinIds.length)
    throw Error('Invalid skin dimensions')
  const edges=quadEdges(body,n),ids=skinIds.slice(),weights=skinWeights.slice()
  const rows=Array.from({length:n},(_,v)=>{
    const row=[],seen=new Set()
    let sum=0
    if(!(mask[v]>=0&&mask[v]<=1)||starts[v+1]<=starts[v])throw Error('Invalid skin row')
    for(let index=starts[v];index<starts[v+1];index++){
      const id=skinIds[index],weight=skinWeights[index]
      if(!jointNames[id]||seen.has(id)||!(weight>0&&weight<=1))throw Error('Invalid skin contributor')
      row.push({id,weight,index})
      seen.add(id)
      sum+=weight
    }
    if(Math.abs(sum-1)>1e-6)throw Error('Invalid skin total')
    return row.sort((a,b)=>b.weight-a.weight)
  })
  const visited=new Set()
  let changed=0,peak=0,islands=0
  for(const [v,row] of rows.entries()){
    if(visited.has(v))continue
    if(row.length===1){
      bindIsland(v,edges,rows,ids,weights,visited)
      islands++
      continue
    }
    const moved=adjust(row,edges[v],rows,mask[v],weights)
    if(moved)changed++
    peak=Math.max(peak,moved)
  }
  return {skinWeights:weights,skinIds:ids,summary:{rows:n,changed,rigid:visited.size,
    islands,unchangedMixed:n-visited.size-changed,peak}}
}

export function installSkinCompletion({head,body,assets}){
  const spec=JSON.parse(assets.get('model.json')),{face}=spec
  if(!face.petiteFrame||!face.skinRefresh||face.skinCompletion||spec.body.headCount!==head.mask.length)
    throw Error('Expected a refreshed Petite profile without skin completion')
  const {summary,skinIds,skinWeights}=completeWeights(head,body)
  if(!summary.changed)throw Error('No adjustable facial influences')
  const source=assets.get('face.student')
  const packed=repack(face,source,source.subarray(0,face.layerBytes),{skinIds,skinWeights})
  face.skinCompletion={version:1,source:'fitted-rig',budget}
  assets.set('face.student',packed)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return summary
}
