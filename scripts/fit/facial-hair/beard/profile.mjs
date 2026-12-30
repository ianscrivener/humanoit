// Independent diagnostic only. A line detector on a second camera cannot
// classify every pore, fold or hair and must never drive hidden roots.
import {checkPixels,clamp,distance,luminance,quantile,smooth} from './alignment.mjs'
import {blur,contrast,hairProbe} from './evidence.mjs'

const bands={chin:[152,377,400],jaw:[378,379,365],rearJaw:[397,288]}
const keys=Object.values(bands).flat()
const measure=(values,key)=>Object.fromEntries(Object.entries(values).map(([name,group])=>[name,key(group)]))

function background(image,scale){
  // Reject the apparent strand a silhouette edge can create. Check that
  // the margin is quiet enough to locate the first visible skin on a row.
  const {width:w,height:h,data,points:p}=image
  const span=Math.round(.1*scale)
  return y=>{
    const ref=[[],[],[]]
    for(let x=0;x<span;x++)for(let c=0;c<3;c++)ref[c].push(data[4*(y*w+x)+c])
    const med=ref.map(a=>quantile(a,.5))
    const noise=Math.max(...ref.map((a,i)=>quantile(a.map(v=>Math.abs(v-med[i])),.9)))
    if(noise>18||y<0||y>=h)return w
    const n=Math.ceil(.045*scale)
    let run=0
    for(let x=span;x<Math.min(w,p[397][0]);x++){
      const j=4*(y*w+x)
      const d=Math.max(Math.abs(data[j]-med[0]),Math.abs(data[j+1]-med[1]),Math.abs(data[j+2]-med[2]))
      run=d>Math.max(14,noise*3)?run+1:0
      if(run>=n)return x-n+1
    }
    return w
  }
}
function band(points,x,y,scale){
  let best=Infinity,index
  for(let i=0;i<keys.length-1;i++){
    const [a,b]=points[keys[i]],[c,d]=points[keys[i+1]]
    const dx=c-a,dy=d-b,t=clamp(((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1))
    const dist=Math.hypot(x-a-dx*t,y-b-dy*t)
    if(dist<best){best=dist;index=i+t}
  }
  const k=index<2.5?0:index<5.5?1:2
  return {zone:k,weight:smooth((.31-best/scale)/.13)}
}
export function profileEvidence(image){
  checkPixels(image)
  const {width:w,height:h,points:p}=image
  if(p[1][0]>=Math.min(p[61][0],p[291][0])||p[397][0]<=p[152][0])
    throw Error('Need a clear left profile with the nose pointing left.')
  const scale=distance(p[2],p[152])*.9,pad=Math.ceil(.1*scale)+4
  if(scale<70||scale>w/2)throw Error('Check the profile scale.')
  const x0=Math.max(pad,Math.floor(p[152][0]-.34*scale)),y0=Math.max(pad,Math.floor(p[288][1]-.34*scale))
  const width=Math.min(w-pad,Math.ceil(p[288][0]+.34*scale))-x0
  const height=Math.min(h-pad,Math.ceil(Math.max(...keys.map(k=>p[k][1]))+.34*scale))-y0
  if(width<=0||height<=0)throw Error('Incomplete profile jaw.')
  const edge=background(image,scale),probe=hairProbe(contrast(luminance(image)),w,scale)
  const raw=new Float32Array(width*height),weight=new Float32Array(raw.length),zone=new Uint8Array(raw.length)
  const checks=[],noise=[]
  for(const i of [425,411,427,436]){
    const [u,v]=p[i].map(Math.round),r=Math.round(.07*scale)
    for(let y=v-r;y<=v+r;y++)for(let x=u-r;x<=u+r;x++)
      if(x>=pad&&y>=pad&&x<w-pad&&y<h-pad)noise.push(probe(x,y))
  }
  const floor=Math.max(3,quantile(noise,.9))
  for(let j=0;j<height;j++){
    const y=y0+j,margin=edge(y)
    for(let i=0;i<width;i++){
      const x=x0+i,k=j*width+i
      if(x<=margin)continue
      const region=band(p,x,y,scale)
      const rear=smooth((.28-(x-p[397][0])/scale)/.2)
      const chin=smooth((distance([x,y],p[291])/scale-.19)/.2)
      weight[k]=region.weight*smooth(((x-margin)/scale-.02)/.05)*rear*chin
      if(!weight[k])continue
      zone[k]=region.zone
      raw[k]=probe(x,y)
      if(weight[k]>.75)checks.push(raw[k])
    }
  }
  if(checks.length<.05*scale*scale)throw Error('Profile is too occluded to check the jaw.')
  const peak=quantile(checks,.9)
  const high=Math.max(peak,2*floor)
  for(let i=0;i<raw.length;i++)raw[i]=smooth((raw[i]-.65*floor)/(high-.65*floor))
  const filtered=blur(raw,width,.02*scale)
  const support=new Uint8Array(w*h),confidence=new Uint8Array(w*h)
  const groups=Object.keys(bands).map(()=>({n:0,sum:0}))
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x,j=(y+y0)*w+x+x0
    if(!weight[i])continue
    support[j]=Math.round(255*filtered[i]*Math.sqrt(weight[i]))
    confidence[j]=Math.round(255*weight[i])
    if(weight[i]>.75){groups[zone[i]].n++;groups[zone[i]].sum+=filtered[i]}
  }
  const report={sourceSha256:image.sha256,width:w,height:h,
    use:'Independent left jaw check. Relative strand contrast includes other fine texture. Never use it directly as a density map.',
    origin:p[152],scalePx:scale,controlP90:floor,jawP90:peak,
    profileBand:Object.fromEntries(Object.keys(bands).map((name,k)=>{
      const {n,sum}=groups[k]
      return [name,{samples:n,mean:n?sum/n:null}]
    }))}
  return {support,confidence,report}
}

export function checkProfile(image,front,fit){
  const result=profileEvidence(image)
  result.report.frontBand=measure(bands,ids=>{
    const r=Math.round(.075*fit.report.registration.ipd)
    let n=0,sum=0,conf=0
    for(const id of ids){
      const [u,v]=front.points[id].map(Math.round)
      for(let y=v-r;y<=v+r;y++)for(let x=u-r;x<=u+r;x++){
        if(x<0||y<0||x>=front.width||y>=front.height)continue
        const i=y*front.width+x
        if(!fit.confidence[i])continue
        n++;sum+=fit.density[i];conf+=fit.confidence[i]
      }
    }
    return {samples:n,mean:n?sum/(255*n):null,confidence:n?conf/(255*n):null}
  })
  return result
}
