import {data,p} from './init.mjs'
import {loops,pt} from './paths.mjs'
const key=(a,b)=>Math.min(a,b)*25000+Math.max(a,b)
const faces=[],incident=new Map()
for(let j=0;j<data.triangles.length;j+=3){
 const f=Array.from(data.triangles.subarray(j,j+3))
 if(f.some(i=>i>=24049))continue
 for(let k=0;k<3;k++){
  const e=key(f[k],f[(k+1)%3])
  if(!incident.has(e))incident.set(e,[])
  incident.get(e).push(faces.length)
 }
 faces.push(f)
}
const adj=new Map()
for(const e of incident.keys()){
 const a=Math.floor(e/25000),b=e%25000
 for(const [u,v] of [[a,b],[b,a]]){
  if(!adj.has(u))adj.set(u,[])
  adj.get(u).push(v)
 }
}
const distance=(a,b)=>Math.hypot(...pt(p,a).map((t,i)=>t-pt(p,b)[i]))
function route(v,w,border){
 const todo=new Map([[v,0]]),seen=new Set(),prev=new Map()
 while(todo.size){
   const [i,d]=[...todo].sort((a,b)=>a[1]-b[1])[0]
   if(i===w)break
   seen.add(i);todo.delete(i)
   for(const j of adj.get(i)){
    let t=d+distance(i,j)
    if(!seen.has(j)&&t<(todo.get(j)??Infinity)){todo.set(j,t);prev.set(j,i)}
   }
 }
 for(let j=w;j!==v;j=prev.get(j)){
   if(!prev.has(j))throw Error('Open rim')
   border.add(key(j,prev.get(j)))
 }
}
function band(a,b,seed){
 let border=new Set()
 const path=[...loops[a],...loops[b].slice().reverse()]
 for(let j=0;j<path.length;j++){
   const v=path[j],w=path[(j+1)%path.length]
   if(v===w) continue
   route(v,w,border)
 }
 let ids=new Set([faces.findIndex(f=>f.includes(seed))])
 for(let i of ids){
   let f=faces[i]
   for(let k=0;k<3;k++){
    let e=key(f[k],f[(k+1)%3])
    if(!border.has(e))for(let n of incident.get(e))ids.add(n)
   }
 }
 if(!ids.size||ids.size>faces.length/4)throw Error('Cannot isolate the lip band')
 return [...ids].map(i=>faces[i])
}
export const bands=[band(0,1,2908),band(2,3,2881)]
