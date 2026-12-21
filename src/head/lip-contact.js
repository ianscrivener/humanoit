import {lipSeam} from '../lips/seam.js'
import {dentalEnvelope} from './dental-envelope.js'

const cache=new WeakMap()
const unit=x=>Number.isFinite(x)?Math.max(0,Math.min(1,x)):0
const smooth=x=>{const t=unit(x);return t*t*(3-2*t)}
const radius=.017

// Spread contact along the connected lip, never straight through the gap
// to the opposite wall. Cache this short-range surface solve on the template,
// independent of identity, so moving the jaw cannot swap the two lips.
function buildPatch(anchor,mirror,triangles){
  const arcs=lipSeam.map(path=>[...path.slice(1).reverse().map(i=>mirror[i]),...path])
  if(arcs.some(path=>path.some(i=>!Number.isInteger(i)||i<0||i>=anchor.length/3)))return
  const graph=new Map()
  function link(i,j){
    if(Math.abs(anchor[3*i])>.045||Math.abs(anchor[3*i+1]-1.536)>.026||anchor[3*i+2]<.084)return
    if(!graph.has(i))graph.set(i,new Map())
    const length=Math.hypot(anchor[3*i]-anchor[3*j],anchor[3*i+1]-anchor[3*j+1],anchor[3*i+2]-anchor[3*j+2])
    graph.get(i).set(j,length)
  }
  for(let k=0;k<triangles.length;k+=3){
    for(let j=0;j<3;j++){
      const a=triangles[k+j],b=triangles[k+(j+1)%3]
      link(a,b);link(b,a)
    }
  }
  const vertices=new Map(),n=arcs[0].length
  for(const [sample,id] of arcs.flat().entries()){
    const distances=new Map([[id,0]]),queue=[id]
    for(let i=0;i<queue.length;i++){
      const a=queue[i],d=distances.get(a)
      for(const [b,length] of graph.get(a)??[]){
        const next=d+length
        if(next<radius&&next<(distances.get(b)??Infinity)){
          distances.set(b,next)
          queue.push(b)
        }
      }
    }
    for(const [v,d] of distances){
      if(!vertices.has(v))vertices.set(v,{i:3*v,dist:radius,total:0,links:[],samples:[],push:0})
      const point=vertices.get(v)
      // Inverse-distance interpolation pins the measured cutlines exactly.
      const w=Math.exp(-((d/.007)**2))/(d*d+1e-14)
      point.samples.push(sample,w)
      point.total+=w
      point.dist=Math.min(point.dist,d)
    }
  }
  for(const [v,point] of vertices){
    const {samples,i,dist}=point
    for(let k=1;k<samples.length;k+=2)samples[k]/=point.total
    point.weight=1-smooth((dist-.001)/.016)
    const x=anchor[i],depth=anchor[i+2]+21*x*x
    point.front=smooth((depth-.111)/.011)
    point.contact=point.front*point.weight
    point.side=smooth(.5+x/.016)
    point.roll=point.front*smooth(dist/.005)*(1-smooth((dist-.005)/.009))
    for(const [j,len] of graph.get(v)??[])if(vertices.has(j))point.links.push([vertices.get(j),len])
  }
  // The rolls meet at a steeper angle near the corners. Taper the
  // contact pressure to zero on the two shared corner vertices.
  const pressure=Float32Array.from(arcs[0],(id,j)=>id===arcs[1][j]?0:
    .0002+.00036*smooth((Math.abs(anchor[3*id])-.010)/.009))
  return {arcs,n,pressure,points:[...vertices.values()],contacts:[],scratch:{},
    dy:new Float32Array(2*n),dz:new Float32Array(2*n)}
}

// Apply once to a freshly skinned pose in anchor metres. The jaw can open
// further than the lips can reach. Bound the travel instead of collapsing
// a wide-open mouth or pulling the chin and teeth into a seal.
export function lipContact(anchor,mirror,p,performance,head,triangles){
  if(!mirror||!triangles?.length||!performance)return p
  // The raw rig has already brought the lips together. Close only the
  // remaining gap as a speech key approaches its full contact phase.
  const speech=smooth((unit(performance.together)-.72)/.28)
  const seal=Math.max(unit(performance.seal),speech),purse=unit(performance.purse),jaw=unit(performance.jawOpen)
  const left=unit(performance.smileL),right=unit(performance.smileR)
  const activity=unit(performance.mouthActivity??Math.max(left,right,seal,purse,jaw))
  if(!activity)return p
  const support=smooth(activity/.23)
  let patch=cache.get(anchor)
  if(!patch){
    patch=buildPatch(anchor,mirror,triangles)
    if(!patch)return p
    cache.set(anchor,patch)
  }
  const {arcs:[top,bottom],n,points,pressure,dy,dz}=patch
  const closing=smooth((seal-.5)*2)
  const reach=1-.78*smooth((jaw-.20)/.19)
  if(seal)for(let j=0;j<n;j++){
    const a=3*top[j],b=3*bottom[j]
    // The two cutlines have different edge counts. Allow slight pressure
    // between the wet rolls at full closure so a curved segment cannot
    // expose the teeth between paired samples. Release on wide jaw arcs.
    const compression=pressure[j]*closing
    const gap=Math.min(.010,Math.max(0,p[a+1]-p[b+1]+compression))*seal*reach
    dy[j]=-.4*gap
    dy[j+n]=.6*gap
    const bound=.00045
    const offset=Math.max(-bound,Math.min(bound,p[a+2]-p[b+2]))*seal*reach
    dz[j]=-.25*offset
    dz[j+n]=.75*offset
  }
  const surface=dentalEnvelope(head,patch.scratch)
  const contacts=patch.contacts
  contacts.length=0
  for(const point of points){
    const {i,weight,side,roll,samples,contact}=point
    let y=0,z=0
    if(seal)for(let k=0;k<samples.length;k+=2){
      y+=dy[samples[k]]*samples[k+1]
      z+=dz[samples[k]]*samples[k+1]
    }
    // Redistribute pressure to the two forward rolls. Lateral traction
    // flattens the stretched side of the smile without moving the seam.
    const stretch=right+(left-right)*side
    p[i+1]+=weight*y
    p[i+2]+=weight*z+roll*(.00047*seal+.00039*purse-.00034*stretch)
    const floor=p[i+2]-.0004
    const depth=contact?surface(p[i],p[i+1],floor)-floor:0
    point.push=support*contact*Math.max(0,Math.min(.003,depth))
    if(point.push>0)contacts.push(point)
  }
  // Limit the slope of a tooth impression, including on neighbouring
  // vertices that don't project onto a crown. Keep the outer boundary fixed.
  for(let k=0;k<contacts.length;k++){
    const {push,links}=contacts[k]
    for(const [next,length] of links){
      const d=Math.min(push-.29*length,.003*next.weight)
      if(d>next.push){next.push=d;contacts.push(next)}
    }
  }
  if(contacts.length)for(const point of points)p[point.i+2]+=point.push
  return p
}
