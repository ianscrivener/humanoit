// Private conversion. The lid solver, atlas cells and fitted style rows
// share one spatial traversal. Existing point and joint addresses survive.
import {readArray} from '../../src/character/arrays.js'
import {detailPredictor} from '../../src/character/detail.js'
import {lashLayout} from '../../src/character/lash-layout.js'
import {lashSurface} from '../../src/character/lash-surface.js'

// New card and fan-center index -> previous index. A chart can move as a
// unit, but its winding, exposed root, stations and margin must agree.
export function lashCorrespondence(before,after){
  const lookup=new Map(),cards=[],cells=[]
  let cursor=0
  for(const [id,n] of before.stripCounts.entries()){
    lookup.set(before.strips[cursor],{id,cursor})
    cursor+=2*n
  }
  cursor=0
  for(const [i,n] of after.stripCounts.entries()){
    const row=lookup.get(after.strips[cursor])
    if(!row||before.stripCounts[row.id]!==n||before.stripTop[row.id]!==after.stripTop[i])
      throw Error('Changed lash margin or length')
    for(let j=0;j<2*n;j++)if(before.strips[row.cursor+j]!==after.strips[cursor+j])
      throw Error('Changed lash guide')
    lookup.delete(after.strips[cursor])
    cards.push(row.id)
    for(let j=0;j<n-1;j++)cells.push(row.cursor/2-row.id+j)
    cursor+=n*2
  }
  if(lookup.size)throw Error('Missing lash guide')
  return {cards,cells}
}

// Average a quadratic fit to the lid displacement over the exposed root.
// Distances are measured along the 3D margin, so a linear translation field
// stays linear even if the spacing is uneven. A narrow footprint (at most
// 0.05 mm and 1/8 of either interval) preserves independent follicle motion.
function fitDrivers({roots,rootOffsets,rootWeights,assetLashes:p},cards,size,{strips,stripCounts,stripTop}){
  if(rootOffsets.length!==cards.length+1||rootOffsets[0]!==0||rootOffsets.at(-1)!==roots.length||
     rootWeights.length!==roots.length||!roots.every(x=>Number.isInteger(x)&&x>=0&&x<size)||
     !rootWeights.every(w=>Number.isFinite(w)&&w>0))throw Error('Invalid lash drivers')
  const rows=[]
  let cursor=0
  for(const i of cards){
    const start=rootOffsets[i],end=rootOffsets[i+1]
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end>roots.length||end<=start)
      throw Error('Invalid lash span')
    let sum=0
    for(let j=start;j<end;j++)sum+=rootWeights[j]
    if(Math.abs(sum-1)>1e-6||new Set(roots.slice(start,end)).size!==end-start)
      throw Error('Invalid lash weights')
    const a=3*strips[cursor],b=3*strips[cursor+1]
    const center=[0,1,2].map(k=>(p[a+k]+p[b+k])/2)
    const width=Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2])
    cursor+=2*stripCounts[rows.length]
    rows.push({center,width,start,end,sum})
  }
  const ids=[],weights=[],offsets=[0]
  let fitted=0
  for(const [i,row] of rows.entries()){
    const map=new Map()
    function add({start,end,sum},amount){
      for(let j=start;j<end;j++)map.set(roots[j],(map.get(roots[j])??0)+amount*rootWeights[j]/sum)
    }
    if(stripTop[i]===stripTop[i-1]&&stripTop[i]===stripTop[i+1]){
      const distance=other=>Math.hypot(...row.center.map((x,k)=>x-other.center[k]))
      const l=distance(rows[i-1]),r=distance(rows[i+1])
      const radius=Math.min(.005,row.width/2,l/8,r/8)
      if(radius>0){
        const blend=radius**2/(3*l*r)
        add(row,1-blend)
        add(rows[i-1],blend*r/(l+r))
        add(rows[i+1],blend*l/(l+r))
        fitted++
      }
    }
    if(!map.size)add(row,1)
    for(const [id,w] of map){ids.push(id);weights.push(w)}
    offsets.push(ids.length)
  }
  return {drivers:{roots:ids,rootWeights:weights,rootOffsets:offsets},fitted}
}

// Only discrete variants are offered. Bake the learned rows once and
// measure the reach of each. Signed square-root encoding keeps tiny root
// movements that would disappear under uniform linear quantization.
function bakeStyles(src,detail,strips){
  const get=name=>readArray(src,detail[name])
  const start=detail.lashMean[1],n=3*strips.length
  const mean=get('lashMean'),axes=get('lashAxes'),inputs=get('lashInputs')
  const end=name=>detail[name][1]+get(name).byteLength
  const aligned=name=>Math.ceil(end(name)/8)*8
  if(!(mean instanceof Float32Array)||!(axes instanceof Int16Array)||!(inputs instanceof Float32Array)||
     mean.length!==n||start!==aligned('skinInputs')||detail.lashAxes[1]!==aligned('lashMean')||
     detail.lashInputs[1]!==aligned('lashAxes')||src.length!==aligned('lashInputs')||
     Object.keys(detail).some(k=>!['lashMean','lashAxes','lashInputs'].includes(k)&&end(k)>start))
    throw Error('Invalid lash style layout')
  const model=detailPredictor(mean,axes,inputs)
  const reach=new Float32Array(model.count),codes=new Int16Array(n*model.count)
  let cursor=0,maxMM=0
  for(let i=0;i<model.count;i++){
    const mode=model.evaluate(i)
    let peak=0
    for(const x of mode)peak=Math.max(peak,Math.abs(x))
    if(!(peak>0&&Number.isFinite(peak)))throw Error('Invalid lash reach')
    reach[i]=peak
    for(const id of strips){
      let error=0
      for(let k=0;k<3;k++){
        const x=mode[3*id+k]
        const code=Math.sign(x)*Math.round(32767*Math.sqrt(Math.abs(x)/peak))
        codes[cursor++]=code
        const t=code/32767
        error+=(Math.fround(t*Math.abs(t))*peak-x)**2
      }
      maxMM=Math.max(maxMM,10*Math.sqrt(error))
    }
  }
  if(!(maxMM<=.001))throw Error('Lash style fit outside tolerance')
  delete detail.lashMean
  delete detail.lashAxes
  delete detail.lashInputs
  detail.lashReach=['f4',start,reach.length]
  detail.lashCodes=['i2',start+reach.byteLength,codes.length]
  const bytes=Buffer.concat([src.subarray(0,start),Buffer.from(reach.buffer),Buffer.from(codes.buffer)])
  return {bytes,styles:reach.length,maxMM}
}

export function installLashOrder({assets}){
  const spec=JSON.parse(assets.get('model.json')),{portrait,detail}=spec
  const {layout,assetLashes}=portrait
  if(layout.lashOrder!==undefined||layout.lashSurface!==2||layout.lashVariation!==1||
     !portrait.rootWeights||!detail?.lashMean||detail.lashReach||detail.lashCodes)
    throw Error('Expected a fitted lash atlas with learned styles')
  const before=lashLayout(layout,assetLashes)
  lashSurface(layout,before)
  layout.lashOrder=1
  const after=lashLayout(layout,assetLashes)
  const {cards,cells}=lashCorrespondence(before,after)
  const {drivers,fitted}=fitDrivers(portrait,cards,spec.body.headCount,after)
  Object.assign(portrait,drivers)
  layout.cardQuads=cells.flatMap(i=>layout.cardQuads.slice(4*i,4*i+4))
  layout.cardBend=cells.map(i=>layout.cardBend[i])
  lashSurface(layout,after)
  const src=assets.get('detail.student')
  const {bytes,styles,maxMM}=bakeStyles(src,detail,after.strips)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  assets.set('detail.student',bytes)
  return {cards:cards.length,cells:cells.length,fitted,drivers:drivers.roots.length,styles,maxMM,detailBytesSaved:src.length-bytes.length}
}
