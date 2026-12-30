import {encodeCell,fieldGrid} from './brow-field.js'
import {clamp,quantile,sample} from '../appearance/transfer.js'
import {mapSize as n} from '../../skin/face-map.js'
import {fidelityDefaults,fiberFinishFields} from '../../portrait/fidelity-settings.js'
import {replaceStrandLengths} from '../../portrait/strand-lengths.js'

const mean=list=>list.reduce((s,v)=>s+v,0)/Math.max(1,list.length)
const level=([r,g,b])=>.24*r+.61*g+.15*b

// Changing a beard must not bring back an absent mustache, or silently
// recolor or trim one that the artist chose to keep in the review dialog.
export function preserveMustache(look){
  const result={...look}
  const density=look.beardMustacheDensity??-1
  if(density<0)result.beardMustacheDensity=(look.beardDensity??0)*(look.beardMustache??85)/100
  const hasGuides=look.faceGroom?.some(s=>s.region==='mustache'&&s.tool==='guide')
  if((result.beardMustacheDensity??0)>0||hasGuides){
    if((look.mustacheLengthMm??-1)<0)result.mustacheLengthMm=Math.min(30,look.beardLengthMm??1)
    if(look.mustacheLinked!==false){
      result.mustacheLinked=false
      for(const suffix of fiberFinishFields){
        const key='beard'+suffix
        result['mustache'+suffix]=look[key]??fidelityDefaults[key]??'#392322'
      }
    }
  }
  return result
}

// Directional texture and a local intensity drop must agree. Dark skin,
// cast shadow, lip pigment or a fold on their own are weak evidence.
export function lowerEvidence(measure,region,bounds){
  const lip=region==='mustache',radius=lip?1.55:2.65
  const skin=[-1,1].map(side=>{
    const cells=[[26,-19],[35,-22],[44,-16],[27,-29]].map(([x,y])=>measure(x*side,y,3,side))
      .filter(q=>q&&q.level>36&&q.level<247)
    if(cells.length<2)return
    return {cells,level:quantile(cells.map(c=>c.level),.5),texture:quantile(cells.map(c=>c.texture),.5)}
  })
  if(!skin.every(Boolean))return
  const grid=fieldGrid(region,(x,y,side)=>{
    const [upper,lower]=x<28?bounds(x):[-62,-65]
    if(lip){
      if(x>26||y> -44||y<upper+2.1)return
    }else if((x<31&&y>lower-4)||y>Math.min(-27,-47+Math.max(0,x-38)))return
    const cell=measure(x*side,y,radius,side)
    if(!cell||cell.level<10||cell.level>245)return
    const [r,g,b]=cell.rgb
    if((r-g)/(r+g+24)>.24||b>1.28*r)return
    const base=skin[+(side>0)]
    // Tight clusters can leave the median near skin brightness. Include
    // the darker fibers without confounding broad cast shadow with detail.
    const dark=clamp(1-(cell.level-.22*cell.spread)/base.level)
    const detail=clamp((cell.texture-base.texture*1.3-.75)/3.5)
    const line=clamp((cell.coherence-.08)*3.5)
    const strands=detail*(.38+.62*line)*clamp((cell.spread-10)/27)
    const score=strands*clamp((dark-.11)/.24)
    return {cell,dark,score,side,base}
  })
  const cells=grid.flat().filter(Boolean),visible=cells.filter(q=>q.score>.23)
  // Require coverage across multiple patches, well away from one contour.
  const minimum=lip?5:12
  if(visible.length<minimum||new Set(visible.map(q=>q.cell.y.toFixed(2))).size<2)return
  const typical=quantile(visible.map(q=>q.dark),.68)
  const field=grid.map(half=>half.flatMap(q=>{
    if(!q)return [100,0,0]
    const {cell,score,dark}=q
    // Dense locks can fill an entire cell, reducing internal contrast.
    // Once a region is supported, do not thin its darkest cells for that.
    const dense=clamp((dark/typical-.55)*2.5)
    const density=clamp((dark-.075)/Math.max(.15,typical-.075),0,1.4)*(.58+.42*Math.max(dense,clamp(score*3)))
    return encodeCell(cell,density,lip?-.85:-1.6,clamp(score*2))
  }))
  const tone=quantile(visible.map(q=>q.cell.level/q.base.level),.35)
  const pigment='#'+[95,76,66].map(c=>Math.round(clamp(c*tone,10,120)).toString(16).padStart(2,'0')).join('')
  const lighting=Math.min(...skin.map(s=>s.level))/Math.max(...skin.map(s=>s.level))
  return {region,skin,field,cells,typical,pigment,lighting,samples:visible.length}
}

// Project the same patches into each candidate readback. Matching a ratio
// against the nearby cheek limits sensitivity to exposure and skin color.
function patches(uv,{x,y,width,height}){
  return cell=>{
    const pixels=[]
    const a=Math.round((cell.x+90)*n/180-.5),b=Math.round((cell.y+100)*n/180-.5)
    const {r}=cell
    for(let j=-r;j<=r;j++)for(let k=-r;k<=r;k++){
      if(k*k+j*j>r*r)continue
      const i=a+k+(b+j)*n,u=uv.u[i]-x,v=uv.v[i]-y
      if(uv.depth[i]&&u>=0&&u<width-1&&v>=0&&v<height-1)pixels.push([u,v])
    }
    if(pixels.length<.74*Math.PI*r*r)return
    return image=>{
      const values=pixels.map(([u,v])=>level(sample(image,u,v)))
      return {level:mean(values),spread:quantile(values,.85)-quantile(values,.15)}
    }
  }
}
export function lowerLoss(target,uv,rect){
  const read=patches(uv,rect)
  const cheek=target.skin.map(s=>s.cells.map(read).filter(Boolean))
  const samples=target.cells.map(q=>({...q,read:read(q.cell)})).filter(q=>q.read)
  if(cheek.some(rows=>!rows.length)||samples.filter(q=>q.score>.23).length<target.samples*.7)return
  return image=>{
    const bases=cheek.map(rows=>quantile(rows.map(fn=>fn(image).level),.5))
    if(bases.some(b=>b<20||b>250))return Infinity
    return mean(samples.map(q=>{
      const actual=q.read(image),base=bases[+(q.side>0)]
      const error=actual.level/base-level(q.cell.rgb)/q.base.level
      const contrast=actual.spread/base-q.cell.spread/q.base.level
      return (.2+q.score)*(error*error+.48*contrast*contrast)
    }))
  }
}

export async function searchLowerHair(state,target,loss,render,step){
  const {region,field,pigment,typical,lighting,samples}=target
  const lip=region==='mustache',before=state.look
  const start=loss(await render(state))
  if(!Number.isFinite(start))return
  const base=lip?{...before,mustacheLinked:false}:preserveMustache(before)
  // A previous goatee can completely suppress the cheek roots. Unlock
  // only the subregions with support from several separate patches.
  if(!lip){
    const visible=target.cells.filter(q=>q.score>.23)
    if(visible.filter(q=>Math.abs(q.cell.x)>35).length>=6)base.beardCheeks=Math.max(80,base.beardCheeks??80)
    if(visible.filter(q=>Math.abs(q.cell.x)<20).length>=6)base.beardChin=100
  }
  const faceGroomPhoto={...base.faceGroomPhoto,[region]:field}
  delete faceGroomPhoto[region+'Sites']
  replaceStrandLengths(faceGroomPhoto,region)
  let best=state,end=start
  const density=lip?'beardMustacheDensity':'beardDensity'
  const value=Math.round(clamp(typical*145,35,92))
  // A dense short crop and a longer, finer style can have similar shade.
  // Compare both their local contrast and their mean rendered darkness.
  const diameter=base[region+'DiameterMm']??fidelityDefaults[region+'DiameterMm']
  const lengths=[[value,1],[value,lip?3:5],[95,lip?5:8],[95,lip?8:13],[40,.6],
    [95,lip?5:8,Math.min(.16,diameter+.018)],[95,lip?6:10,Math.min(.16,diameter+.01)]]
  for(const [amount,length,width=diameter] of lengths){
    await step('Checking '+region+' density and length…')
    const look={...base,faceGroomPhoto,[density]:amount,[region+'LengthMm']:length,
      [region+'DiameterMm']:Math.round(width*1000)/1000,[region+'Color']:pigment}
    const candidate={...state,look}
    const error=loss(await render(candidate))
    if(error<end){best=candidate;end=error}
  }
  if(!(end<.96*start))return
  return {state:best,info:{start,end,lighting,samples}}
}

// Trials run independently so a rejected layer cannot affect another. Only
// freeze inherited upper lip values when the artist accepts the beard alone.
export function selectedHair(base,layers,selected){
  const brows=selected.has('brow')?layers.brow.state:base
  let look={...brows.look}
  if(selected.has('beard')&&!selected.has('mustache'))look=preserveMustache(look)
  for(const region of ['beard','mustache']){
    if(!selected.has(region))continue
    const source=layers[region].state.look
    const density=region==='mustache'?'beardMustacheDensity':'beardDensity'
    for(const key of [density,region+'LengthMm',region+'DiameterMm',region+'Color'])look[key]=source[key]
    if(region==='mustache')look.mustacheLinked=false
    else for(const key of ['beardCheeks','beardChin'])if(source[key]!=null)look[key]=source[key]
    look.faceGroomPhoto={...look.faceGroomPhoto,[region]:source.faceGroomPhoto[region]}
    delete look.faceGroomPhoto[region+'Sites']
    replaceStrandLengths(look.faceGroomPhoto,region)
  }
  return {...base,look,head:brows.head}
}
