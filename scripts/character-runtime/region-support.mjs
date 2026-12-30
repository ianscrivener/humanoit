// Offline only. Extend each fitted region across one ring of the reconstructed
// head quads. Eyelids and lips can be close in space but distant on the mesh.
// Stay on the same sheet. Balance fully tied central joints separately,
// leaving the rest of the skeleton and detached attachments alone.
import {readArray} from '../../src/character/arrays.js'
import {sculptPatches} from '../../src/character/sculpt-blend.js'
import {repack} from './procedural-mouth.mjs'

// Stay below the correction the previous overlap fit made to each dominant
// value. A larger fringe can round those reductions back out of the blend.
const budget=2**-24
const aligned=(n,k)=>Math.ceil(n/k)*k

export function featherRegions({mean,patches,mirror,reliefRow:row,reliefIndex:col,jointNames}){
  const first=jointNames.length,n=mirror.length
  if(!n||mean.length%3||mean.length<3*(first+n)||!mean.every(Number.isFinite)||
     !patches.length||patches.length>31||row.length!==n+1||row[0]||row[n]!==col.length||
     row.some((v,i)=>i&&v<row[i-1])||col.some(v=>v>=n)||mirror.some((v,i)=>mirror[v]!==i))
    throw Error('Invalid sculpt surface')
  const at=Array.from({length:mean.length/3},()=>new Map())
  const masks=new Uint32Array(at.length)
  const paired=patches.map(({id,ids,weights},i)=>{
    const other=id.replace(/_([LR])$/,(_,side)=>side==='L'?'_R':'_L')
    const peer=patches.findIndex(p=>p.id===other)
    if(peer<0||!ids.length||ids.length!==weights.length)throw Error('Invalid sculpt region')
    for(const [k,v] of ids.entries()){
      if(!at[v]||(k&&ids[k-1]>=v)||!(weights[k]>0&&weights[k]<=1))throw Error('Invalid sculpt row')
      at[v].set(i,weights[k])
      masks[v]|=1<<i
    }
    return peer
  })
  // Preserve which controls are neighbours. Relative blends consult this
  // graph even when the weights of the common vertices are very small.
  const neighbours=patches.map(p=>p.ids.reduce((mask,v)=>mask|masks[v],0))
  const border=patches.map(()=>new Map())
  function length2(a,b){
    const i=3*a,j=3*b
    return (mean[i]-mean[j])**2+(mean[i+1]-mean[j+1])**2+(mean[i+2]-mean[j+2])**2
  }
  function room(v){
    const weights=Array.from(at[first+v].values())
    const lead=Math.max(...weights)
    return lead>budget&&weights.every(w=>w>budget&&(w===lead||w<lead-budget))
  }
  for(let v=0;v<n;v++){
    const mate=mirror[v],a=first+v,b=first+mate
    if(v>mate||!room(v)||!room(mate))continue
    const edges=new Map(),ring=new Map()
    let area=0
    for(let k=row[v];k<row[v+1];k++){
      const u=col[k],d=(length2(a,first+u)+length2(b,first+mirror[u]))/2
      if(!(d>0))continue
      area+=d
      edges.set(u,d)
    }
    if(!edges.size)continue
    // Select the adjacent sample with the greatest local influence after
    // distance attenuation. Use one bilateral estimate to keep symmetry.
    const scale=area/edges.size
    for(const [u,d] of edges){
      const opposite=mirror[u]
      for(const [i,w] of at[first+u]){
        const j=paired[i],other=at[first+opposite].get(j)
        if(!other||at[a].has(i)||at[b].has(j)||masks[a]&~neighbours[i]||masks[b]&~neighbours[j])continue
        if(v===mate&&i===j&&u!==opposite)continue
        if(v===mate&&i>j)continue
        const strength=(w+other)*.5*scale/(scale+d)
        if(strength>(ring.get(i)?.strength??0)){
          ring.set(i,{u,strength})
          if(v===mate&&i!==j)ring.set(j,{u:opposite,strength})
        }
      }
    }
    // Reject new mutual contacts between two extensions in the same ring.
    let mask=0,pairMask=0
    for(const i of ring.keys()){mask|=1<<i;pairMask|=1<<paired[i]}
    let sum=0
    for(const [i,{strength}] of ring){
      if(mask&~neighbours[i]||pairMask&~neighbours[paired[i]])ring.delete(i)
      else sum+=strength
    }
    // Previously unblended samples have no other secondary share, so
    // taper them more gently to retain a non-unit Float32 lead.
    const taper=at[a].size===1&&at[b].size===1?1/8192:1/1024
    for(const [i,{u,strength}] of ring){
      // Saturating falloff. Even at a junction the total added influence
      // stays below the budget. Leading rows share the cost.
      const weight=Math.fround(budget*strength/(sum+taper))
      border[i].set(a,{weight,donor:first+u})
      border[paired[i]].set(b,{weight,donor:first+mirror[u]})
    }
  }
  // A uniform tie between midline regions has no secondary contributor.
  // Find the nearest bilateral support on their common surface, requiring
  // both controls to be existing neighbours of each other and of every
  // tied region. Giving the two sides equal weight keeps the joint centred.
  for(let v=0;v<first;v++){
    const base=at[v]
    if(base.size<2||new Set(base.values()).size!==1||[...base.keys()].some(i=>paired[i]!==i))continue
    let best
    for(const [i,j] of paired.entries()){
      if(i>=j||!(neighbours[i]&1<<j)||masks[v]&~neighbours[i]||masks[v]&~neighbours[j])continue
      for(const a of patches[i].ids){
        if(a<first||a>=first+n||!(masks[a]&masks[v]))continue
        const b=first+mirror[a-first]
        if(a===b||!at[b].has(j)||!(masks[b]&masks[v]))continue
        const strength=Math.min(at[a].get(i),at[b].get(j))/(length2(a,v)+length2(b,v))
        if(strength>(best?.strength??0))best={a,b,i,j,strength}
      }
    }
    if(best){
      const {a,b,i,j}=best
      border[i].set(v,{weight:budget/2,donor:a})
      border[j].set(v,{weight:budget/2,donor:b})
    }
  }
  return border
}

function calibration(spec,source,patches,border,count){
  const {face,pose,skinning,athletic,definition}=spec,blend=face.sculptBlend
  const old=sculptPatches(face,ref=>readArray(source,ref),count)
  const others=readArray(source,blend.others).slice(),shares=readArray(source,blend.shares)
  const start=blend.others[1],end=pose.starts[1]
  if(start!==aligned(blend.leads[1]+count*4,8)||blend.shares[1]!==aligned(start+others.byteLength,8)||
     end!==aligned(blend.shares[1]+shares.byteLength,8))throw Error('Unexpected sculpt calibration layout')
  const added=new Uint32Array(count),pairs=[]
  for(const [i,p] of patches.entries()){
    const q=old[i]
    if(!q||q.id!==p.id||p.ids.length!==q.ids.length||
       p.ids.some((v,k)=>3*v!==q.ids[k]||p.weights[k]!==q.weights[k]))throw Error('Stale sculpt profile')
    if(!border[i].size)throw Error('No connected sculpt border for '+p.id)
    const ids=[...p.ids,...border[i].keys()].sort((a,b)=>a-b)
    const index=new Map(ids.map((id,k)=>[id,k]))
    const extensions=[]
    for(const [v,k] of index){
      const entry=border[i].get(v)
      if(!entry)continue
      added[v]|=1<<i
      extensions.push(k,index.get(entry.donor))
    }
    pairs.push(Uint32Array.from(extensions))
  }
  const merged=[]
  let cursor=0
  for(let v=0;v<count;v++){
    others[v]|=added[v]
    for(let bits=others[v];bits;bits&=bits-1){
      const bit=bits&-bits,i=31-Math.clz32(bit)
      merged.push(added[v]&bit?border[i].get(v).weight:shares[cursor++])
    }
  }
  const blocks=[source.subarray(0,start)]
  let pos=start
  function append(a,type){
    const ref=[type,pos,a.length],size=aligned(a.byteLength,8)
    blocks.push(Buffer.from(a.buffer,a.byteOffset,a.byteLength),Buffer.alloc(size-a.byteLength))
    pos+=size
    return ref
  }
  blend.version=2
  blend.others=append(others,'u4')
  blend.shares=append(Float32Array.from(merged),'f4')
  for(const [i,p] of face.patches.entries())p.border=append(pairs[i],'u4')
  const tail=[pose.starts,pose.inputs,skinning.starts,skinning.inputs]
  if(definition)tail.push(definition)
  if(athletic)tail.push(athletic.raw,athletic.v,athletic.j)
  for(const ref of tail){
    if(ref[1]<end)throw Error('Overlapping sculpt region')
    readArray(source,ref)
    ref[1]+=pos-end
  }
  return Buffer.concat([...blocks,source.subarray(end)])
}

// Repack each learned predictor with the new sample rows. Its original
// channels, rank and precision stay unchanged, preserving older controls.
function predictors(face,source,expanded){
  const blocks=[]
  let offset=0
  for(const [i,p] of expanded.entries()){
    const layer=face.student[i],{rows,rank,cols,wide,float}=layer
    const input=layer.offset+rank*cols*(wide?8:4)
    if(layer.position||input+rows*rank*(float?4:2)>face.layerBytes)throw Error('Invalid sculpt predictor')
    const decoder=readArray(source,[float?'f4':'i2',input,rows*rank])
    const nextRows=p.ids.length*3,mapping=new Uint32Array(p.ids.length)
    let pos=0
    for(let j=0;j<mapping.length;j++)if(!p.border[j])mapping[j]=pos++
    if(pos*3!==rows)throw Error('Incomplete sculpt predictor')
    for(let j=0;j<mapping.length;j++)if(p.border[j])mapping[j]=mapping[p.border[j]-1]
    const out=new decoder.constructor(rank*nextRows)
    for(let k=0;k<rank;k++)for(let v=0;v<mapping.length;v++){
      const a=k*rows+3*mapping[v],b=k*nextRows+3*v
      out[b]=decoder[a];out[b+1]=decoder[a+1];out[b+2]=decoder[a+2]
    }
    const encoder=source.subarray(layer.offset,input),size=aligned(out.byteLength,4)
    blocks.push(encoder,Buffer.from(out.buffer),Buffer.alloc(size-out.byteLength))
    layer.rows=nextRows
    layer.offset=offset
    offset+=encoder.byteLength+size
  }
  face.layerBytes=offset
  return repack(face,source,Buffer.concat(blocks),{})
}

// Give a control a little clearance at its stops. Estimate displacement
// from the fitted skin's RMS lever arm in mm. Paired controls use a common
// envelope and the centre stays fixed, including for asymmetric limits.
export function fitHandleBounds({mean,patches,mirror,jointNames},handles){
  const first=jointNames.length
  const spreads=new Map()
  for(const {id,ids,weights,origin} of patches){
    const moment=[0,0,0]
    let total=0
    for(const [k,v] of ids.entries()){
      if(v<first||v>=first+mirror.length)continue
      for(let j=0;j<3;j++)moment[j]+=weights[k]*(10*(mean[3*v+j]-origin[j]))**2
      total+=weights[k]
    }
    if(total)spreads.set(id,moment.map(x=>x/total))
  }
  const clearance=1e-5
  function expand(lo,hi,amount){
    if(!(Number.isFinite(lo)&&Number.isFinite(hi)&&hi>lo&&amount>0&&Number.isFinite(amount)))
      throw Error('Invalid facial handle span')
    return [lo-amount,hi+amount]
  }
  for(const {id,mirror,limits:l} of handles){
    const a=spreads.get(id),b=spreads.get(mirror)
    if(!a||!b)throw Error('Missing facial handle surface')
    const variance=a.map((x,i)=>(x+b[i])/2)
    const radius2=variance.reduce((s,x)=>s+x,0)
    for(let i=0;i<3;i++){
      const extent=Math.sqrt(variance[i]),lever=Math.sqrt(radius2-variance[i])
      const translation=clearance*(1+extent)/(1+Math.sqrt(radius2))
      const rotation=clearance/(1+lever*Math.PI/180)
      ;[l.min[i],l.max[i]]=expand(l.min[i],l.max[i],translation)
      ;[l.minRotation[i],l.maxRotation[i]]=expand(l.minRotation[i],l.maxRotation[i],rotation)
    }
    ;[l.minScale,l.maxScale]=expand(l.minScale,l.maxScale,clearance/(1+Math.sqrt(radius2)))
  }
  return handles.length
}

// Keep integral scan correspondences and shared corners. Ease interior
// samples toward uniform arc length on the fitted surface. Store signed
// fractions of an adjacent segment so the correction follows animation.
export function fitContourArcs({mean,jointNames,mirror},curves){
  const first=jointNames.length
  for(const path of curves){
    const {indices}=path,n=indices.length
    if(path.arc!==undefined||n<3||indices.some(i=>!Number.isInteger(i)||i<0||i>=mirror.length))
      throw Error('Invalid facial contour')
    const length=new Float64Array(n)
    for(let i=1;i<n;i++){
      const a=3*(first+indices[i-1]),b=3*(first+indices[i])
      const step=Math.hypot(mean[b]-mean[a],mean[b+1]-mean[a+1],mean[b+2]-mean[a+2])
      if(!(step>0&&Number.isFinite(step)))throw Error('Empty facial contour segment')
      length[i]=length[i-1]+step
    }
    path.arc=Array.from(length,(d,i)=>{
      if(!i||i===n-1)return 0
      const correction=i*length[n-1]/(n-1)-d
      if(!correction)return 0
      const step=Math.abs(length[i+Math.sign(correction)]-d)
      return Math.fround(2**-16*correction/(Math.abs(correction)+step))
    })
  }
  return curves.length
}

export function installRegionSupport({head,assets}){
  const spec=JSON.parse(assets.get('model.json')),{face}=spec
  if(!face.petiteFrame||face.sculptBlend?.version!==1||face.patches.length!==head.patches.length||
    face.student.length!==head.patches.length)throw Error('Expected a fitted Petite sculpt profile')
  const border=featherRegions(head),count=head.mean.length/3
  const bytes=calibration(spec,assets.get('calibration.bin'),head.patches,border,count)
  const expanded=sculptPatches(face,ref=>readArray(bytes,ref),count)
  const student=predictors(face,assets.get('face.student'),expanded)
  const handles=spec.portrait?fitHandleBounds(head,spec.portrait.handles):0
  const curves=spec.scan?fitContourArcs(head,spec.scan.customFaceCurves):0
  let added=0,peak=0
  for(const [i,p] of expanded.entries()){
    const old=head.patches[i]
    let k=0
    for(const [j,v] of p.ids.entries()){
      if(p.border[j]){added++;peak=Math.max(peak,p.weights[j]);continue}
      if(v!==3*old.ids[k])throw Error('Missing editable sculpt row')
      peak=Math.max(peak,Math.abs(p.weights[j]-old.weights[k++]))
    }
    if(k!==old.ids.length||peak>budget+2**-24)throw Error('Invalid sculpt transition')
  }
  assets.set('calibration.bin',bytes)
  assets.set('face.student',student)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {regions:expanded.length,added,peak,handles,curves}
}
