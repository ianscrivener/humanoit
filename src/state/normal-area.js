import {displacement,nearestSamples} from './normal-fit.js'

export const localLoads=16,extendedLoads=64

// For a local area vector A, a displacement u*f at the sample sites gives
//   A(p + u*f) - A(p) = u x sum_j f[j] * (p[next(j)] - p[prev(j)]).
// The quadratic term vanishes because all displacements are parallel.
// Recover the few contributing sites by simultaneous orthogonal matching
// pursuit over nearby material points. Each pivot fits all three axes.
const maxTerms=20
function response(ids,{fields,residual,basis,r,y},observed){
  const k=observed.length/3,m=Math.min(k,ids.length,maxTerms)
  residual.set(observed)
  y.fill(0)
  const pivots=[]
  let scale=0
  for(const value of observed)scale+=value*value
  if(!(scale>0))return
  for(let t=0;t<m;t++){
    let score=0,id
    for(const j of ids){
      let a=0,b=0,c=0
      for(let i=0;i<k;i++){
        const f=fields[j*k+i]
        a+=f*residual[3*i]
        b+=f*residual[3*i+1]
        c+=f*residual[3*i+2]
      }
      const s=a*a+b*b+c*c
      if(s>score){id=j;score=s}
    }
    if(id===undefined||pivots.includes(id))return
    pivots.push(id)
    const col=t*k
    basis.set(fields.subarray(id*k,id*k+k),col)
    for(let j=0;j<t;j++){
      let dot=0
      for(let i=0;i<k;i++)dot+=basis[j*k+i]*basis[col+i]
      r[j*m+t]=dot
      for(let i=0;i<k;i++)basis[col+i]-=dot*basis[j*k+i]
    }
    let sq=0
    for(let i=0;i<k;i++)sq+=basis[col+i]**2
    if(sq<1e-10)return
    const norm=r[t*m+t]=Math.sqrt(sq)
    for(let i=0;i<k;i++){
      const f=basis[col+i]/=norm
      for(let a=0;a<3;a++)y[3*t+a]+=f*residual[3*i+a]
    }
    let error=0
    for(let i=0;i<k;i++)for(let a=0;a<3;a++){
      const d=residual[3*i+a]-=basis[col+i]*y[3*t+a]
      error+=d*d
    }
    if(error>scale*1e-12)continue
    const out=[]
    for(let j=t;j>=0;j--){
      for(let a=0;a<3;a++){
        for(let l=j+1;l<=t;l++)y[3*j+a]-=r[j*m+l]*y[3*l+a]
        y[3*j+a]/=r[j*m+j]
      }
      const dx=y[3*j],dy=y[3*j+1],dz=y[3*j+2]
      if(dx*dx+dy*dy+dz*dz>scale*1e-12)out.push({id:pivots[j],x:dx,y:dy,z:dz})
    }
    return out
  }
}

// The measured moment at each contributing site is a chord in the bind.
// Resolve it geometrically and require one closed, consistently oriented fan.
function orient(points,observed){
  if(!observed||observed.length<3)return
  const ids=observed.map(p=>p.id)
  const next=new Map(),previous=new Map()
  for(const {id,x,y,z} of observed){
    let best=Infinity,from,to
    for(const a of ids)if(a!==id)for(const b of ids)if(b!==id&&a!==b){
      const d=(points[b*3]-points[a*3]-x)**2+(points[b*3+1]-points[a*3+1]-y)**2+
        (points[b*3+2]-points[a*3+2]-z)**2
      if(d<best){best=d;from=a;to=b}
    }
    if(best>1e-8*(x*x+y*y+z*z))return
    next.set(id,to)
    previous.set(id,from)
  }
  const row=[ids[0]]
  for(let k=0;k<row.length;k++){
    const a=row[k],b=next.get(a)
    if(previous.get(b)!==a)return
    if(b===row[0])return row.length===ids.length?row:null
    if(row.length===ids.length)return
    row.push(b)
  }
}

// Most material points have all their support among their nearest sixteen
// sites. Narrow gaps and closely folded features need more independent loads.
export function areaFitter(rest){
  const count=rest.length/3,local=nearestSamples(rest),cache=new Map()
  return (i,q)=>{
    const k=q.length/3
    let work=cache.get(k)
    if(!work){
      const fields=new Float64Array(count*k)
      for(let t=0;t<k;t++){
        const f=displacement(count,2+t)
        for(let j=0;j<count;j++)fields[j*k+t]=f[j]
      }
      work={fields,residual:new Float64Array(3*k),basis:new Float64Array(maxTerms*k),
        r:new Float64Array(maxTerms*maxTerms),y:new Float64Array(maxTerms*3)}
      cache.set(k,work)
    }
    for(const n of k===localLoads?[16]:[16,64,256,1024]){
      const near=local(rest,i*3,n,i)
      const row=orient(rest,response(near,work,q))
      if(row)return row
      if(n>=count-1)break
    }
  }
}

export function fitAreas({rest,strain,tests},count){
  if(!(tests instanceof Uint8Array)||tests.length!==count||tests.some(n=>n!==localLoads&&n!==extendedLoads)||
     !(strain instanceof Float32Array)||strain.length!==3*tests.reduce((n,x)=>n+x,0)||!strain.every(Number.isFinite))
    throw Error('Invalid normal strain measurements')
  const fit=areaFitter(rest),sizes=new Uint8Array(count),sites=[]
  for(let i=0,k=0;i<count;i++){
    const end=k+3*tests[i]
    const row=fit(i,strain.subarray(k,end))
    if(!row)throw Error('Unresolved normal response at '+i)
    sizes[i]=row.length
    sites.push(...row)
    k=end
  }
  return {sizes,neighbors:Uint16Array.from(sites)}
}
