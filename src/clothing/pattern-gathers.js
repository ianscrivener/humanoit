import {clamp,normals,smooth} from '../math/mesh.js'
import {pleatAngle} from './pleat-physics.js'

// Cross-section in metres. Fit the profile to the actual surplus of cut
// cloth, then walk it at constant material speed. The pleat doubles back
// under its ridge. A soft gather has no return.
function profile(width,cut,pleat){
  const overlap=Math.min(.18*width,.25*(cut-width))
  const shape=pleat?[[0,0],[.65*width,1],[.65*width-overlap,0],[width,0]]:
    Array.from({length:33},(_,i)=>[i*width/32,.5-.5*Math.cos(Math.PI*i/16)])
  const arc=[0]
  function length(height){
    for(let k=1;k<shape.length;k++){
      const a=shape[k-1],b=shape[k]
      arc[k]=arc[k-1]+Math.hypot(b[0]-a[0],height*(b[1]-a[1]))
    }
    return arc.at(-1)
  }
  let lo=0,hi=cut/2
  for(let i=0;i<20;i++){
    const mid=(lo+hi)/2
    if(length(mid)<cut)lo=mid
    else hi=mid
  }
  const total=length(hi)
  return f=>{
    const d=total*f
    let i=1
    while(i<arc.length-1&&arc[i]<d)i++
    const t=(d-arc[i-1])/(arc[i]-arc[i-1]||1),a=shape[i-1],b=shape[i]
    return [a[0]+(b[0]-a[0])*t-width*f,hi*(a[1]+(b[1]-a[1])*t)]
  }
}

function segments(draft,chain,reach){
  const pad=reach*(1+1e-9)+1e-9
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity
  for(const k of chain){
    const q=draft[k]
    x0=Math.min(x0,q.x);y0=Math.min(y0,q.y);x1=Math.max(x1,q.x);y1=Math.max(y1,q.y)
  }
  x0-=pad;y0-=pad;x1+=pad;y1+=pad
  const size=Math.max(pad,1e-6)
  const nx=Math.max(1,Math.min(256,Math.ceil((x1-x0)/size))),ny=Math.max(1,Math.min(256,Math.ceil((y1-y0)/size)))
  const sx=nx/(x1-x0),sy=ny/(y1-y0)
  const cells=Array.from({length:nx*ny},()=>[])
  const column=x=>clamp(Math.floor((x-x0)*sx),0,nx-1),row=y=>clamp(Math.floor((y-y0)*sy),0,ny-1)
  for(let i=0;i<chain.length-1;i++){
    const a=draft[chain[i]],b=draft[chain[i+1]]
    const i0=column(Math.min(a.x,b.x)-pad),i1=column(Math.max(a.x,b.x)+pad)
    const j0=row(Math.min(a.y,b.y)-pad),j1=row(Math.max(a.y,b.y)+pad)
    for(let j=j0;j<=j1;j++)for(let k=i0;k<=i1;k++)cells[j*nx+k].push(i)
  }
  const none=[]
  return p=>p.x<x0||p.x>x1||p.y<y0||p.y>y1?none:cells[row(p.y)*nx+column(p.x)]
}

function nearest(p,draft,chain,reach,candidates){
  let best=reach*reach,index=-1,t=0
  for(const i of candidates(p)){
    const a=draft[chain[i]],b=draft[chain[i+1]]
    const u=b.x-a.x,v=b.y-a.y,x=p.x-a.x,y=p.y-a.y
    const f=clamp((x*u+y*v)/(u*u+v*v||1),0,1)
    const d=(x-u*f)**2+(y-v*f)**2
    if(d<best){best=d;index=i;t=f}
  }
  if(index>=0)return {index,t,mm:Math.sqrt(best)}
}

// NeDO takes its rest geometry from the welded first pose. Bring the
// longer edge exactly to the support, open the surplus into folds just
// below the stitching, and smoothly release it back into the free panel.
export function gatherSeams(mesh,draft,pairs,gathers){
  const {positions,indices,panelIds,rest2d}=mesh
  const neutral=positions.slice(),normal=normals(neutral,indices)
  const influence=new Float32Array(draft.length),press=new Float32Array(draft.length)
  const length=chain=>{
    let sum=0
    for(let i=1;i<chain.length;i++){
      const a=chain[i-1]*2,b=chain[i]*2
      sum+=Math.hypot(rest2d[a]-rest2d[b],rest2d[a+1]-rest2d[b+1])
    }
    return sum
  }
  for(const {ease,start,n} of gathers){
    const chain=side=>Array.from({length:n+1},(_,i)=>{
      const {edge,t}=pairs[start+i][side]
      return edge.marks.get(t)
    })
    const a=chain(ease.side==='a'?0:1),b=chain(ease.side==='a'?1:0)
    const panel=panelIds[a[0]],width=length(b)/ease.count,cut=length(a)/ease.count
    const shape=profile(width,Math.max(width,cut),ease.profile==='pleat')
    const rise=Math.min(ease.reach*.35,cut*350),candidates=segments(draft,a,ease.reach)
    for(let i=0;i<draft.length;i++){
      if(panelIds[i]!==panel)continue
      const hit=nearest(draft[i],draft,a,ease.reach,candidates)
      if(!hit)continue
      const {index:k,t,mm}=hit,weight=1-smooth(0,ease.reach,mm)
      // Nearby gathers can meet at a corner. Never add their displacements
      // together or move the corner twice.
      if(weight<=influence[i])continue
      influence[i]=weight
      const phase=(k+t)*ease.count/n
      const [run,lift]=shape(phase%1)
      const open=smooth(0,rise,mm)
      const j=b[k]*3,h=b[k+1]*3
      const span=Math.hypot(neutral[h]-neutral[j],neutral[h+1]-neutral[j+1],neutral[h+2]-neutral[j+2])
      for(let d=0;d<3;d++){
        const start=neutral[j+d]-neutral[3*a[k]+d],end=neutral[h+d]-neutral[3*a[k+1]+d]
        const tangent=(neutral[h+d]-neutral[j+d])/(span||1)
        positions[3*i+d]=neutral[3*i+d]+weight*(start+t*(end-start)+open*(lift*normal[3*i+d]+run*tangent))
      }
      press[i]=(ease.press??0)*.01*open*weight
    }
  }
  if(press.some(Boolean))mesh.gatherPress=press
}

// Each interior hinge has two wings. Map through the welded solver ids
// only after measuring its signed angle on the original panel.
export function addGatherFolds(mesh,map,folds){
  const {indices,positions,gatherPress:press}=mesh,edges=new Map()
  for(let i=0;i<indices.length;i+=3)for(let j=0;j<3;j++){
    const a=indices[i+j],b=indices[i+(j+1)%3],left=indices[i+(j+2)%3]
    const amount=(press[a]+press[b])*.5
    if(!amount)continue
    const right=edges.get(b*65536+a)
    if(right===undefined){edges.set(a*65536+b,left);continue}
    const ids=[map[left],map[right],map[a],map[b]]
    if(new Set(ids).size<4)continue
    const angle=pleatAngle(positions,left,right,a,b)
    if(Math.abs(angle)>.05)folds.push([...ids,clamp(angle,-2.86,2.86),amount])
  }
}
