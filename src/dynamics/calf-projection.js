import {restTangent,solve,strain} from './tissue-basis.js'

const groups=8
const dot=(a,b)=>{
  let x=0
  for(let i=0;i<a.length;i++)x+=a[i]*b[i]
  return x
}

// Displacement modes come from static solves on this character, not
// canned motion samples. Sources are unit contraction in each region,
// acceleration along the material axes, and local skin loads. Add a
// second set of contractions at higher stiffness using a compliance
// derivative (-K^-1 dK u), not a second set of animated controls.
function columns({nodes,cells},fit){
  const {n,mass,free,k,width}=fit
  const vector=()=>new Float64Array(n)
  const rhs=Array.from({length:groups+3},vector)
  for(let i=0;i<mass.length;i++)for(let d=0;d<3;d++)rhs[groups+d][3*i+d]=mass[i]
  for(const {ids,grad,shear,active,cover} of cells)if(!cover){
    for(let i=0;i<4;i++){
      const p=free[ids[i]]
      if(p<0)continue
      const [x,y,z]=grad[i]
      for(let h=0;h<groups;h++){
        const f=rhs[h],u=shear*active[h]/8
        f[p]+=x*u;f[p+1]-=2*y*u;f[p+2]+=z*u
      }
    }
  }
  // Broad loads along the shank. A moving tool is projected at its
  // actual selected triangle neighbourhood, not snapped to one of these.
  const length=nodes.at(-1).position[1]/.94
  for(const t of [.38,.63,.78])for(const angle of [0,-1.17,1.17,Math.PI]){
    const a=Math.sin(angle),b=-Math.cos(angle),load=vector()
    for(let i=0;i<nodes.length;i++){
      if(!nodes[i].skin||free[i]<0)continue
      const [x,y,z]=nodes[i].position
      const f=Math.exp(5*((a*x+b*z)/Math.max(1e-6,Math.hypot(x,z))-1)-((y/length-t)**2)/.008)
      load[free[i]]-=a*f;load[free[i]+2]-=b*f
    }
    rhs.push(load)
  }
  const basis=rhs.map(f=>f.slice())
  if(!solve(k,n,width,basis))return
  const extra=Array.from({length:groups+3},vector)
  const e=new Float64Array(6)
  for(const cell of cells){
    if(cell.cover)continue
    const {ids,grad,shear,active}=cell
    for(let h=0;h<extra.length;h++){
      strain(e,cell,free,basis[h])
      const f=extra[h]
      const weight=shear*(h<groups?active[h]:active[0]+active[1]+active[2])
      for(let a=0;a<4;a++){
        const j=free[ids[a]]
        if(j<0)continue
        const [x,y,z]=grad[a]
        f[j]+=weight*(2*e[0]*x+e[3]*y+e[4]*z)
        f[j+1]+=weight*(e[3]*x+2*e[1]*y+e[5]*z)
        f[j+2]+=weight*(e[4]*x+e[5]*y+2*e[2]*z)
      }
    }
  }
  const sensitivity=extra.map(f=>f.slice())
  solve(k,n,width,sensitivity,true)
  rhs.push(...extra);basis.push(...sensitivity)

  // Energy-orthonormalise both displacements and their right-hand
  // sides. Tiny regions may vanish on a partial or very thin rig.
  const modes=[],forces=[]
  for(let i=0;i<basis.length;i++){
    const u=basis[i],f=rhs[i],start=dot(u,f)
    for(let pass=0;pass<2;pass++)for(let j=0;j<modes.length;j++){
      const b=modes[j],r=forces[j],s=dot(b,f)
      for(let p=0;p<n;p++){u[p]-=s*b[p];f[p]-=s*r[p]}
    }
    const norm=dot(u,f)
    if(!(norm>1e-11*start))continue
    const factor=1/Math.sqrt(norm)
    for(let p=0;p<n;p++){u[p]*=factor;f[p]*=factor}
    modes.push(u);forces.push(f)
  }
  return modes
}

// Integrate once. For a tet, eigenstrain e = s diag(.5,-1,.5):
// elastic shear energy μV(1+8a)||sym ∇u-e||². Preserve the bilinear
// product a*s including interactions of DIFFERENT regions in one tet.
export function projectCalf(cage,surfaceOnly=false){
  const fit=restTangent(cage)
  if(!fit)return
  const modes=columns(cage,fit)
  if(!modes?.length)return
  // A recorded displacement needs the basis, not the dynamics operators.
  if(surfaceOnly)return {n:modes.length,free:fit.free,modes}
  const {mass,free,rest}=fit
  const n=modes.length,matrix=()=>new Float64Array(n*n)
  const M=matrix(),passive=matrix(),B=new Float64Array(3*n)
  const activation=Array.from({length:groups},matrix)
  const loads=Array.from({length:groups},()=>new Float64Array(n*(1+groups)))
  for(let i=0;i<n;i++){
    const a=modes[i]
    for(let j=0;j<=i;j++){
      const b=modes[j]
      let m=0
      for(let p=0,h=0;p<a.length;p+=3)
        m+=mass[h++]*(a[p]*b[p]+a[p+1]*b[p+1]+a[p+2]*b[p+2])
      M[i*n+j]=M[j*n+i]=m
    }
    for(let p=0,h=0;p<a.length;p+=3,h++)
      for(let j=0;j<3;j++)B[3*i+j]+=mass[h]*a[p+j]
  }
  const terms=modes.map(()=>new Float64Array(6))
  for(const cell of cage.cells){
    const {shear,active,cover}=cell
    for(let i=0;i<n;i++){
      const a=terms[i]
      strain(a,cell,free,modes[i])
      if(!cover)for(let h=0;h<groups;h++){
        const f=loads[h],w=shear*(a[0]-2*a[1]+a[2])*active[h]/8
        f[i]+=w
        for(let j=0;j<groups;j++)f[(1+j)*n+i]+=w*active[j]
      }
      for(let j=0;j<=i;j++){
        const b=terms[j],r=i*n+j
        const s=shear*(2*(a[0]*b[0]+a[1]*b[1]+a[2]*b[2])+a[3]*b[3]+a[4]*b[4]+a[5]*b[5])
        passive[r]+=s
        if(!cover){
          // active[h] contains eight times the regional weight. This
          // additional bulk stiffness matches the nonlinear material.
          const v=.5*cell.bulk*(a[0]+a[1]+a[2])*(b[0]+b[1]+b[2])
          for(let h=0;h<groups;h++)activation[h][r]+=(s+v)*active[h]
        }
      }
    }
  }
  // uᵀKu=I, passive holds its shear contribution only; the remainder
  // is volumetric work and membrane stiffness. Keep no factorisation or
  // force columns on the playback object.
  return {n,M,B,passive,activation,loads,free,rest,modes}
}
