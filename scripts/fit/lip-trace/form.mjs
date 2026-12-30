import {bands} from './mesh.mjs'
import {pt} from './paths.mjs'
import {data,p} from './init.mjs'
// Project the local face at constant heights. Keep adjacent skin available
// for unaligned initial guesses and detect skin overtaking a lip in profile.
export function form({mid,w,trace,grid,scale,orig,at,interp}){
 const active=new Set()
 for(let i=0;i<24049;i++){
  const [x,y,z]=pt(p,i)
  if(Math.abs(x-mid[0])<w*.64&&Math.abs(y-mid[1])<w*.45&&z>mid[2]-w*.2)active.add(i)
 }
 const edges=[]
 for(let j=0;j<data.triangles.length;j+=3){
  for(let k=0;k<3;k++){
   const a=data.triangles[j+k],b=data.triangles[j+(k+1)%3]
   if(active.has(a)&&active.has(b))edges.push([a,b])
  }
 }
 const N=grid[0].length-1,det=trace[1][Math.floor(N/2)][1]
 const gridZ=(g,i)=>mid[2]+(g[i]-orig[2])*scale
 function goal(y){
  let best=-Infinity
  for(let i=1;i<N;i++){
   const seam=trace[1][i][1],side=y>seam?0:2,b=trace[side][i][1],t=(y-seam)/(b-seam)
   if(t>=0&&t<=1){
    const u=20+(side-1)*20*t,j=Math.min(39,Math.floor(u))
    const z=gridZ(grid[j],i)+(u-j)*(gridZ(grid[j+1],i)-gridZ(grid[j],i))
    best=Math.max(best,z)
   }
  }
  if(!Number.isFinite(best))throw Error('Missing profile')
  return best
 }
 const limits=[trace[0][Math.floor(N/2)][1],trace[2][Math.floor(N/2)][1]]
 const rows=limits.map(b=>Array.from({length:54},(_,j)=>{const y=det+(b-det)*(.06+.9*j/53);return [y,goal(y)]}))
 function envelope(q,rows){
  const s=rows[1][0]-rows[0][0],out=Array(rows.length).fill(-Infinity)
  for(const [a,b] of edges){
   const start=(1000*q[a*3+1]-1602-rows[0][0])/s,end=(1000*q[b*3+1]-1602-rows[0][0])/s
   if(start>=end||start>out.length-1||end<0)continue
   for(let i=Math.max(0,Math.ceil(start));i<=end&&i<out.length;i++){
    const z=q[a*3+2]+(q[b*3+2]-q[a*3+2])*(i-start)/(end-start)
    out[i]=Math.max(out[i],z*1000-55)
   }
  }
  return out
 }
 // Signed turning angles at a fixed fraction of the height of each lip.
 // Take secants across multiple triangles to avoid faceting noise.
 const cuts=Array.from({length:15},(_,i)=>mid[0]+w*(i-7)/22)
 const fractions=[.1,.2,.3,.4,.5,.6,.7,.8,.9]
 function angles(z,dy){
  const slope=z.slice(2).map((v,i)=>Math.atan2(v-z[i],2*dy))
  return slope.slice(2).map((v,i)=>v-slope[i])
 }
 const refs=cuts.map(x=>[0,1].map(k=>{
  const ix=(x-trace[0][0][0])/scale
  const z=fractions.map(t=>(interp(grid[20+(k?1:-1)*Math.round(t*20)],ix)-orig[2])*scale+mid[2])
  return angles(z,.1*Math.abs(at(trace[2*k],x)[1]-at(trace[1],x)[1]))
 }))
 function turns(q,paths,k){
  const actual=cuts.map(x=>{
   const m=at(paths[1+k],x)[1],d=at(paths[k*3],x)[1]-m
   return {m,d,z:fractions.map(()=>-Infinity)}
  })
  const x0=cuts[0],step=cuts[1]-cuts[0]
  for(const face of bands[k]){
   const [a,b,c]=face
   const xa=q[3*a]*1000,xb=q[3*b]*1000,xc=q[3*c]*1000
   const min=Math.min(xa,xb,xc),max=Math.max(xa,xb,xc)
   for(let i=Math.max(0,Math.ceil((min-x0)/step));i<cuts.length&&cuts[i]<=max;i++){
    const x=cuts[i],{m,d,z}=actual[i]
    const ya=q[3*a+1]*1000-1602,yb=q[3*b+1]*1000-1602,yc=q[3*c+1]*1000-1602
    const denom=(yb-yc)*(xa-xc)+(xc-xb)*(ya-yc)
    if(Math.abs(denom)<1e-9)continue
    for(let j=0;j<fractions.length;j++){
     const y=m+fractions[j]*d
     const u=((yb-yc)*(x-xc)+(xc-xb)*(y-yc))/denom
     const v=((yc-ya)*(x-xc)+(xa-xc)*(y-yc))/denom
     if(u>=-1e-6&&v>=-1e-6&&u+v<=1.000001)
      z[j]=Math.max(z[j],1000*(u*q[a*3+2]+v*q[b*3+2]+(1-u-v)*q[c*3+2])-55)
    }
   }
  }
  return actual.flatMap(({z,d},i)=>{
   if(!z.every(Number.isFinite))throw Error('Incomplete section '+i+' '+k+' '+z.join(','))
   return angles(z,Math.abs(d)*.1).map((v,j)=>v-refs[i][k][j])
  })
 }
 const rms=v=>Math.sqrt(v.reduce((s,x)=>s+x*x,0)/v.length)
 function slope(y,z){
  let x=y.map(a=>a[0]),a=x.slice(10,44),b=z.slice(10,44),m=(a[0]+a.at(-1))/2
  return Math.atan(a.reduce((s,t,i)=>s+(m-t)*b[i],0)/a.reduce((s,t)=>s+(t-m)**2,0))*180/Math.PI
 }
 return (q,paths,out)=>{
  const profiles=rows.map(v=>envelope(q,v))
  const side=profiles.map((z,k)=>z.map((v,j)=>v-rows[k][j][1]))
  const bend=[turns(q,paths,0),turns(q,paths,1)]
  for(let k=0;k<2;k++){
   for(let i=0;i<side[k].length;i++){
    out.push(side[k][i]*1.35)
    if(i>=9)out.push(1.45*(side[k][i]-side[k][i-9]))
   }
   // Penalize slope drift through the middle of the visible side profile.
   const pred=slope(rows[k],profiles[k]),ref=slope(rows[k],rows[k].map(v=>v[1]))
   out.push((pred-ref)*.95)
   out.push(...bend[k].map(t=>t*2.2))
  }
  return {side:side.map(rms),bendDeg:bend.map(v=>rms(v)*180/Math.PI),lowerAngle:slope(rows[1],profiles[1]),targetAngle:slope(rows[1],rows[1].map(p=>p[1]))}
 }
}
