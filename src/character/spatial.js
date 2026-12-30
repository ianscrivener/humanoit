// The template orders coarse points, edge points and polygon centers in
// each of two regions. Only these block sizes and XYZ are needed.
// Keep the search local by scanning outwards from a binary split along X.
function neighbors(p,ids){
  const sorted=ids.slice().sort((a,b)=>p[3*a]-p[3*b]||a-b)
  return (x,y,z,n)=>{
    let lo=0,hi=sorted.length
    while(lo<hi){
      const i=(lo+hi)>>1
      if(p[3*sorted[i]]<x)lo=i+1
      else hi=i
    }
    const found=[],distances=[]
    let limit=Infinity
    for(const step of [-1,1]){
      for(let i=lo+(step<0?-1:0);i>=0&&i<sorted.length;i+=step){
        const id=sorted[i],k=3*id,dx=(p[k]-x)**2
        if(dx>limit)break
        const d=dx+(p[k+1]-y)**2+(p[k+2]-z)**2
        if(d>limit)continue
        let at=found.length
        while(at>0&&distances[at-1]>d)at--
        found.splice(at,0,id)
        distances.splice(at,0,d)
        if(found.length>n){found.pop();distances.pop()}
        if(found.length===n)limit=distances[n-1]
      }
    }
    return found
  }
}

function distance(p,i,j){
  return (p[3*i]-p[3*j])**2+(p[3*i+1]-p[3*j+1])**2+(p[3*i+2]-p[3*j+2])**2
}

// Compare reflection error with a small penalty for long edges. At tight
// folds, keep alternatives until both neighboring faces can be checked.
function edgeChoices(p,vertices,mids,bodyStart){
  const near=neighbors(p,vertices)
  const graph=new Map(vertices.map(i=>[i,[]])),choices=new Map()
  for(const m of mids){
    const local=near(p[3*m],p[3*m+1],p[3*m+2],14)
    const pairs=[]
    let best=Infinity
    for(const i of local)for(const j of local)if(i<j){
      let score=.036*distance(p,i,j)
      for(let h=0;h<3;h++)score+=(p[3*i+h]+p[3*j+h]-2*p[3*m+h])**2
      best=Math.min(score,best)
      pairs.push({i,j,m,score,uses:[]})
    }
    // A fitted torso and limbs can pull an edge farther from its midpoint.
    // Keep more candidates there without joining close folds on the face.
    const tolerance=m>=bodyStart?2.2:1.9
    const allowed=pairs.filter(e=>e.score<=tolerance*best)
    choices.set(m,allowed)
    for(const e of allowed){graph.get(e.i).push(e);graph.get(e.j).push(e)}
  }
  return {graph,choices}
}

function polygons(p,centers,graph){
  const near=neighbors(p,centers)
  const faces=new Map(centers.map(c=>[c,[]]))
  function visit(corners,edges){
    const mids=edges.map(e=>e.m)
    if(new Set(mids).size!==mids.length)return
    const xyz=[0,1,2].map(h=>mids.reduce((sum,id)=>sum+p[3*id+h],0)/mids.length)
    const [center]=near(...xyz,1)
    const error=xyz.reduce((s,x,i)=>s+(x-p[3*center+i])**2,0)
    const radius=mids.reduce((s,m)=>s+distance(p,m,center),0)
    if(!radius||error*mids.length>.14*radius)return
    const cost=(16*error*mids.length+edges.reduce((s,e)=>s+e.score,0))/radius
    const loop={center,corners,mids,edges,cost}
    faces.get(center).push(loop)
    for(const e of edges)e.uses.push(loop)
  }
  // Visit each simple cycle once. Recover winding after selection.
  for(const [a,adjacent] of graph)for(const ab of adjacent){
    const b=ab.i+ab.j-a
    if(b<=a)continue
    for(const bc of graph.get(b)){
      const c=bc.i+bc.j-b
      if(c<=a)continue
      for(const cd of graph.get(c)){
        const d=cd.i+cd.j-c
        if(d===a&&c>b)visit([a,b,c],[ab,bc,cd])
        if(d>b)for(const da of graph.get(d))if(da.i+da.j-d===a)visit([a,b,c,d],[ab,bc,cd,da])
      }
    }
  }
  return faces
}

const live=loop=>!loop.rejected
function constrain(faces,choices,regions){
  const options=c=>faces.get(c).filter(live)
  const ordered=regions.flatMap(([vertices,mids,centers])=>{
    const seed=options(centers[0])
    if(seed.length!==1)throw Error('Ambiguous first region polygon')
    const first=Math.min(...seed[0].mids.filter(m=>m>=mids[0]&&m<=mids.at(-1)))
    const pos=mids.indexOf(first)
    if(pos<0)throw Error('Missing first region edge')
    return mids.slice(pos).concat(mids.slice(0,pos))
  })
  const uses=m=>choices.get(m).flatMap(e=>e.uses.filter(live))
  const count=()=>Array.from(faces.values()).reduce((s,l)=>s+l.filter(live).length,0)
  let size
  do{
    size=count()
    // On a closed surface, a midpoint belongs to exactly two faces and
    // their only common corners are its endpoints.
    for(const pairs of choices.values()){
      for(const edge of pairs){
        const loops=edge.uses.filter(live)
        for(const a of loops){
          if(!loops.some(b=>a.center!==b.center&&a.corners.filter(x=>b.corners.includes(x)).length===2))a.rejected=true
        }
        const fixed=loops.filter(l=>live(l)&&options(l.center).every(o=>o.edges.includes(edge)))
        if(fixed.length)for(const alt of pairs)if(alt!==edge)for(const l of alt.uses)l.rejected=true
        if(new Set(fixed.map(l=>l.center)).size===2)for(const l of loops)if(!fixed.includes(l))l.rejected=true
      }
      const adjacent=new Set(uses(pairs[0].m).map(l=>l.center))
      if(adjacent.size===2)for(const c of adjacent)for(const l of options(c)){
        if(!l.mids.includes(pairs[0].m))l.rejected=true
      }
    }
    // New edges appear in a cyclic run. Bound their first possible use
    // with a forward scan, then their last possible first use in reverse.
    const earliest=new Map(),latest=new Map()
    for(const c of faces.keys()){
      const loops=options(c)
      if(!loops.length)throw Error('No compatible polygon at '+c)
      for(const l of loops)for(const m of l.mids){
        if(!earliest.has(m))earliest.set(m,c)
        if(!latest.has(m)&&loops.every(o=>o.mids.includes(m)))latest.set(m,c)
      }
    }
    let low=0,high=Infinity
    for(const m of ordered){
      if(!earliest.has(m))throw Error('No compatible edge at '+m)
      low=Math.max(low,earliest.get(m))
      for(const l of uses(m))if(l.center<low)l.rejected=true
    }
    for(let i=ordered.length-1;i>=0;i--){
      const m=ordered[i]
      high=Math.min(high,latest.get(m)??Infinity)
      const early=new Set(uses(m).filter(l=>l.center<=high).map(l=>l.center))
      if(early.size===1)for(const l of options(early.values().next().value))if(!l.mids.includes(m))l.rejected=true
    }
  }while(count()<size)
  return Array.from(faces.keys(),c=>{
    const [a,b]=options(c).sort((a,b)=>a.cost-b.cost)
    if(!a||a.cost===b?.cost)throw Error('Ambiguous solution at '+c)
    return {center:c,corners:a.corners,mids:a.mids}
  })
}

// Orient adjacent rings in opposite directions along each edge, then
// choose the outward side from signed volume. Keep the lowest corner first.
function reverse(loop){
  loop.corners=[loop.corners[0],...loop.corners.slice(1).reverse()]
  loop.mids.reverse()
}
export function orient(p,loops){
  const incident=new Map()
  for(const loop of loops)for(const m of loop.mids){
    if(!incident.has(m))incident.set(m,[])
    incident.get(m).push(loop)
  }
  const queue=[loops[0]],seen=new Set(queue)
  let volume=0
  for(let i=0;i<queue.length;i++){
    const face=queue[i],{corners,mids}=face
    for(const [k,m] of mids.entries()){
      const pair=incident.get(m)
      if(pair.length!==2)throw Error('Unpaired midpoint '+m)
      const other=pair[0]===face?pair[1]:pair[0]
      if(!seen.has(other)){
        if(other.corners[other.mids.indexOf(m)]===corners[k])reverse(other)
        queue.push(other)
        seen.add(other)
      }
      const j=other.mids.indexOf(m)
      if(other.corners[j]!==corners[(k+1)%mids.length]||other.corners[(j+1)%other.mids.length]!==corners[k])
        throw Error('Conflicting edge '+m)
    }
    const a=3*corners[0]
    for(let k=2;k<corners.length;k++){
      const b=3*corners[k-1],c=3*corners[k]
      volume+=p[a]*(p[b+1]*p[c+2]-p[b+2]*p[c+1])+p[a+1]*(p[b+2]*p[c]-p[b]*p[c+2])+p[a+2]*(p[b]*p[c+1]-p[b+1]*p[c])
    }
  }
  if(seen.size!==loops.length||!volume)throw Error('Disconnected or empty subdivision')
  if(volume<0)loops.forEach(reverse)
  return loops
}

// Two ordered regions of the current body model. Each triple counts
// coarse vertices, edge points and face centers. No seam counts or UVs.
export function spatialParents(p,counts){
  if(counts.length!==6||!counts.every(x=>Number.isSafeInteger(x)&&x>0)||
     counts.reduce((a,b)=>a+b)*3!==p.length||!p.every(Number.isFinite))throw Error('Invalid subdivision blocks')
  let cursor=0
  const groups=Array.from(counts,n=>Array.from({length:n},()=>cursor++))
  const [v,e,c]=[0,1,2].map(k=>groups[k].concat(groups[k+3]))
  const {graph,choices}=edgeChoices(p,v,e,groups[4][0])
  const faces=polygons(p,c,graph)
  return orient(p,constrain(faces,choices,[groups.slice(0,3),groups.slice(3)]))
}
