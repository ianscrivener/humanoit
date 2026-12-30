// Work in log ratios of linear intensities. A per-pixel exposure change
// cancels out. None of the measurements below can change lip luminance,
// paint a shadow or modify the mouth boundary.
import {Color} from 'three'

const Y=([r,g,b])=>.2126*r+.7152*g+.0722*b
const center=x=>{
  if(!x.length)return null
  const order=x.slice().sort((a,b)=>a-b)
  return .5*(order[(order.length-1)>>1]+order[order.length>>1])
}
const power=v=>Math.hypot(...v)
const encoded=Float64Array.from({length:256},(_,i)=>Math.max(.0003,i<=10?i/(255*12.92):((i/255+.055)/1.055)**2.4))
export function ratios(array,j){
  const g=encoded[array[j+1]]
  return [Math.log(encoded[array[j]]/g),Math.log(encoded[array[j+2]]/g)]
}
export const delta=(a,b)=>[a[0]-b[0],a[1]-b[1]]

export function tint(color,[red,blue]){
  if(!/^#[0-9a-f]{6}$/i.test(color)||![red,blue].every(Number.isFinite))throw Error('Invalid lip tint or chroma response')
  const src=new Color(color).toArray()
  const v=[src[0]*Math.exp(red),src[1],src[2]*Math.exp(blue)]
  const factor=Y(src)/Y(v)
  if(!Number.isFinite(factor)||v.some(x=>x*factor>1))throw Error('Tint outside the native color gamut')
  return '#'+new Color().fromArray(v.map(x=>x*factor)).getHexString()
}

// The sign comes from paired native probes, including skin underneath
// the vermilion. Downweight outliers relative to the median response.
export function estimate(rows){
  if(rows.length<24)return null
  const x=[0,0]
  for(let k=0;k<6;k++){
    let a=0,b=0,c=0,d=0,e=0
    for(const {goal:[u,v],red:[p,q],blue:[r,s]} of rows){
      const err=Math.hypot(u-p*x[0]-r*x[1],v-q*x[0]-s*x[1])
      const w=1/Math.max(1,err/.09)
      a+=w*(p*p+q*q);b+=w*(p*r+q*s);c+=w*(r*r+s*s)
      d+=w*(p*u+q*v);e+=w*(r*u+s*v)
    }
    const det=a*c-b*b
    if(!(det>.0004*rows.length**2))return null
    x[0]=(c*d-b*e)/det;x[1]=(a*e-b*d)/det
  }
  if(!x.every(Number.isFinite))return null
  const factor=Math.min(1,.32/Math.max(power(x),1e-10))
  return x.map(v=>factor*v)
}

export function band({rim,band,exterior,facing,x,region}){
  if(!region||region==='Lip seam'||rim<1.2||exterior<.78||facing<.37||
    Math.abs(x)>20||Math.abs(band)<.28||Math.abs(band)>.77)return -1
  return band>0?0:1
}

export function score(rows){
  if(!rows.length)return {count:0}
  const median=f=>center(rows.map(f))
  return {count:rows.length,before:median(s=>power(s.goal)),after:median(s=>power(s.err)),
    improved:rows.filter(s=>power(s.err)<power(s.goal)).length,
    bias:[0,1].map(c=>median(s=>s.goal[c])),exposureGapEV:median(s=>s.ev)}
}
