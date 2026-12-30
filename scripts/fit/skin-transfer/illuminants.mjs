import {logDelta} from './analysis.mjs'

// Perturb the native key using its luminance-preserving temperature control.
// All measurements use identical camera, pose, material and visibility.
// These alternatives are diagnostics, never a choice of transfer lighting.
export function illuminants(draw,settings,view){
  const rig=patch=>({...settings,...patch,...(settings.views&&{views:settings.views.map(v=>({...v,...patch}))})})
  const probes={coolKey:{keyWarmth:-25},warmKey:{keyWarmth:25},
    achromatic:{keyColor:'#ffffff',keyWarmth:0,fillColor:'#ffffff',rimColor:'#ffffff',ambientColor:'#ffffff'}}
  return Object.fromEntries(Object.entries(probes).map(([k,v])=>[k,draw(rig(v),view)]))
}

const median=a=>{
  a.sort((x,y)=>x-y)
  const m=a.length>>1
  return a.length%2?a[m]:.5*(a[m-1]+a[m])
}
const center=a=>[0,1].map(i=>median(a.map(r=>r[i])))
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const rms=(a,b=[0,0])=>Math.sqrt(a.reduce((s,r)=>s+distance(r,b)**2,0)/a.length)

// Hold out the *entire* target region. Compare a native illuminant and a
// per-camera constant log chromaticity offset learned from the other regions.
// Each observed 3 mm cell gets one vote, regardless of viewing angle.
export function confounds(samples,{photo,render},{lit,alternatives}){
  if(!alternatives)return
  const variants={...alternatives,measured:lit,original:render}
  const names=Object.keys(variants),cells=new Map(),out={}
  for(const p of samples){
    const j=4*p.i
    if(Object.values(variants).some(im=>im[j+3]<250||Math.min(im[j],im[j+1],im[j+2])<14||
      Math.max(im[j],im[j+1],im[j+2])>248))continue
    const key=[p.name,Math.floor(p.x/3),Math.floor(p.y/3)].join('/')
    if(!cells.has(key))cells.set(key,{name:p.name,rows:[]})
    cells.get(key).rows.push(j)
  }
  const groups=[...cells.values()].filter(c=>c.rows.length>=4)
  for(const g of groups)for(const k of names)g[k]=center(g.rows.map(j=>logDelta(photo,variants[k],j).slice(1)))
  for(const name of new Set(groups.map(c=>c.name))){
    const control=groups.filter(c=>c.name!==name),test=groups.filter(c=>c.name===name)
    if(control.length<12||test.length<4)continue
    const all=Object.fromEntries(names.map(k=>{
      const rows=test.map(s=>s[k])
      return [k,{ratios:center(rows),rms:rms(rows),controlRms:rms(control.map(s=>s[k]))}]
    }))
    const cast=center(control.map(s=>s.measured)),raw=test.map(s=>s.measured)
    const offset=center(raw).map((v,i)=>v-cast[i])
    const choice=names.filter(k=>k!=='original').sort((a,b)=>all[a].controlRms-all[b].controlRms)[0]
    out[name]={cells:test.length,controlCells:control.length,choice,all,
      cast:{training:cast,ratios:offset,rms:rms(raw,cast)},
      medianNormalShift:median(test.map(s=>distance(s.original,s.measured)))}
  }
  return out
}
