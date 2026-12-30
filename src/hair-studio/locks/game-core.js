// One closed density surface feeds the opaque interior at every game LOD.
// Sample the final cut fibers, including bends between the knots. Building
// this from a scalp ellipsoid would fill the part and lose long silhouettes.
import {MeshoptSimplifier as simplify} from 'meshoptimizer/meshopt_simplifier.module.js'
import {N} from '../curves.js'
import {MathUtils,Triangle,Vector3} from 'three'

export function volume({out,inner}){
  const lo=[Infinity,Infinity,Infinity],hi=lo.map(()=>-Infinity)
  for(let i=0;i<out.length;i++){
    const d=i%3
    lo[d]=Math.min(lo[d],out[i])
    hi[d]=Math.max(hi[d],out[i])
  }
  const extent=lo.map((x,i)=>hi[i]-x)
  const h=Math.max(.0035,Math.max(...extent)/96)
  const [w,b,d]=extent.map(x=>Math.ceil(x/h)+9)
  const origin=lo.map(x=>x-4*h),pitch=[1,w,w*b],size=w*b*d
  let data=new Float32Array(size),tmp=new Float32Array(size)
  for(let i=3;i<out.length;i+=3){
    if(i/3%N===0)continue
    const u=out[i]-out[i-3],v=out[i+1]-out[i-2],s=out[i+2]-out[i-1]
    const n=Math.max(1,Math.ceil(2*Math.hypot(u,v,s)/h))
    const station=(i/3%N)/(N-1)
    const y=out[i+1]
    const front=Math.max(0,Math.min(1,(1.55-y)/.09))*Math.max(0,Math.min(1,out[i+2]/.04))
    const cap=Math.max(0,Math.min(1,(y-1.647)/.033))
    const taper=Math.min(1,Math.max(0,(.97+.05*front-station)*4))
    const back=Math.max(0,Math.min(1,(.04-out[i+2])/.08))
    const ear=Math.max(0,1-Math.abs(y-1.59)/.07)*Math.max(0,1-Math.abs(out[i+2])/.08)
    const weight=(inner?.[Math.floor(i/(3*N))] ? .28 : 1)*taper*taper*(1+2.7*back+3*front+2.8*cap+2.8*ear)
    for(let j=0;j<n;j++){
      const t=(j+.5)/n
      const x=Math.round((out[i-3]+u*t-origin[0])/h)
      const y=Math.round((out[i-2]+v*t-origin[1])/h)
      const z=Math.round((out[i-1]+s*t-origin[2])/h)
      data[x+w*(y+b*z)]+=weight
    }
  }
  // Low-pass before contouring. Taking a density percentile keeps sparse
  // curls and dense crowns from getting the same absolute cutoff.
  for(const stride of pitch){
    for(let i=stride;i<size-stride;i++)tmp[i]=.25*(data[i-stride]+2*data[i]+data[i+stride])
    ;[tmp,data]=[data,tmp]
  }
  const occupied=data.filter(v=>v>0).sort()
  const threshold=Math.max(.08,.88*occupied[Math.floor(.753*occupied.length)])
  // Recover the lower curtain of shoulder-length hair independently
  // of the cutoff at the crown, temples and behind the ears.
  for(let i=0;i<size;i++){
    const y=origin[1]+h*(Math.floor(i/w)%b),z=origin[2]+h*Math.floor(i/(w*b))
    if(y<1.55&&z<0)data[i]*=1+2.3*Math.min(1,(1.55-y)/.12)*Math.min(1,-z/.065)
  }
  return {w,b,d,h,pitch,data,origin,threshold}
}

// Surface nets. One vertex per crossing cell, one quad per sign change.
function surface({w,b,d,h,pitch,data,origin,threshold}){
  const cells=new Uint32Array(data.length),xyz=[],triangles=[],ao=[]
  const corners=Array.from({length:8},(_,i)=>(i&1)+((i>>1)&1)*w+(i>>2)*w*b)
  const edgePairs=[]
  for(let j=0;j<8;j++)for(let a=0;a<3;a++)if(!(j&(1<<a)))edgePairs.push([j,j|(1<<a),a])
  for(let z=1;z<d-1;z++)for(let y=1;y<b-1;y++)for(let x=1;x<w-1;x++){
    const i=x+w*(y+b*z),inside=data[i]>=threshold
    let mask=0
    for(let j=0;j<8;j++)if(data[i+corners[j]]>=threshold)mask|=1<<j
    if(mask===0||mask===255)continue
    let u=0,v=0,r=0,m=0,peak=0
    for(const [a,c,axis] of edgePairs){
      if(((mask>>a)^(mask>>c))&1){
        const low=data[i+corners[a]],high=data[i+corners[c]]
        const t=Math.max(.01,Math.min(.99,(threshold-low)/(high-low)))
        u+=(a&1)+(axis===0?t:0)
        v+=((a>>1)&1)+(axis===1?t:0)
        r+=(a>>2)+(axis===2?t:0)
        peak=Math.max(peak,low,high)
        m++
      }
    }
    const k=cells[i]=xyz.length/3
    xyz.push(origin[0]+(x+u/m)*h,origin[1]+(y+v/m)*h,origin[2]+(z+r/m)*h)
    ao.push(1-.1*Math.min(1,peak/(threshold*5)))
    for(let a=0;a<3;a++){
      if(inside===(data[i+pitch[a]]>=threshold))continue
      const p=pitch[(a+1)%3],q=pitch[(a+2)%3]
      const l=cells[i-p],f=cells[i-p-q],g=cells[i-q]
      if(inside)triangles.push(k,l,f,k,f,g)
      else triangles.push(k,g,f,k,f,l)
    }
  }
  return {xyz:new Float32Array(xyz),indices:new Uint32Array(triangles),ao}
}

// Protect samples of the actual outer silhouette in a hemisphere of
// view directions. The interior and loose ends can then absorb most
// simplification error without flattening the crown.
function silhouette(xyz,budget){
  const locked=new Uint8Array(xyz.length/3)
  const n=Math.floor(.16*budget),goldenAngle=Math.PI*(3-Math.sqrt(5))
  for(let i=0;i<n;i++){
    const y=(i+.5)/n,a=i*goldenAngle
    const r=Math.sqrt(1-y*y),x=Math.sin(a)*r,z=Math.cos(a)*r
    let best=-Infinity,pick=-1
    for(let k=0;k<xyz.length;k+=3){
      if(xyz[k+1]<1.58)continue
      const h=x*xyz[k]+y*xyz[k+1]+z*xyz[k+2]
      if(h>best){best=h;pick=k/3}
    }
    if(pick>=0)locked[pick]=1
  }
  return locked
}

// Estimate the local outer radius of the fitted volume. A narrow
// angular filter smooths the support points without flattening their
// intervening arc. Exponential weights favor the outside of the shell.
function refitCrown(positions,xyz){
  const samples=[]
  for(let i=0;i<xyz.length;i+=3){
    const x=xyz[i],y=xyz[i+1]-1.61,z=xyz[i+2]-.01
    if(y<-.02)continue
    const r=Math.hypot(x,y,z)
    if(r>.001)samples.push(x/r,y/r,z/r,r,Math.exp(Math.min(r/.005,60)))
  }
  const count=samples.length/5,size=.125,cells=16,slots=new Uint32Array(count)
  const starts=new Uint32Array(cells**3+1),items=new Uint32Array(count)
  const bin=v=>Math.min(cells-1,Math.max(0,Math.floor((v+1)/size)))
  for(let j=0;j<count;j++){
    const k=5*j
    slots[j]=bin(samples[k])+cells*(bin(samples[k+1])+cells*bin(samples[k+2]))
    starts[slots[j]+1]++
  }
  for(let c=0;c<cells**3;c++)starts[c+1]+=starts[c]
  const fill=starts.slice(0,-1)
  for(let j=0;j<count;j++)items[fill[slots[j]]++]=j
  const mask=new Int32Array((count+31)>>5),reach=Math.sqrt(.2)*1.001+1e-6
  for(let i=0;i<positions.length;i+=3){
    const x=positions[i],y=positions[i+1]-1.61,z=positions[i+2]-.01
    const r=Math.hypot(x,y,z)
    if(y<0||r<.001)continue
    const ux=x/r,uy=y/r,uz=z/r
    let lo=mask.length,hi=-1
    for(let cz=bin(uz-reach),z1=bin(uz+reach);cz<=z1;cz++)for(let cy=bin(uy-reach),y1=bin(uy+reach);cy<=y1;cy++){
      const row=cells*(cy+cells*cz)
      for(let id=starts[row+bin(ux-reach)],end=starts[row+bin(ux+reach)+1];id<end;id++){
        const j=items[id],word=j>>5
        mask[word]|=1<<(j&31)
        if(word<lo)lo=word
        if(word>hi)hi=word
      }
    }
    let sum=0,mass=0
    for(let word=lo;word<=hi;word++){
      let bits=mask[word]
      if(!bits)continue
      mask[word]=0
      while(bits){
        const low=bits&-bits,j=5*((word<<5)|(31-Math.clz32(low)))
        bits^=low
        const cos=(x*samples[j]+y*samples[j+1]+z*samples[j+2])/r
        if(cos<.9)continue
        const w=samples[j+4]*(cos-.9)**2
        sum+=w*samples[j+3]
        mass+=w
      }
    }
    if(!mass)continue
    const error=sum/mass-r
    const gain=MathUtils.smoothstep(y,0,.065)*(1-MathUtils.smoothstep(error,.009,.022))
    const delta=gain*MathUtils.clamp(error,-.006,.007)/r
    positions[i]+=delta*x
    positions[i+1]+=delta*y
    positions[i+2]+=delta*z
  }
}

function reduceCore(fibers,stations,budget,source){
  const {xyz,indices,ao}=source
  // Measure compacted vertex count explicitly. Triangle budgets alone
  // cannot account for disconnected tufts.
  let height=.20
  for(let i=1;i<fibers.out.length;i+=3)height=Math.max(height,Math.PI*.055+1.63-fibers.out[i])
  const locked=silhouette(xyz,budget)
  let target=2*budget-8
  while(target>=4){
    const [tri]=simplify.simplifyWithAttributes(indices,xyz,3,new Float32Array(0),0,[],locked,target*3,1,['Prune'])
    if(!tri.length)break
    const [remap,count]=simplify.compactMesh(tri)
    if(count>budget){target=Math.floor(target*budget/count*.94);continue}
    const fixed=new Uint8Array(count)
    const positions=new Float32Array(count*3),shade=new Float32Array(count)
    const lockIds=new Uint16Array(count),knots=new Uint8Array(count)
    for(let i=0;i<remap.length;i++){
      const k=remap[i]
      if(k>=count)continue
      positions.set(xyz.subarray(3*i,3*i+3),3*k)
      fixed[k]=locked[i]
      shade[k]=ao[i]
      const station=stations.nearest(xyz[i*3],xyz[i*3+1],xyz[i*3+2])
      lockIds[k]=Math.floor(station/N)
      knots[k]=station%N
    }
    // Smooth the decimator's angular shoulder and crown edges before
    // unwrapping. A small reverse pass limits shrinkage on narrow locks.
    const sums=new Float32Array(positions.length),degree=new Uint16Array(count)
    for(const step of [.38,-.18,.34,-.16]){
      degree.fill(0);sums.fill(0)
      for(let j=0;j<tri.length;j++){
        const a=tri[j],b=tri[j%3===2?j-2:j+1]
        degree[a]++
        for(let d=0;d<3;d++)sums[3*a+d]+=positions[3*b+d]
      }
      for(let j=0;j<positions.length;j++){
        const i=Math.floor(j/3)
        positions[j]+=step*(fixed[i] ? .42 : 1)*(sums[j]/(degree[i]||1)-positions[j])
      }
    }
    refitCrown(positions,xyz)
    const core=unwrap({positions,indices:new Uint16Array(tri),lockIds,stations:knots,shade},height)
    if(core.lockIds.length>budget){
      target=Math.floor(target*budget/core.lockIds.length*.96)
      continue
    }
    core.streaks=source.streaks??=streaks(fibers,height,512)
    return core
  }
  throw Error('Unable to fit the hair volume to the game mesh budget.')
}

function nearestGrid(centers){
  const count=centers.length/3,lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  if(!count)return {nearest:()=>0}
  for(let i=0;i<centers.length;i++){
    const d=i%3
    if(centers[i]<lo[d])lo[d]=centers[i]
    if(centers[i]>hi[d])hi[d]=centers[i]
  }
  const extent=Math.max(1e-6,...hi.map((v,d)=>v-lo[d]))
  const size=Math.max(1e-6,extent/Math.max(1,Math.cbrt(count/2)))
  const dims=hi.map((v,d)=>Math.max(1,Math.floor((v-lo[d])/size)+1)),[nx,ny,nz]=dims
  const bin=(v,d)=>Math.min(dims[d]-1,Math.max(0,Math.floor((v-lo[d])/size)))
  const slots=new Uint32Array(count),starts=new Uint32Array(nx*ny*nz+1),items=new Uint32Array(count)
  for(let j=0;j<count;j++){
    slots[j]=bin(centers[3*j],0)+nx*(bin(centers[3*j+1],1)+ny*bin(centers[3*j+2],2))
    starts[slots[j]+1]++
  }
  for(let c=0;c<nx*ny*nz;c++)starts[c+1]+=starts[c]
  const fill=starts.slice(0,-1)
  for(let j=0;j<count;j++)items[fill[slots[j]]++]=j
  const rings=Math.max(nx,ny,nz)
  return {nearest(x,y,z){
    const cx=bin(x,0),cy=bin(y,1),cz=bin(z,2)
    let best=Infinity,station=0
    for(let r=0;r<=rings;r++){
      const bound=Math.max(0,(r-1)*size*(1-1e-9))
      if(best<bound*bound)break
      const visit=cell=>{
        for(let id=starts[cell];id<starts[cell+1];id++){
          const s=items[id],q=3*s
          const dist=(x-centers[q])**2+(y-centers[q+1])**2+(z-centers[q+2])**2
          if(dist<best||dist===best&&s<station){best=dist;station=s}
        }
      }
      for(let k=Math.max(0,cz-r);k<=Math.min(nz-1,cz+r);k++)for(let j=Math.max(0,cy-r);j<=Math.min(ny-1,cy+r);j++){
        const row=nx*(j+ny*k)
        if(Math.abs(k-cz)===r||Math.abs(j-cy)===r){
          for(let i=Math.max(0,cx-r);i<=Math.min(nx-1,cx+r);i++)visit(row+i)
        }else{
          if(cx-r>=0)visit(row+cx-r)
          if(cx+r<nx)visit(row+cx+r)
        }
      }
    }
    return station
  }}
}

// The upper cap unwraps by polar angle, and continues vertically below
// the ears. A simple vertical projection collapses streaks on the crown.
function mapPoint(positions,k,uv){
  const x=positions[k],y=positions[k+1]-1.61,z=positions[k+2]-.01
  // Below the jaw, front locks drape over the shoulders. Fade into
  // frontal projection before cylindrical coordinates go edge-on.
  const blend=Math.min(1,Math.max(0,(-.035-y)*13))*Math.min(1,Math.max(0,z*24))
  uv[0]=.5+Math.atan2(x,z)/(2*Math.PI)*(1-blend)+Math.max(-.45,Math.min(.45,.95*x))*blend
  // The back similarly flattens over the upper spine, at the U seam.
  const back=Math.min(1,Math.max(0,(-.085-y)*10))*Math.min(1,Math.max(0,-z*10))
  uv[0]+=(Number(x>=0)-1.27*x-uv[0])*back
  uv[1]=y>0?.11*Math.atan2(Math.hypot(x,z),y):Math.PI*.055-y
}

function unwrap(core,height){
  const {indices,positions}=core,uv=[],pair=[]
  for(let k=0;k<positions.length;k+=3){
    mapPoint(positions,k,pair)
    uv.push(pair[0],pair[1]/height)
  }
  // Only duplicate vertices touched by the back seam. Keep their normals
  // and skin weights identical on both sides.
  const dup=new Map(),source=Array.from(core.lockIds,(_,i)=>i)
  for(let k=0;k<indices.length;k+=3){
    const u=uv[2*indices[k]],v=uv[2*indices[k+1]],w=uv[2*indices[k+2]]
    if(Math.max(u,v,w)-Math.min(u,v,w)<=.5)continue
    for(let i=k;i<k+3;i++){
      const a=indices[i]
      if(uv[2*a]>=.5)continue
      if(!dup.has(a)){
        dup.set(a,source.length)
        source.push(a)
        uv.push(uv[2*a]+1,uv[2*a+1])
      }
      indices[i]=dup.get(a)
    }
  }
  const result={uv:new Float32Array(uv),indices,source}
  for(const key of ['positions','lockIds','stations','shade']){
    const array=core[key],n=key==='positions'?3:1
    result[key]=new array.constructor(source.length*n)
    for(let i=0;i<source.length;i++){
      const j=source[i]*n
      for(let k=0;k<n;k++)result[key][i*n+k]=array[j+k]
    }
  }
  return result
}

// Bake real strand streaks into the reduced opaque mesh. Keep broad
// channels of dark and light by modulating coherent groups of strands.
function streaks({out},height,size){
  const sum=new Float32Array(size*size),mass=new Float32Array(size*size)
  const alignment=new Float32Array(sum.length),twist=new Float32Array(sum.length)
  const a=[],b=[]
  let tone=0
  for(let i=0;i<out.length;i+=3){
    mapPoint(out,i,b)
    if(i%(3*N)===0){
      tone=Math.sin((out[i]+out[i+2]*.31)*760)*.38+Math.sin(i*115.31)
    }else{
      let du=b[0]-a[0]
      du-=Math.round(du)
      const dv=(b[1]-a[1])/height,steps=Math.ceil(size*Math.max(Math.abs(du),Math.abs(dv)))
      const norm=du*du+dv*dv||1
      const vx=(du*du-dv*dv)/norm,vy=2*du*dv/norm
      for(let j=0;j<steps;j++){
        const t=j/steps
        const u=(1+a[0]+du*t)*size,v=MathUtils.clamp((a[1]/height+dv*t)*size,0,size-1)
        const x=Math.floor(u),y=Math.min(size-2,Math.floor(v))
        // Bilinear splats keep projected fibers smooth over the crown.
        for(let n=0;n<4;n++){
          const p=(x+(n&1))%size+(y+(n>>1))*size
          const weight=(n&1?u-x:1+x-u)*(n&2?v-y:1+y-v)
          sum[p]+=weight*tone;mass[p]+=weight
          alignment[p]+=weight*vx;twist[p]+=weight*vy
        }
      }
    }
    a[0]=b[0];a[1]=b[1]
  }
  // Convolve the pigment along the fitted flow, in its own chart.
  // Averaging doubled angles keeps opposing strand directions aligned.
  let color=Float32Array.from(sum,(v,i)=>v/Math.sqrt(1+mass[i]))
  const dx=new Float32Array(sum.length),dy=new Float32Array(sum.length)
  for(let i=0;i<sum.length;i++){
    const angle=.5*Math.atan2(twist[i],alignment[i])
    dx[i]=Math.cos(angle)
    dy[i]=Math.sin(angle)
  }
  function sample(x,y){
    y=MathUtils.clamp(y,0,size-1)
    const u=Math.floor(x),v=Math.min(size-2,Math.floor(y)),s=x-u,t=y-v
    const a=(u+size)%size,b=(a+1)%size
    const base=v*size
    return (color[base+a]*(1-s)+color[base+b]*s)*(1-t)+
      (color[base+size+a]*(1-s)+color[base+size+b]*s)*t
  }
  for(const step of [1,2,4,6]){
    const next=new Float32Array(sum.length)
    for(let i=0;i<sum.length;i++){
      const x=i%size,y=Math.floor(i/size)
      const u=dx[i]*step,v=dy[i]*step
      next[i]=.5*color[i]+.25*(sample(x-u,y-v)+sample(x+u,y+v))
    }
    color=next
  }
  return Uint8ClampedArray.from(color,value=>227+27*value)
}

export async function gameCores(fibers,frames){
  if(!fibers.out.length||!fibers.out.every(Number.isFinite))throw Error('Missing or invalid fitted hair')
  await simplify.ready
  const source=surface(volume(fibers))
  const stations=nearestGrid(frames.centers)
  const near=reduceCore(fibers,stations,1100,source)
  const crowd=reduceCore(fibers,stations,500,source)
  return {near,mid:crowd,crowd}
}

// Find the frontal silhouette of the scalp shell, in portrait space.
// For the few close-fitting fringe strips this is a better depth target
// than the centre of a bundle, which can be buried inside the shell.
export function frameFringe(cards,{positions:p,indices}){
  for(const {first,count,columns} of cards.cards){
    const xyz=cards.positions
    const end=(first+count-1)*3
    if(xyz[end+1]<1.55||xyz[end+2]<.035)continue
    for(let index=first+columns;index<first+count;index+=columns){
      const a=index*3,b=(index+columns-1)*3
      const x=(xyz[a]+xyz[b])*.5,y=(xyz[a+1]+xyz[b+1])*.5,z=(xyz[a+2]+xyz[b+2])*.5
      if(Math.abs(x)>.072||y<1.61||z<.055)continue
      let low=Infinity,front=0
      for(let i=0;i<indices.length;i++){
        const u=indices[i]*3,v=indices[i%3===2?i-2:i+1]*3
        if((p[u]<x)===(p[v]<x))continue
        const t=(x-p[u])/(p[v]-p[u])
        const py=p[u+1]*(1-t)+p[v+1]*t,pz=p[u+2]*(1-t)+p[v+2]*t
        if(py<1.6||pz<.055)continue
        low=Math.min(low,py)
        front=Math.max(front,pz)
      }
      if(!Number.isFinite(low))continue
      const weight=(1-MathUtils.smoothstep(Math.abs(y-low),.010,.036))*
        (1-MathUtils.smoothstep(Math.abs(x),.050,.070))*MathUtils.smoothstep(z,.056,.085)
      if(!weight)continue
      const dy=MathUtils.clamp(low-y-.002,-.013,.013)*weight
      const dz=MathUtils.clamp(front-z,0,.012)*weight
      for(let j=a;j<=b;j+=3){xyz[j+1]+=dy;xyz[j+2]+=dz}
    }
  }
}

// At mid distance the volume normally provides continuous coverage
// across the scalp. A loose lock can lie beyond it by several centimetres.
// Keep a connected patch of strips over those gaps, including neighbors.
export function midCoverage(cards,core){
  const {positions,indices}=core,points=[],gaps=[]
  const triangle=new Triangle(),nearest=new Vector3(),grid=triangleGrid(positions,indices,.028)
  for(const {first,count,columns} of cards.cards){
    for(let i=first;i<first+count;i+=columns){
      const p=new Vector3().fromArray(cards.positions,i*3)
        .lerp(nearest.fromArray(cards.positions,(i+columns-1)*3),.5)
      points.push({p,i,columns})
      if(p.y<1.53||p.y>1.69)continue
      let d2=Infinity
      for(const j of grid.near(p)){
        triangle.a.fromArray(positions,indices[j]*3)
        triangle.b.fromArray(positions,indices[j+1]*3)
        triangle.c.fromArray(positions,indices[j+2]*3)
        triangle.closestPointToPoint(p,nearest)
        d2=Math.min(d2,p.distanceToSquared(nearest))
        if(d2<=.022**2)break
      }
      if(d2>.022**2)gaps.push({p,strength:MathUtils.smoothstep(Math.sqrt(d2),.022,.028)})
    }
  }
  const coverage=new Float32Array(cards.positions.length/3),reach=.1151,buckets=new Map()
  const key=(x,y,z)=>x+','+y+','+z
  for(const gap of gaps){
    const id=key(...gap.p.toArray().map(v=>Math.floor(v/reach)))
    if(!buckets.has(id))buckets.set(id,[])
    buckets.get(id).push(gap)
  }
  for(const {p,i,columns} of points){
    let value=MathUtils.smoothstep(1.61-p.y,.035,.105)
    const x=Math.floor(p.x/reach),y=Math.floor(p.y/reach),z=Math.floor(p.z/reach)
    for(let a=x-1;a<=x+1;a++)for(let b=y-1;b<=y+1;b++)for(let c=z-1;c<=z+1;c++)for(const gap of buckets.get(key(a,b,c))??[]){
      const d=p.distanceTo(gap.p)
      value=Math.max(value,gap.strength*(1-MathUtils.smoothstep(d,.052,.115)))
    }
    coverage.fill(value,i,i+columns)
  }
  return coverage
}

function triangleGrid(positions,indices,size){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  for(let i=0;i<positions.length;i++){
    const d=i%3
    if(positions[i]<lo[d])lo[d]=positions[i]
    if(positions[i]>hi[d])hi[d]=positions[i]
  }
  if(!indices.length||!lo.every(Number.isFinite)||!hi.every(Number.isFinite))
    return {near:()=>Array.from({length:indices.length/3},(_,i)=>3*i)}
  const dims=hi.map((v,d)=>Math.max(1,Math.min(256,Math.floor((v-lo[d])/size)+1))),[nx,ny,nz]=dims
  const bin=(v,d)=>Math.min(dims[d]-1,Math.max(0,Math.floor((v-lo[d])/size)))
  const boxes=new Int32Array(indices.length*2),starts=new Uint32Array(nx*ny*nz+1)
  for(let t=0;t<indices.length;t+=3){
    for(let d=0;d<3;d++){
      const a=positions[indices[t]*3+d],b=positions[indices[t+1]*3+d],c=positions[indices[t+2]*3+d]
      boxes[2*t+d]=bin(Math.min(a,b,c),d)
      boxes[2*t+3+d]=bin(Math.max(a,b,c),d)
    }
    for(let k=boxes[2*t+2];k<=boxes[2*t+5];k++)for(let j=boxes[2*t+1];j<=boxes[2*t+4];j++)
      for(let i=boxes[2*t];i<=boxes[2*t+3];i++)starts[i+nx*(j+ny*k)+1]++
  }
  for(let c=0;c<nx*ny*nz;c++)starts[c+1]+=starts[c]
  const items=new Uint32Array(starts[nx*ny*nz]),fill=starts.slice(0,-1)
  for(let t=0;t<indices.length;t+=3){
    for(let k=boxes[2*t+2];k<=boxes[2*t+5];k++)for(let j=boxes[2*t+1];j<=boxes[2*t+4];j++)
      for(let i=boxes[2*t];i<=boxes[2*t+3];i++)items[fill[i+nx*(j+ny*k)]++]=t
  }
  const seen=new Uint32Array(indices.length/3),reach=size*1.0001
  let stamp=0
  return {near(p){
    const found=[],v=[p.x,p.y,p.z]
    stamp++
    for(let k=bin(v[2]-reach,2);k<=bin(v[2]+reach,2);k++)for(let j=bin(v[1]-reach,1);j<=bin(v[1]+reach,1);j++)
      for(let i=bin(v[0]-reach,0);i<=bin(v[0]+reach,0);i++){
        const cell=i+nx*(j+ny*k)
        for(let id=starts[cell];id<starts[cell+1];id++){
          const t=items[id]
          if(seen[t/3]===stamp)continue
          seen[t/3]=stamp
          found.push(t)
        }
      }
    return found
  }}
}
