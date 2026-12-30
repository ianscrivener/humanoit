// Colliders are expressed in shin coordinates (outward, up, anterior).
// A capsule becomes a sphere when its endpoints coincide. A plane uses
// a unit normal pointing out of the support. The mesh receives the contact
// gradient through precisely the same weights used to display the skin.
const modulus=48e6 // Pa / m, finite interface compliance
export function bindContact(points,count,probe,obstacles=[],previous){
  if(!probe&&!obstacles.length)return
  const active=obstacles.map(c=>({...c}))
  let initial=0,compliance=0,force=0
  if(probe){
    const {origin,axis,radius}=probe
    let edge=-Infinity
    for(const {p} of points){
      const dx=p[0]-origin[0],dy=p[1]-origin[1],dz=p[2]-origin[2]
      const along=dx*axis[0]+dy*axis[1]+dz*axis[2]
      const radial=radius*radius-(dx*dx+dy*dy+dz*dz-along*along)
      if(radial>=0)edge=Math.max(edge,along+Math.sqrt(radial))
    }
    if(!Number.isFinite(edge))throw Error('Probe outside the fitted calf')
    force=probe.force??0
    initial=probe.depth??previous?.contact.depth??0
    compliance=probe.depth==null?1/16000:0
    active.push({a:origin.map((v,i)=>v+axis[i]*edge),axis,radius,probe:true})
  }
  const contacts=active.map(c=>{
    const [dx,dy,dz]=c.a.map((v,i)=>c.b?c.b[i]-v:0)
    const axis=c.axis??[0,0,0],inv=1/(dx*dx+dy*dy+dz*dz||1)
    const candidates=[]
    for(const pair of points){
      const {p}=pair
      const x=p[0]-c.a[0],y=p[1]-c.a[1],z=p[2]-c.a[2]
      const t=Math.max(0,Math.min(1,(dx*x+dy*y+dz*z)*inv))
      if(c.normal||(x-t*dx)**2+(y-t*dy)**2+(z-t*dz)**2<(c.radius+.065)**2)candidates.push(pair)
    }
    // Lagged tangential potential. Freeze the preceding normal and load
    // for one increment; differentiate the regularised Coulomb work only
    // in the tangent plane. A fresh seek has no tangential history.
    const shear=[]
    if(previous&&c.friction>0){
      for(const pair of candidates){
        const q=previous.contact.patches?.[active.indexOf(c)]?.get(pair.k)
        if(!q)continue
        const x=pair.p[0]+q.r-c.a[0],y=pair.p[1]+q.s-c.a[1],z=pair.p[2]+q.t-c.a[2]
        const h=Math.max(0,Math.min(1,(dx*x+dy*y+dz*z)*inv))
        const gap=c.normal?x*c.normal[0]+y*c.normal[1]+z*c.normal[2]:Math.hypot(x-h*dx,y-h*dy,z-h*dz)-c.radius
        if(gap<=0)shear.push({...q,pair})
      }
    }
    return {...c,dx,dy,dz,axis,inv,candidates,shear}
  })
  function energy(x,g,report){
    const depth=x[count]
    let energy=-depth*force
    if(report){report.depth=depth;report.force=0;report.reactions=[];report.peak=0;report.overlap=0;report.patches=[]}
    g[count]=-force
    for(const c of contacts){
      const {a,axis,dx,dy,dz,inv,normal}=c
      let fx=0,fy=0,fz=0,fxp=0,fyp=0,fzp=0,sum=0
      const patch=report&&new Map()
      for(const {pair,u,v,z,r,s,t,load} of c.shear){
        const {ids,w}=pair
        let l=-r-(c.delta?.[0]??0),m=-s-(c.delta?.[1]??0),n=-t-(c.delta?.[2]??0)
        for(let i=0;i<4;i++){
          l+=w[i]*x[ids[i]];m+=w[i]*x[ids[i]+1];n+=w[i]*x[ids[i]+2]
        }
        const dot=u*l+v*m+z*n
        l-=dot*u;m-=dot*v;n-=dot*z
        const slip=Math.sqrt(l*l+m*m+n*n+1e-6),mu=c.friction*load
        energy+=mu*(slip-.001)
        const k=mu/slip
        for(let i=0;i<4;i++){
          const f=k*w[i]
          g[ids[i]]+=f*l;g[ids[i]+1]+=f*m;g[ids[i]+2]+=f*n
        }
        fx-=k*l;fy-=k*m;fz-=k*n
      }
      for(const {p,ids,w,area,k} of c.candidates){
        let r=0,s=0,t=0
        for(let j=0;j<4;j++){
          const k=ids[j]
          r+=w[j]*x[k];s+=w[j]*x[k+1];t+=w[j]*x[k+2]
        }
        let u=p[0]+r-a[0]+axis[0]*depth,v=p[1]+s-a[1]+axis[1]*depth,z=p[2]+t-a[2]+axis[2]*depth
        let pen
        if(normal){
          pen=-(u*normal[0]+v*normal[1]+z*normal[2])
          if(pen<=0)continue
          ;[u,v,z]=normal
        }else{
          const h=Math.max(0,Math.min(1,(dx*u+dy*v+dz*z)*inv))
          u-=h*dx;v-=h*dy;z-=h*dz
          const dist=Math.sqrt(u*u+v*v+z*z)
          pen=c.radius-dist
          if(pen<=0)continue
          if(dist<1e-9)return Infinity
          u/=dist;v/=dist;z/=dist
        }
        const pressure=(c.modulus??modulus)*pen,load=pressure*area
        energy+=.5*load*pen
        const tx=load*u,ty=load*v,tz=load*z
        for(let j=0;j<4;j++){
          const k=ids[j]
          g[k]-=w[j]*tx;g[k+1]-=w[j]*ty;g[k+2]-=w[j]*tz
        }
        g[count]-=tx*axis[0]+ty*axis[1]+tz*axis[2]
        if(report){
          if(c.friction>0)patch.set(k,{u,v,z,r,s,t,load})
          report.peak=Math.max(report.peak,pressure)
          report.overlap=Math.max(report.overlap,pen)
          sum+=load;fx+=tx;fy+=ty;fz+=tz
          fxp+=(p[0]+r)*load;fyp+=(p[1]+s)*load;fzp+=(p[2]+t)*load
        }
      }
      if(report){
        report.patches.push(patch)
        const center=a.map((v,i)=>v-depth*axis[i])
        report.reactions.push({force:[fx,fy,fz],center:sum?[fxp/sum,fyp/sum,fzp/sum]:center})
        if(c.probe){
          report.center=center
          report.force=-(fx*axis[0]+fy*axis[1]+fz*axis[2])
        }
      }
    }
    return energy
  }
  function surface(p,r,s,t,depth){
    for(const c of contacts){
      let u=p[0]+r-c.a[0]+c.axis[0]*depth,v=p[1]+s-c.a[1]+c.axis[1]*depth,z=p[2]+t-c.a[2]+c.axis[2]*depth
      if(c.normal){
        const [x,y,b]=c.normal
        const q=Math.min(0,x*u+y*v+b*z)
        r-=x*q;s-=y*q;t-=b*q
      }else{
        const h=Math.max(0,Math.min(1,(c.dx*u+c.dy*v+c.dz*z)*c.inv))
        u-=h*c.dx;v-=h*c.dy;z-=h*c.dz
        const q=Math.max(0,c.radius/(Math.sqrt(u*u+v*v+z*z)||1)-1)
        r+=u*q;s+=v*q;t+=z*q
      }
    }
    return [r,s,t]
  }
  return {energy,initial,compliance,surface}
}
