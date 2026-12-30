// Deformable tetrahedra in a co-rotating material frame. All quantities
// are SI. A corotating *displacement* field also works on an irregular
// render mesh: neither triangle density nor camera pose sets the modulus.
const dot=(a,b)=>{
  let s=0
  for(let i=0;i<a.length;i++)s+=a[i]*b[i]
  return s
}

// Limited-memory BFGS, with a diagonal compliance for the first direction.
// Backtrack on the *actual* nonlinear energy, rejecting inverted cells.
// Keep no multipliers across frames (a seek must be reproducible).
function minimize(start,diagonal,evaluate,iterations){
  const n=start.length,vector=()=>new Float64Array(n)
  let x=start.slice(),trial=vector(),g=vector(),next=vector()
  const d=vector(),pairs=Array.from({length:5},()=>({s:vector(),y:vector()}))
  let count=0,energy=evaluate(x,g),step=0,change=Infinity
  const add=(a,b)=>{for(let i=0;i<n;i++)d[i]+=a*b[i]}
  for(;step<iterations;step++){
    d.set(g)
    for(let i=0;i<count;i++){
      const p=pairs[i]
      p.alpha=dot(d,p.s)/p.sy
      add(-p.alpha,p.y)
    }
    for(let i=0;i<n;i++)d[i]*=-diagonal[i]
    for(let i=count-1;i>=0;i--){
      const p=pairs[i]
      add(-p.alpha-dot(d,p.y)/p.sy,p.s)
    }
    const slope=dot(g,d)
    if(slope>=-1e-12)break
    let length=1,target
    for(;;){
      for(let i=0;i<n;i++)trial[i]=x[i]+length*d[i]
      target=evaluate(trial,next)
      if(target<=energy+.0001*length*slope)break
      length*=.5
      if(length<1e-8)break
    }
    if(length<1e-8)break
    const p=pairs.pop()
    for(let i=0;i<n;i++){
      p.s[i]=trial[i]-x[i];p.y[i]=next[i]-g[i]
    }
    p.sy=dot(p.s,p.y)
    if(p.sy>1e-15){pairs.unshift(p);count=Math.min(count+1,pairs.length)}
    else{pairs.push(p);count=Math.min(count,pairs.length-1)}
    change=energy-target;energy=target
    ;[x,trial]=[trial,x];[g,next]=[next,g]
    if(change<1e-11)break
  }
  return {x,steps:step,energy,change}
}

// Inspect signed volumes on every tetrahedron, not only the average
// volume of a closed shell. In particular, a thin shear layer can fold
// while the outer surface still looks plausible.
export function determinant(p,a,b,c,d){
  const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
  const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2]
  const l=p[d]-p[a],m=p[d+1]-p[a+1],n=p[d+2]-p[a+2]
  return x*(v*n-w*m)+y*(w*l-u*n)+z*(u*m-v*l)
}

// Share rest gradients, material and lumped masses with the small-strain
// projection. Only the nonlinear solver needs the preconditioner g.
export function tissueElement(p,{ids,cover,glide,braced},g){
  const [a,b,c,d]=ids.map(i=>3*i)
  const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
  const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2]
  const l=p[d]-p[a],m=p[d+1]-p[a+1],n=p[d+2]-p[a+2]
  const bx=v*n-w*m,by=w*l-u*n,bz=u*m-v*l
  const det=x*bx+y*by+z*bz,size=Math.abs(det)/6
  if(!(size>1e-14))return
  const cx=m*z-n*y,cy=n*x-l*z,cz=l*y-m*x
  const dx=y*w-z*v,dy=z*u-x*w,dz=x*v-y*u
  const ax=-bx-cx-dx,ay=-by-cy-dy,az=-bz-cz-dz
  const bulk=size*(glide?38000:cover?62000:105000)
  const grad=[[ax/det,ay/det,az/det],[bx/det,by/det,bz/det],[cx/det,cy/det,cz/det],[dx/det,dy/det,dz/det]]
  if(g){
    const k=bulk/(det*det)
    g[a]+=k*ax*ax;g[a+1]+=k*ay*ay;g[a+2]+=k*az*az
    g[b]+=k*bx*bx;g[b+1]+=k*by*by;g[b+2]+=k*bz*bz
    g[c]+=k*cx*cx;g[c+1]+=k*cy*cy;g[c+2]+=k*cz*cz
    g[d]+=k*dx*dx;g[d+1]+=k*dy*dy;g[d+2]+=k*dz*dz
  }
  // The mobile model braces the deep layers as they contract: keeping
  // bulk fixed while increasing shear would allow too much compression.
  const t={a,b,c,d,rest:det,k:bulk,restBulk:braced?bulk:0,grad}
  return {t,size,mass:size*(glide?1000:cover?920:1050)/4,shear:size*(glide?380:cover?3400:8800)}
}

export function membrane(a,b){
  return a.ring!==b.ring?0:a.skin?53000:a.fascia?31000:0
}

export function tissueMesh(nodes,cells){
  const n=3*nodes.length
  const rest=Float64Array.from(nodes.flatMap(v=>v.position))
  const weights=new Float64Array(n),mass=new Float64Array(n)
  const edges=[],lookup=new Map()
  const count=cells.length,corners=new Uint32Array(4*count),coverFlags=new Uint8Array(count)
  const dets=new Float64Array(count),shearValues=new Float64Array(count),braces=new Float64Array(count)
  const bulk=new Float64Array(count),modulus=new Float64Array(count)
  // Six undirected edges per tetrahedron. Compile the reference
  // gradients in cell order so playback can sum contiguous terms
  // without retaining six extra objects per cell.
  const targets=new Uint32Array(6*cells.length),terms=new Float64Array(2*targets.length)
  let cursor=0
  let initial=0
  for(let h=0;h<count;h++){
    const cell=cells[h]
    const {ids,cover}=cell
    const element=tissueElement(rest,cell,weights)
    if(!element)throw Error('Degenerate reference cell')
    const {t,size,mass:share,shear}=element
    initial+=size
    // Reuse this stencil for the full-space volume diagnostics.
    corners[4*h]=t.a;corners[4*h+1]=t.b;corners[4*h+2]=t.c;corners[4*h+3]=t.d
    dets[h]=t.rest;bulk[h]=t.k;braces[h]=t.restBulk
    shearValues[h]=shear;coverFlags[h]=cover?1:0
    for(const i of ids){
      for(let s=0;s<3;s++)mass[i*3+s]+=share
      for(const j of ids){
        if(i>=j)continue
        const key=i*nodes.length+j
        let index=lookup.get(key)
        if(index===undefined){
          const a=i*3,b=j*3
          const l2=(rest[a]-rest[b])**2+(rest[a+1]-rest[b+1])**2+(rest[a+2]-rest[b+2])**2
          index=edges.length
          edges.push({a,b,l2,sheet:0})
          lookup.set(key,index)
        }
        // The reference gradients are constant in a linear tetrahedron.
        const ga=t.grad[ids.indexOf(i)],gb=t.grad[ids.indexOf(j)]
        const edge=edges[index]
        targets[cursor]=index
        terms[2*cursor]=-(ga[0]*gb[0]+ga[2]*gb[2])
        terms[2*cursor+1]=-ga[1]*gb[1]
        cursor++
        edge.sheet+=size/edge.l2*membrane(nodes[i],nodes[j])
      }
    }
  }
  // Compile the two playback stencils in their original summation
  // order. Keep the changing moduli in dense arrays, not on thousands
  // of rest objects. The edge sums feed both gradient and diagonal.
  const restSquared=new Float64Array(edges.length)
  const ends=new Uint32Array(2*edges.length),sums=new Float64Array(edges.length)
  const sheetK=new Float64Array(edges.length),restLength=new Float64Array(edges.length)
  for(let i=0;i<edges.length;i++){
    const {a,b,sheet,l2}=edges[i]
    ends[2*i]=a;ends[2*i+1]=b
    sheetK[i]=sheet;restSquared[i]=l2;restLength[i]=Math.sqrt(l2)
  }
  // Shared exact material for full-space minimisation and projected
  // corrections. Prepare once for each set of fibre lengths.
  function prepare(strain,activation,stiffness,diagonal){
    // Active contraction along the proximal axis y. For stretch h the
    // radial stretch is 1/sqrt(h) so Fa preserves volume. Assemble
    // mu*V*||F Fa^-1||^2 / 2 over reference gradients. Since sum grad N_i
    // is zero this is an exact signed pair stencil, not length springs.
    sums.fill(0)
    let term=0
    for(let i=0;i<count;i++){
      const cover=coverFlags[i],shear=shearValues[i]
      const a=corners[4*i]/3,b=corners[4*i+1]/3,c=corners[4*i+2]/3,d=corners[4*i+3]/3
      const active=cover?0:.25*(activation[a]+activation[b]+activation[c]+activation[d])
      const h=cover?1:1-.25*(strain[a]+strain[b]+strain[c]+strain[d])
      const mu=shear*stiffness*(1+8*active)
      modulus[i]=mu
      if(braces[i])bulk[i]=braces[i]*(1+4*active*stiffness)
      const h2=h*h
      for(const end=term+6;term<end;term++){
        sums[targets[term]]+=mu*(h*terms[2*term]+terms[2*term+1]/h2)
      }
    }
    if(diagonal)for(let i=0;i<sums.length;i++){
      const a=ends[2*i],b=ends[2*i+1]
      for(let s=0;s<3;s++){
        const w=sums[i]+sheetK[i]*(rest[a+s]-rest[b+s])**2/restSquared[i]
        diagonal[a+s]+=w;diagonal[b+s]+=w
      }
    }
  }
  function internal(p,g){
    let energy=0
    for(let i=0;i<sums.length;i++){
      const a=ends[2*i],b=ends[2*i+1],sheet=sheetK[i]
      const u=p[a]-p[b],v=p[a+1]-p[b+1],w=p[a+2]-p[b+2]
      const l2=u*u+v*v+w*w
      let f=sums[i]
      energy+=.5*f*l2
      if(sheet){
        const length=Math.sqrt(l2)
        if(length<1e-8)return Infinity
        const dl=length-restLength[i]
        f+=sheet*dl/length
        energy+=.5*sheet*dl*dl
      }
      g[a]+=f*u;g[a+1]+=f*v;g[a+2]+=f*w
      g[b]-=f*u;g[b+1]-=f*v;g[b+2]-=f*w
    }
    // Keep the current cofactors in registers through the force scatter.
    // det is signed sixfold volume; only the reference fixes the sign.
    for(let i=0;i<count;i++){
      const a=corners[4*i],b=corners[4*i+1],c=corners[4*i+2],d=corners[4*i+3]
      const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
      const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2]
      const l=p[d]-p[a],m=p[d+1]-p[a+1],n=p[d+2]-p[a+2]
      const bx=v*n-w*m,by=w*l-u*n,bz=u*m-v*l
      const det=x*bx+y*by+z*bz
      const j=det/dets[i]
      if(j<=.05)return Infinity
      const cx=m*z-n*y,cy=n*x-l*z,cz=l*y-m*x
      const dx=y*w-z*v,dy=z*u-x*w,dz=x*v-y*u
      const ax=-bx-cx-dx,ay=-by-cy-dy,az=-bz-cz-dz
      // Volumetric part of a compressible neo-Hookean energy. The
      // activation map has determinant one, so det(Fe) = det(F).
      const log=Math.log(j),k=bulk[i],mu=modulus[i]
      const q=(k*log-mu)/(j*dets[i])
      g[a]+=q*ax;g[a+1]+=q*ay;g[a+2]+=q*az
      g[b]+=q*bx;g[b+1]+=q*by;g[b+2]+=q*bz
      g[c]+=q*cx;g[c+1]+=q*cy;g[c+2]+=q*cz
      g[d]+=q*dx;g[d+1]+=q*dy;g[d+2]+=q*dz
      const value=(.5*k*log-mu)*log-1.5*mu
      if(!Number.isFinite(value))return Infinity
      energy+=value
    }
    return energy
  }
  function solve({strain,activation,stiffness,contact,previous,dt,iterations,acceleration}){
    const rate=dt>0?1/dt:0
    const p=rest.slice(),diagonal=weights.slice(),dynamic=new Float64Array(n),goal=new Float64Array(n)
    const start=new Float64Array(n+1),inverse=new Float64Array(n+1)
    if(previous)start.set(previous.displacement)
    for(let i=0;i<n;i++){
      dynamic[i]=mass[i]*rate*rate
      goal[i]=start[i]+(previous?previous.velocity[i]*dt*Math.exp(-22*dt):0)
      diagonal[i]+=dynamic[i]
    }
    prepare(strain,activation,stiffness,diagonal)
    const report={}
    function evaluate(x,g,finish=false){
      let energy=0
      for(let i=0;i<n;i++){
        p[i]=rest[i]+x[i]
        const delta=x[i]-goal[i],force=mass[i]*acceleration[i%3]
        energy+=.5*dynamic[i]*delta*delta+x[i]*force
        g[i]=dynamic[i]*delta+force
      }
      g[n]=0
      energy+=internal(p,g)
      if(contact)energy+=contact.energy(x,g,finish?report:null)
      return energy
    }
    for(let i=0;i<n;i++)if(!nodes[Math.floor(i/3)].fixed)inverse[i]=1/diagonal[i]
    if(contact){
      start[n]=contact.initial
      inverse[n]=contact.compliance
    }
    const result=minimize(start,inverse,evaluate,iterations)
    const grad=new Float64Array(n+1)
    evaluate(result.x,grad,true)
    // A depth-controlled tool (like a fixed bone node) carries a
    // constraint reaction, not an error on a free degree of freedom.
    let minJ=Infinity,maxJ=0,final=0,residual=inverse[n]?Math.abs(grad[n]):0
    for(let i=0;i<count;i++){
      const j=determinant(p,corners[4*i],corners[4*i+1],corners[4*i+2],corners[4*i+3])/dets[i]
      minJ=Math.min(minJ,j);maxJ=Math.max(maxJ,j)
      final+=Math.abs(dets[i])*j/6
    }
    const displacement=result.x.slice(0,n),velocity=new Float64Array(n)
    for(let i=0;i<n;i++){
      if(inverse[i])residual=Math.max(residual,Math.abs(grad[i]))
      velocity[i]=(displacement[i]-start[i])*rate
    }
    return {displacement,velocity,positions:p,contact:report,steps:result.steps,
      residual,minJ,maxJ,volume:final/initial,energy:result.energy}
  }
  return {solve,rest,cellCount:count,prepare,internal}
}
