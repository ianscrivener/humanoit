// Map cage displacement to the fitted skin and remove its first-order
// net flux. This includes longitudinal and tangential motion, relative
// to actual skin area rather than the density of the display triangles.
export function calfSurface({points,basis},cage,{modes,free,n}){
  const field=new Float64Array(3*n*points.length)
  const flux=new Float64Array(n),map=new Map()
  const sites=points.map(cage.embed),den=new Float64Array(3*free.length),sum=den.slice()
  const area=new Float64Array(points.length)
  let slope=0
  for(const [i,p] of points.entries()){
    const {ids,w}=sites[i],k=3*n*i
    map.set(p.k/3,i)
    area[i]=Math.hypot(p.nx,p.ny,p.nz)/6
    slope+=(p.nx*p.a+p.nz*p.b)*p.balance
    for(let a=0;a<4;a++){
      den[ids[a]]+=area[i]*w[a]
      const l=free[ids[a]/3]
      if(l<0)continue
      for(let j=0;j<n;j++)for(let d=0;d<3;d++)
        field[k+3*j+d]+=p.fade*w[a]*modes[j][l+d]
    }
    for(let j=0;j<n;j++){
      const r=k+3*j
      flux[j]+=field[r]*p.nx+field[r+1]*p.ny+field[r+2]*p.nz
    }
  }
  if(Math.abs(slope)<1e-10)return
  const residual=new Float64Array(n)
  for(const [i,p] of points.entries())for(let j=0;j<n;j++){
    const r=3*(n*i+j),d=p.balance*flux[j]/slope
    field[r]-=p.a*d;field[r+2]-=p.b*d
    residual[j]+=(field[r]*p.nx+field[r+1]*p.ny+field[r+2]*p.nz)/6
  }
  function displace(q,gain){
    // Keep only relief finer than the FE spacing. Adding the original
    // bulge to the solved contraction would count shortening twice.
    sum.fill(0)
    for(let i=0;i<points.length;i++){
      // The sliding borders are superficial, not a second bulk drive.
      const {ids,w}=sites[i],v=area[i]*(points[i].lift-(points[i].mark??0))
      for(let j=0;j<4;j++)sum[ids[j]]+=v*w[j]
    }
    for(let j=0;j<den.length;j++)if(den[j])sum[j]/=den[j]
    let change=0,k=0
    for(let i=0;i<points.length;i++){
      const p=points[i],{ids,w}=sites[i]
      let low=0
      for(let a=0;a<4;a++)low+=w[a]*sum[ids[a]]
      p.lift-=gain*p.fade*low
      change+=p.lift*(p.a*p.nx+p.b*p.nz)
      let x=p.dx,y=p.dy,z=p.dz
      for(let j=0;j<n;j++){
        const v=q[j]
        x+=v*field[k++];y+=v*field[k++];z+=v*field[k++]
      }
      p.dx=x;p.dy=y;p.dz=z
    }
    for(const p of points)p.lift-=change*p.balance/slope
  }
  // Virtual work of a force on the ACTUAL skin. Shank coordinates are
  // (out, proximal, forward); t and angle are material, not camera axes.
  function patch({vertex,t=.63,angle=0,radius=.027}){
    const i=map.get(vertex)
    if(vertex!=null&&i==null)return
    const pt=points[i]
    const a=pt?.a??Math.sin(angle),b=pt?.b??-Math.cos(angle)
    const at=pt?.t??t,span=Math.max(.004,.55*radius)
    const load=new Float64Array(n)
    let weight=0
    for(let h=0;h<points.length;h++){
      const p=points[h]
      const dy=(p.t-at)*basis.length
      const r2=dy*dy+(2-2*(a*p.a+b*p.b))*(.115*basis.length)**2
      if(r2>9*span*span)continue
      const d=area[h]*Math.exp(-.5*r2/(span*span))
      weight+=d
      for(let j=0,k=3*h*n;j<n;j++,k+=3)load[j]-=d*(field[k]*a+field[k+2]*b)
    }
    if(weight<1e-10)return
    for(let j=0;j<n;j++)load[j]/=weight
    const length=pt&&Math.hypot(pt.nx,pt.ny,pt.nz)
    const normal=length&&Math.sign(pt.nx*a+pt.nz*b)/length
    const center=pt&&load.map((_,j)=>{
      const k=3*(i*n+j)
      return normal?-normal*(pt.nx*field[k]+pt.ny*field[k+1]+pt.nz*field[k+2]):
        -(a*field[k]+b*field[k+2])
    })
    return {load,center}
  }
  function volume(q){
    let result=0
    for(let j=0;j<n;j++)result+=q[j]*residual[j]
    return result
  }
  return {displace,volume,patch,has:i=>map.has(i)}
}
