import {readHit} from '../skin-transfer/projection.mjs'
import {clamp,gradients} from './alignment.mjs'
import {linearY,zone} from './fit.mjs'

export const reasons={unlit:1,shadow:2,specular:4,scatter:8,alignment:16,hair:32,unknown:64}
const gap=(p,q,i)=>Math.max(Math.abs(p[i]-q[i]),Math.abs(p[i+1]-q[i+1]),Math.abs(p[i+2]-q[i+2]))
const outside=/^(Crown|Back|Neck|Throat|Under chin|Eyes|Lip seam|.* ear)$/

// Any questionable high-resolution ray vetoes its training pixel.
export function trainingRisk(mask,source,grid){
  if(!mask)return
  if(mask.length!==source.width*source.height)throw Error('Camera risk must match the measured grid')
  const out=new Uint8Array(grid.width*grid.height)
  for(let i=0;i<mask.length;i++)if(mask[i]){
    const x=Math.floor((i%source.width)*grid.width/source.width)
    const y=Math.floor(Math.floor(i/source.width)*grid.height/source.height)
    out[x+y*grid.width]=1
  }
  return out
}

// Rerender probes are compared at one fixed ray. Screening uses linear
// radiance, including the shader's scattering energy (displayed at 4x).
// Independent flags are retained when more than one effect is plausible.
export function classify({value,dark,shadow,reflection,scatter,oblique,edge,alignment,hair,relight,unknown}){
  let flags=0
  if(dark||value<.02)flags|=1
  if(shadow>.008||shadow>.03*value)flags|=2
  if(reflection>.024||reflection>.06*value)flags|=4
  if(scatter>.004||scatter>.017*value)flags|=8
  if(oblique||edge||alignment)flags|=16
  if(hair)flags|=32
  if(unknown||relight>.32)flags|=64
  return flags
}

export function confidenceMap({mesh,ray,photo,render,bare,noShadow,noScatter,scatter,specular,relights,alignment,
  alignmentRisk,spanMm=380,possible={}}){
  const {width:w,height:h}=ray,n=w*h
  const confidence=new Uint8Array(n),exclude=new Uint8Array(n).fill(reasons.unknown)
  const refGrad=gradients(photo,w,h),litGrad=gradients(render,w,h)
  const report={surface:0,reliable:0,anchors:0,anchorSupport:0,shadowResponse:0,scatterResponse:0,
    specularResponse:0,relightResponse:0,excluded:Object.fromEntries(Object.keys(reasons).map(k=>[k,0]))}
  if(alignmentRisk&&alignmentRisk.length!==n)throw Error('Camera risk must match the measured grid')
  const hit={},r=Math.max(1,Math.round(h/spanMm))
  const weak=alignment.matches.filter(p=>p.errorMm>1.5).map(p=>({
    x:p.x*w,y:p.y*h,r2:((Math.min(6,p.errorMm)+4)*h/spanMm)**2
  }))
  for(const p of alignment.uncertain??[])weak.push({x:p.x*w,y:p.y*h,r2:(12*h/spanMm)**2})
  for(let i=w*r;i<n-w*r;i++){
    if(!readHit(mesh,ray,i,hit)||!hit.region||outside.test(hit.region))continue
    report.surface++
    const x=i%w,y=(i/w)|0,j=4*i,depth=ray.depth[i]
    const value=linearY(render,i),target=linearY(photo,i)
    const shadow=Math.max(Math.abs(linearY(noShadow,i)-value),
      possible.shadow?Math.abs(linearY(noShadow,i)-linearY(possible.shadow,i)):0)
    const reflection=Math.max(linearY(specular,i),possible.reflection?linearY(possible.reflection,i):0)
    const energy=Math.max(linearY(scatter,i)/4,Math.abs(linearY(noScatter,i)-value),
      possible.scatter?Math.abs(linearY(noScatter,i)-linearY(possible.scatter,i)):0)
    const relight=Math.max(...relights.map(p=>Math.abs(linearY(p,i)-value)))
    const hair=gap(render,bare,j)>5
    const highGradient=Math.max(refGrad[i],litGrad[i])>18
    const mismatch=weak.some(p=>(p.x-x)**2+(p.y-y)**2<p.r2)
    const edge=x<r||x>=w-r||[i-r,i+r,i-w*r,i+w*r].some(a=>Math.abs(ray.depth[a]-depth)>4)
    const flags=classify({value,shadow,reflection,scatter:energy,relight,edge,hair,
      alignment:alignmentRisk?.[i]||mismatch||highGradient&&alignment.medianMm>.85,
      dark:target<.018||photo[j+3]<250||render[j+3]<250,oblique:hit.facing<.29,
      unknown:Math.abs(Math.log2((value+.004)/(target+.004)))>1.15})
    exclude[i]=flags
    // A broad diffuse change under the offset lamps is a warning, even
    // when a dedicated shadow or reflection pass shows no large jump.
    const quality=clamp(hit.facing/.65,0,1)*clamp(1.14-relight*2,0,1)*
      clamp(1.12-(alignment.medianMm??4)*.16,0,1)*(highGradient?.7:1)
    confidence[i]=Math.round(quality*255)
    if(!flags&&confidence[i]>=128)report.reliable++
    if(!hair&&zone(hit)){
      report.anchors++
      if(!flags&&confidence[i]>=128)report.anchorSupport++
    }
    if(!hair&&!edge&&hit.facing>.36){
      if(Math.abs(linearY(noShadow,i)-value)>.002)report.shadowResponse++
      if(Math.max(linearY(scatter,i)/4,Math.abs(linearY(noScatter,i)-value))>.0005)report.scatterResponse++
      if(linearY(specular,i)>.002)report.specularResponse++
      if(relight>.02)report.relightResponse++
    }
    for(const key in reasons)if(flags&reasons[key])report.excluded[key]++
  }
  return {confidence,exclude,report}
}

export function gates({geometryApproved,alignment,lighting,parity,views,settings}){
  const aligned=alignment.length===2&&alignment.every(a=>a.accepted===true)
  const result={
    geometry:geometryApproved===true,
    alignment:aligned,
    lighting:aligned&&lighting.accepted===true&&views.length===2&&views.every(v=>v.surface>0&&v.relightResponse>=.08*v.surface),
    shadow:settings.keyShadow>0&&views.some(v=>v.shadowResponse>=50),
    shader:parity.length===2&&parity.every(v=>v.meanByte<=.35&&v.changedFraction<=.005),
    sss:settings.scatter>0&&views.every(v=>v.scatterResponse>=50),
    materials:views.length===2&&views.every(v=>v.surface>2000&&v.specularResponse>=50&&
      v.anchorSupport>=Math.max(100,v.anchors*.1)&&v.reliable>=v.surface*.04)
  }
  return {gates:result,ready:Object.values(result).every(Boolean)}
}

export function parityStats(actual,reference){
  if(actual.length!==reference.length||!actual.length)throw Error('Mismatched calibration control dimensions')
  let sum=0,n=0,maxByte=0
  for(let j=0;j<actual.length;j+=4){
    const v=gap(actual,reference,j)
    sum+=v
    maxByte=Math.max(maxByte,v)
    if(v>3)n++
  }
  return {meanByte:sum*4/actual.length,maxByte,changedFraction:n*4/actual.length}
}
