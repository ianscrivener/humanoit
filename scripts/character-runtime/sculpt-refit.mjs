// Offline only. Keep the source patch membership and fitted falloff as
// priors. Tighten overlaps near the centers of the current Petite regions
// by less than a millionth of the total. Nothing varies during editing or motion.
import {readArray} from '../../src/character/arrays.js'
import {sculptPatches} from '../../src/character/sculpt-blend.js'

const align=n=>Math.ceil(n/8)*8

export function fitOverlaps({mean,patches}){
  const n=mean.length/3
  if(!n||!Number.isSafeInteger(n)||!mean.every(Number.isFinite)||!patches.length||patches.length>31)
    throw Error('Invalid sculpt geometry')
  const rows=Array.from({length:n},()=>[])
  const distance=(v,center)=>(mean[3*v]-center[0])**2+(mean[3*v+1]-center[1])**2+(mean[3*v+2]-center[2])**2
  const profile=patches.map(({ids,weights},region)=>{
    if(!ids.length||ids.length!==weights.length)throw Error('Invalid sculpt region')
    const center=[0,0,0]
    let total=0
    for(const [j,v] of ids.entries()){
      const w=weights[j]
      if(!Number.isInteger(v)||v<0||v>=n||(j&&v<=ids[j-1])||!(w>0&&w<=1))throw Error('Invalid sculpt influence')
      rows[v].push({region,w})
      total+=w
      for(let k=0;k<3;k++)center[k]+=w*mean[3*v+k]
    }
    for(let k=0;k<3;k++)center[k]/=total
    const radius2=ids.reduce((s,v,j)=>s+weights[j]*distance(v,center),0)/total
    return v=>radius2?radius2/(radius2+distance(v,center)):1
  })
  const leads=new Uint32Array(n),others=new Uint32Array(n),shares=[]
  let single=0,uniform=0
  for(const [v,row] of rows.entries()){
    if(Math.abs(row.reduce((s,r)=>s+r.w,0)-1)>1e-7)throw Error('Invalid sculpt weight sum')
    const best=Math.max(...row.map(r=>r.w))
    let influence=0,count=0
    for(const {region,w} of row)if(w===best){
      leads[v]|=1<<region
      influence+=profile[region](v)
      count++
    }
    if(row.length===1)single++
    else if(count===row.length)uniform++
    // A common scale keeps the proportions of the secondary contributors
    // and leaves room for the dominant group without breaking ties.
    if(count===row.length)continue
    const secondary=row.reduce((sum,r)=>sum+(r.w<best?r.w:0),0)
    // Budget in units of the full blend. On a narrow boundary a relative
    // change alone would round away when computing the leading Float32.
    // Limit the correction to 0.05% of any secondary contribution.
    const mass=Math.max(2**-23,secondary*1e-6*(.5+.5*influence/count))
    const gain=1-Math.min(.0005,mass/secondary)
    for(const {region,w} of row)if(w<best){
      others[v]|=1<<region
      shares.push(w*gain)
    }
  }
  return {leads,others,shares:Float32Array.from(shares),single,uniform}
}

export function installSculptRefit({head,assets}){
  const spec=JSON.parse(assets.get('model.json')),{face}=spec
  if(!face.petiteFrame||!face.expressionRefit||face.sculptBlend||face.patches.length!==head.patches.length)
    throw Error('Expected a facial refit without a sculpt partition')
  const source=assets.get('calibration.bin')
  // Replace the contiguous region block in full. No prior gain arrays,
  // padding or point lists are retained behind the new descriptors.
  const start=face.patches[0].points[1],end=spec.pose.starts[1]
  let pos=start
  for(const [i,p] of face.patches.entries()){
    const {id,ids,weights}=head.patches[i]
    if(p.id!==id)throw Error('Unexpected region order')
    for(const [key,type,input] of [['points','u4',ids],['gain','f4',weights]]){
      const ref=p[key],a=readArray(source,ref)
      if(ref[0]!==type||ref[1]!==pos||a.length!==input.length||
         a.some((x,j)=>x!==(key==='points'?3*input[j]:input[j])))throw Error('Unexpected region block')
      pos=align(pos+a.byteLength)
      delete p[key]
    }
  }
  if(pos!==end||start%8||end>source.length)throw Error('Unexpected calibration layout')
  const {leads,others,shares,single,uniform}=fitOverlaps(head)
  const buffers=[source.subarray(0,start)]
  pos=start
  function append(a,type){
    const ref=[type,pos,a.length],size=align(a.byteLength)
    buffers.push(Buffer.from(a.buffer,a.byteOffset,a.byteLength),Buffer.alloc(size-a.byteLength))
    pos+=size
    return ref
  }
  face.sculptBlend={version:1,source:'fitted-regions',leads:append(leads,'u4'),others:append(others,'u4'),shares:append(shares,'f4')}
  const shift=pos-end,{pose,skinning,definition,athletic}=spec
  const following=[pose.starts,pose.inputs,skinning.starts,skinning.inputs]
  if(definition)following.push(definition)
  if(athletic)following.push(athletic.raw,athletic.v,athletic.j)
  for(const ref of following){
    if(ref[1]<end)throw Error('Overlapping calibration block')
    readArray(source,ref)
    ref[1]+=shift
  }
  const bytes=Buffer.concat([...buffers,source.subarray(end)])
  const result=sculptPatches(face,ref=>readArray(bytes,ref),leads.length)
  let changed=0,peak=0
  for(const [i,p] of result.entries()){
    const {ids,weights}=head.patches[i]
    if(ids.length!==p.ids.length||ids.some((v,j)=>3*v!==p.ids[j]))throw Error('Changed region correspondence')
    for(const [j,w] of weights.entries()){
      const delta=Math.abs(w-p.weights[j])
      if(delta)changed++
      peak=Math.max(peak,delta)
    }
  }
  if(peak>1.1e-6)throw Error('Sculpt adjustment outside tolerance')
  assets.set('calibration.bin',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {single,uniform,changed,peak,storedShares:shares.length,bytesSaved:-shift}
}
