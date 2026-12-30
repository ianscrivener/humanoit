// Private working directory with a verified project copy and a reviewed trace.
import {form} from './form.mjs'
import {checkTrace,writeCandidate} from './io.mjs'
import fs from 'node:fs'
import {h,data,head,p,pose,field} from './init.mjs'
import {pt,loops} from './paths.mjs'
import {sliders,adjusted,protectedPoints,displaced,motionGuard} from '../../../src/precision/solve/parameters.js'
import {step,folded} from '../../../src/precision/solve/step.js'
import {sweep} from '../../../src/precision/solve/expression-sweep.js'
const read=f=>JSON.parse(fs.readFileSync(f+'.json'))
const mean=(a,b)=>a.map((x,i)=>(x+b[i])/2)
const raw=read('target'), grid=read('grid')
checkTrace(raw,grid)
for(const name of ['result.json','candidate.humanoit'])if(fs.existsSync(name))throw Error('Use a fresh study directory')
const corners=[12074,6135], [l,r]=corners.map(i=>pt(p,i)),mid=mean(l,r),orig=mean(raw[0][0],raw[0].at(-1)),w=r[0]-l[0],N=raw[0].length-1,scale=w/N
const trace=raw.map(a=>a.map(v=>v.map((t,i)=>mid[i]+(t-orig[i])*scale)))
function ix(x){return Math.max(0,Math.min(N-1e-5,(x-l[0])/scale))}
const interp=(a,t)=>a[Math.floor(t)]*(1-t%1)+a[Math.floor(t)+1]*(t%1)
const native=q=>loops.map(a=>a.map(i=>pt(q,i)))
function at(line,x){
 let j=1
 while(j<line.length-1&&line[j][0]<x)j++
 const a=line[j-1],b=line[j],t=Math.min(1,Math.max(0,(x-a[0])/(b[0]-a[0])))
 return a.map((v,k)=>v+(b[k]-v)*t)
}
const samples=Array.from({length:49},(_,i)=>l[0]+w*(i+1)/50)
const target=samples.map(x=>trace.map(t=>at(t,x)))
const base=native(p)
const skin=[]
for(let i=0;i<24049;i++){
 const [x,y,z]=pt(p,i)
 if(field[3*i+2]<.93||field[3*i]<.4||Math.abs(x-mid[0])>w*.4)continue
 const [a,b,c,d]=base.map(line=>at(line,x)[1]),m=(b+c)/2
 const u=(m-y)/(y>m?a-m:m-d)
 if(Math.abs(u)<.12||Math.abs(u)>.96||z<at(base[1],x)[2])continue
 skin.push([i,u<0?0:3])
}
const evaluateForm=form({mid,w,trace,grid,scale,orig,at,interp})
function measure(q,stats=false){
 const paths=native(q),out=[],e=[[],[],[]],f=[[],[],[]]
 samples.forEach((x,j)=>{
 const [a,b,c,d]=paths.map(t=>at(t,x)),rows=[a,mean(b,c),d]
 for(let k=0;k<3;k++){
  const dy=rows[k][1]-target[j][k][1],dz=rows[k][2]-target[j][k][2]
  e[k].push(dy);f[k].push(dz)
  out.push(dy*(k===1?1.35:1),dz*(k===1?.24:.62))
 }
 for(const k of [1,2])out.push((b[k]-c[k]-at(base[1],x)[k]+at(base[2],x)[k])*(k===1?1.8:.36))
 })
 for(const i of corners)pt(q,i).forEach((v,k)=>out.push((v-pt(p,i)[k])*9))
 const surface=[]
 for(const [i,side] of skin){
  const [x,y,z]=pt(q,i),xx=ix(x)
  const m=(at(paths[1],x)[1]+at(paths[2],x)[1])/2
  const t=20+20*Math.max(-1,Math.min(1,(m-y)/Math.max(.5,Math.abs(at(paths[side],x)[1]-m))))
  const a=Math.min(39,Math.floor(t)),z0=interp(grid[a],xx),z1=interp(grid[a+1],xx)
  const dz=z-mid[2]-(z0+(t-a)*(z1-z0)-orig[2])*scale
  out.push(.30*dz);surface.push(dz)
 }
 const shape=evaluateForm(q,paths,out)
 const rms=v=>Math.sqrt(v.reduce((s,x)=>s+x*x,0)/v.length)
 if(stats)return {...shape,y:e.map(rms),z:f.map(rms),front:rms(e.flat()),depth:rms(f.flat()),surface:rms(surface),corners:corners.map(i=>Math.hypot(...pt(q,i).map((x,k)=>x-pt(p,i)[k])))}
 return Float64Array.from(out)
}
const safe=motionGuard(h,data,head,true),pins=protectedPoints(h,head)
function valid(hh,q){return !folded(data.triangles,p,q)&&!pins.some(i=>displaced(p,q,i))&&safe(hh)}
const params=sliders(head).filter(c=>['Lips','Mouth'].includes(c.region)&&!['mouthDepth','mouthWidth','mouthHeight','philtrum','cornerSpan','lipSpan'].includes(c.key))
const score=a=>a.reduce((s,x)=>s+x*x,0)
function optimize(build,params,n,eps,reg){
 let x=new Float64Array(params.length),b=build(x),res=measure(pose(b))
 const cost=(x,res)=>score(res)+reg*score(x)
 for(let it=0;it<n;it++){
  const cols=params.map((param,i)=>{
    const t=x.slice(),d=t[i]+eps>param.hi?-eps:eps;t[i]+=d
    return measure(pose(build(t))).map((v,j)=>(v-res[j])/d)
  })
  const d=step(cols,res.map(v=>-v),x,params,reg)
  let improved=false
  for(let k=1;k>=1/64;k/=2){
   const next=x.map((v,i)=>v+k*d[i]),hh=build(next),q=pose(hh).slice(),nr=measure(q)
   if(cost(next,nr)<cost(x,res)-.001&&valid(hh,q)){
    x=next;b=hh;res=nr;improved=true;console.log(it,k,score(res).toFixed(3));break
   }
  }
  if(!improved)break
 }
 return b
}
console.log('start',skin.length,measure(p,true))
let b=optimize(x=>adjusted(head,params,x),params,18,1,.00038)
console.log('sliders',measure(pose(b),true))

// refinement
const coarse=b
const anchors=[]
for(let j of [0,1,3]){
  let l=loops[j],c=l.length>>1
  for(let k=0;k<c;k+=2){
    let id=l[c+k]
    if(Math.abs(pt(p,id)[0]-mid[0])>.46*w)continue
    const group=k?[id,l[c-k]]:[id]
    if(!group.some(i=>Object.hasOwn(head.precision.points,i)))anchors.push(group)
  }
}
// Interior handles are selected from the initial lip surface in normalized
// coordinates, mirrored in fixed topology, without per-person landmarks.
const used=new Set([...anchors.flat(),...Object.keys(head.precision.points).map(Number)])
for(const side of [0,3])for(const frac of [.36,.72])for(let j=0;j<=3;j++){
 const tx=mid[0]+j*w/10
 const ty=at(base[side],tx)[1]*frac+(1-frac)*at(base[side?2:1],tx)[1]
 const candidates=skin.filter(([i,k])=>side===k&&!used.has(i)&&pt(p,i)[0]>=mid[0]-.15)
 const cost=([i])=>{const [x,y]=pt(p,i);return (x-tx)**2+(y-ty)**2}
 const best=candidates.sort((a,b)=>cost(a)-cost(b))[0]
 if(!best||cost(best)>(w*.04)**2)continue
 const id=best[0],group=[...new Set([id,h.mirrorVertex(id)])]
 if(group.some(i=>used.has(i)))continue
 group.forEach(i=>used.add(i))
 anchors.push(group)
}
const prec=anchors.flatMap(group=>[1,2].map(axis=>({axis,group,lo:-28,hi:28})))
const offsets=Object.fromEntries(anchors.flat().map(i=>[i,h.precisionOffset(head.precision,i)]))
function build(x){
 const points={...coarse.precision.points}
 for(let [key,v] of Object.entries(offsets))points[key]=[...v,w*.3]
 prec.forEach(({axis,group},j)=>group.forEach(i=>{points[i][axis]+=x[j]*.05}))
 return {...coarse,precision:{...coarse.precision,points}}
}
if(Object.keys(build(new Float64Array(prec.length)).precision.points).length>256)throw Error('Precision capacity')
b=optimize(build,prec,10,1,.00035)
const q=pose(b).slice()
const checks=sweep(data.triangles,x=>h.apply({positions:data.anchor},x).head.anchor,head,b)
console.log('final',measure(q,true),'valid',valid(b,q),checks.flags.length,checks.worst)
if(!measure(q).every(Number.isFinite)||!valid(b,q)||checks.flags.length)throw Error('Unsafe fit')
writeCandidate({head:b,trace,before:base,after:native(q),stats:[measure(p,true),measure(q,true)],checks})
