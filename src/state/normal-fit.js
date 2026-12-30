import {transferFrames} from '../dna/geometry.js'

// Center the material samples on the fitted body. The private observation
// pass and the writer use the same frame even when the export is scaled.
export function centeredBind({vertexCount:n,originMesh:p}){
  if(!Number.isInteger(n)||n<3||n>65535||p?.length!==3*n||!p.every(Number.isFinite))
    throw Error('Invalid normal calibration surface')
  const center=[0,0,0]
  for(let i=0;i<p.length;i++)center[i%3]+=p[i]/n
  return Float64Array.from(p,(x,i)=>100*(x-center[i%3]))
}

// Independent, reproducible test displacements. No palette of vertex IDs or
// particular mesh size is required to generate the load cases.
export function displacement(n,seed){
  let state=Math.imul(seed+1,0x9e3779b9)
  const field=new Float64Array(n)
  for(let i=0;i<n;i++){
    state=state+0x6d2b79f5|0
    let x=Math.imul(state^state>>>15,state|1)
    x^=x+Math.imul(x^x>>>7,x|61)
    field[i]=((x^x>>>14)>>>0)/2147483648-1
  }
  return field
}

export function nearestSamples(p){
  function split(ids,axis){
    if(!ids.length)return null
    ids.sort((i,j)=>p[3*i+axis]-p[3*j+axis]||i-j)
    const mid=ids.length>>1,next=(axis+1)%3
    return {id:ids[mid],axis,low:split(ids.slice(0,mid),next),high:split(ids.slice(mid+1),next)}
  }
  const root=split(Array.from({length:p.length/3},(_,i)=>i),0)
  return (q,k,count,skip=-1)=>{
    const range=[],ids=[]
    let bound=Infinity
    function walk(node){
      if(!node)return
      const {id,axis,low,high}=node,i=id*3
      const d=q[k+axis]-p[i+axis]
      walk(d<0?low:high)
      if(d*d>bound)return
      if(id!==skip){
        const score=(p[i]-q[k])**2+(p[i+1]-q[k+1])**2+(p[i+2]-q[k+2])**2
        if(score<=bound){
          let at=range.length
          while(at&&(score<range[at-1]||score===range[at-1]&&id<ids[at-1])){
            if(at<count){range[at]=range[at-1];ids[at]=ids[at-1]}
            at--
          }
          if(at<count){range[at]=score;ids[at]=id}
          if(range.length===count)bound=range[count-1]
        }
      }
      walk(d<0?high:low)
    }
    walk(root)
    return ids
  }
}

function frame(p,a,b,c){
  a*=3;b*=3;c*=3
  const ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2]
  const vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2]
  const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx
  const l=Math.hypot(ux,uy,uz),s=Math.hypot(x,y,z)
  if(!(l>1e-10&&s>1e-12))return
  return [ux/l,uy/l,uz/l,(y*uz-z*uy)/(s*l),(z*ux-x*uz)/(s*l),(x*uy-y*ux)/(s*l),x/s,y/s,z/s]
}

// Uniform scaling doubles a material point's affine response and leaves
// its local offset fixed. Two independent loads give six equations to
// locate a triangle, including points on an edge or a different diagonal.
const searchCount=24
function fitTriangle(ids,fields,gram,loads,start,anchor,bind,rest,k){
  const n=ids.length
  const target=[],delta=[]
  for(let i=0;i<2;i++)for(let j=0;j<3;j++){
    const p=start+i*6+j
    target.push(loads[p+3]-loads[p])
    delta.push(2*loads[p]-loads[p+3])
  }
  const [first,second]=fields
  const columns=ids.map(id=>{
    const i=3*id
    return [first[i],first[i+1],first[i+2],second[i],second[i+1],second[i+2]]
  })
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3]+a[4]*b[4]+a[5]*b[5]
  const rhs=columns.map(c=>dot(c,target))
  // Search in order of increasing radius. Solve each three-column normal
  // equation, then test the held-out physical bind and local frame.
  for(let a=0;a<n;a++){
    for(let b=0;b<=a;b++)gram[a*n+b]=dot(columns[a],columns[b])
    for(let b=1;b<a;b++)for(let c=0;c<b;c++){
      const aa=gram[a*n+a],bb=gram[b*n+b],cc=gram[c*n+c]
      const ab=gram[a*n+b],ac=gram[a*n+c],bc=gram[b*n+c]
      const x=bb*cc-bc*bc,y=ac*bc-ab*cc,z=ab*bc-ac*bb
      const det=aa*x+ab*y+ac*z
      if(det<1e-12)continue
      const u=(rhs[a]*x+rhs[b]*y+rhs[c]*z)/det
      if(u<-.000001||u>1.000001)continue
      const t=ab*ac-aa*bc
      const v=(rhs[a]*y+rhs[b]*(aa*cc-ac*ac)+rhs[c]*t)/det
      const w=(rhs[a]*z+rhs[b]*t+rhs[c]*(aa*bb-ab*ab))/det
      if(v<-.000001||w<-.000001||Math.abs(u+v+w-1)>1e-6)continue
      if(target.some((r,l)=>Math.abs(r-u*columns[a][l]-v*columns[b][l]-w*columns[c][l])>1e-9))continue
      const weights=[u,v,w].map(Math.fround),points=[ids[a],ids[b],ids[c]]
      if([0,1,2].some(j=>Math.abs(anchor[k+j]-weights.reduce((s,f,h)=>s+f*bind[3*points[h]+j],0))>1e-7))continue
      for(let r=0;r<3;r++){
        const f=frame(fields[0],...points),g=frame(fields[1],...points),h=frame(bind,...points)
        if(f&&g&&h){
          const offsets=[0,3,6].map(j=>Math.fround(f[j]*delta[0]+f[j+1]*delta[1]+f[j+2]*delta[2]))
          const along=(q,j)=>q[j]*offsets[0]+q[j+3]*offsets[1]+q[j+6]*offsets[2]
          if([0,1,2].every(j=>Math.abs(along(g,j)-delta[3+j])<1e-10&&
              Math.abs(along(h,j)-(rest[k+j]-anchor[k+j]))<1e-9)){
            return {points,weights,offsets}
          }
        }
        points.push(points.shift())
        weights.push(weights.shift())
      }
    }
  }
  throw Error('Unresolved normal displacement response')
}

export function fitProjection(bind){
  const lookup=nearestSamples(bind),gram=new Float64Array(searchCount*searchCount)
  const fields=[displacement(bind.length,0),displacement(bind.length,1)]
  return ({rest,stretch,loads},count)=>{
    if(![rest,stretch,loads].every(v=>v instanceof Float64Array&&v.every(Number.isFinite))||
       rest.length!==count*3||stretch.length!==rest.length||loads.length%12||loads.length>count*12)
      throw Error('Invalid normal position measurements')
    const anchor=stretch.map((x,i)=>x-rest[i])
    const direct=new Uint16Array(count),points=[],weights=[],offsets=[]
    for(let i=0,k=0;i<count;i++,k+=3){
      if([0,1,2].every(j=>rest[k+j]===anchor[k+j])){
        const [id]=lookup(anchor,k,1)
        if([0,1,2].every(j=>anchor[k+j]===bind[id*3+j])){
          direct[i]=id+1
          continue
        }
      }
      if(points.length*4>=loads.length)throw Error('Missing normal load case')
      const row=fitTriangle(lookup(anchor,k,searchCount),fields,gram,loads,points.length*4,anchor,bind,rest,k)
      points.push(...row.points)
      weights.push(...row.weights)
      offsets.push(...row.offsets)
    }
    if(points.length*4!==loads.length)throw Error('Unexpected normal load case')
    return p=>{
      const fitted=transferFrames(points,weights,offsets,p),out=new Float32Array(count*3)
      for(let i=0,j=0;i<count;i++){
        const id=direct[i],from=id?p:fitted,start=id?3*(id-1):j
        for(let k=0;k<3;k++)out[3*i+k]=from[start+k]
        if(!id)j+=3
      }
      return out
    }
  }
}
