import {linearY} from '../render-lab/fit.mjs'
import {logDelta} from './analysis.mjs'
import {readHit} from './projection.mjs'
import {tissue} from './color-rays.mjs'

const reasons=['unlit','shadow','specular','scatter','alignment','hair','unknown']

// Keep every reliable pixel in the denominator. Separately quantify all
// changes outside the fit, including the projection to a screened camera.
export function auditSurface(mesh,v,source,targets,before,after){
  const hit={},row={},regions={},selected=new Set(targets.map(p=>p.i))
  const collect=(table,name,a,b,d,energy)=>{
    const q=table[name]??={pixels:0,better:0,worse:0,before:0,after:0,brightness:0,maxByte:0,large:0}
    q.pixels++;q.before+=a;q.after+=b;q.brightness+=energy
    q.maxByte=Math.max(q.maxByte,d)
    if(d>2)q.large++
    if(b<a-.005)q.better++
    if(b>a+.005)q.worse++
  }
  const {ray,ids}=source
  for(let i=0;i<ray.triangle.length;i++){
    const j=4*i
    if(!readHit(mesh,ray,i,hit)||!hit.region||v.photo[j+3]!==255)continue
    const reliable=!v.exclude[i]&&v.confidence[i]>=128
    const d=Math.max(Math.abs(before[j]-after[j]),Math.abs(before[j+1]-after[j+1]),Math.abs(before[j+2]-after[j+2]))
    if(!d&&!reliable)continue
    const a=Math.hypot(...logDelta(v.photo,before,j).slice(1)),b=Math.hypot(...logDelta(v.photo,after,j).slice(1))
    const energy=Math.abs(linearY(before,i)-linearY(after,i))
    if(reliable)collect(row,'allReliable',a,b,d,energy)
    if(!d)continue
    const lip=hit.rim>.25&&hit.exterior>.58&&Math.abs(hit.band)<1
    const region=lip?(hit.band>0?'upper lip':'lower lip'):hit.region
    const table=regions[region]??={}
    const state=selected.has(i)?'selected':ids[i]>=0?'eligible':reliable?'otherReliable':'screened'
    for(const dest of [table,row]){
      collect(dest,'changed',a,b,d,energy)
      if(reliable)collect(dest,'changedReliable',a,b,d,energy)
      collect(dest,state,a,b,d,energy)
      if(!lip&&!tissue(hit))collect(dest,'outsideSkin',a,b,d,energy)
    }
    if(!reliable)for(let bit=0;bit<7;bit++)if(v.exclude[i]&(1<<bit))
      collect(table,reasons[bit],a,b,d,energy)
  }
  for(const table of [row,...Object.values(regions)])for(const q of Object.values(table)){
    q.before/=q.pixels;q.after/=q.pixels;q.brightness/=q.pixels
    q.gain=q.before-q.after
  }
  return {...row,regions,pass:row.allReliable?.gain>0&&row.changedReliable?.gain>0}
}
