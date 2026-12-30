import {membrane,tissueElement} from './tissue-mesh.js'

export const rowStart=(i,width)=>(i+1)*(width-1) // diagonal at (i+1)*width-1

function factorRow(a,i,width,row,lo){
  // Three adjacent sums share one read of the current row. Subtract
  // in scalar order, then finish the 3 × 3 corner from left to right.
  let j=lo
  for(;j+2<i;j+=3){
    const A=rowStart(j,width),B=A+width-1,C=B+width-1
    let p=a[row+j],q=a[row+j+1],r=a[row+j+2]
    for(let k=lo;k<j;k++){
      const x=a[row+k]
      p-=x*a[A+k];q-=x*a[B+k];r-=x*a[C+k]
    }
    a[row+j]=p*a[A+j]
    a[row+j+1]=(q-a[row+j]*a[B+j])*a[B+j+1]
    a[row+j+2]=(r-a[row+j]*a[C+j]-a[row+j+1]*a[C+j+1])*a[C+j+2]
  }
  // The tail includes the diagonal pivot.
  for(;j<=i;j++){
    const other=rowStart(j,width)
    let v=a[row+j]
    for(let k=lo;k<j;k++)v-=a[row+k]*a[other+k]
    if(i===j){
      if(!(v>0))return false
      a[row+i]=1/Math.sqrt(v)
    }else a[row+j]=v*a[other+j]
  }
  return true
}

// Cholesky on the lower band. Nodes in a ring connect only to that ring
// and the next. Solve all right-hand sides with one factorisation.
export function solve(a,n,width,columns,factored=false){
  // The calf loads are independent. Keep scalar substitution for
  // callers passing repeated columns or views of the same buffer.
  const rhs=Array.from(columns)
  const groups=new Set(rhs.map(b=>b.buffer??b)).size===rhs.length?rhs.length:0
  for(let i=0;i<n;i++){
    const row=rowStart(i,width),lo=Math.max(0,i-width+1)
    if(!factored&&!factorRow(a,i,width,row,lo))return false
    let col=0
    const inv=a[row+i]
    for(;col+2<groups;col+=3){
      const b=rhs[col],c=rhs[col+1],d=rhs[col+2]
      let p=b[i],q=c[i],r=d[i]
      for(let j=lo;j<i;j++){
        const x=a[row+j]
        p-=x*b[j];q-=x*c[j];r-=x*d[j]
      }
      b[i]=p*inv;c[i]=q*inv;d[i]=r*inv
    }
    for(;col<rhs.length;col++){
      const b=rhs[col]
      let v=b[i]
      for(let j=lo;j<i;j++)v-=a[row+j]*b[j]
      b[i]=v*inv
    }
  }
  for(let i=n-1;i>=0;i--){
    const row=rowStart(i,width),lo=Math.max(0,i-width+1)
    for(const b of rhs){
      const v=b[i]*=a[row+i]
      for(let j=lo;j<i;j++)b[j]-=a[row+j]*v
    }
  }
  return true
}

// Split the volumetric energy evenly between each tetrahedron and the
// mean dilatation of its brick. The mean alleviates volumetric locking;
// the local half resists spurious differential expansion in a thick calf.
function brickPressure(k,index,free){
  const dof=new Int32Array(24),gradient=new Float64Array(24)
  let count=0,volume=0
  return (cell,t,end)=>{
    volume+=t.k
    for(let i=0;i<4;i++){
      const j=free[cell.ids[i]]
      if(j<0)continue
      let slot=0
      while(slot<count&&dof[slot]!==j)slot+=3
      if(slot===count)for(let d=0;d<3;d++)dof[count++]=j+d
      for(let d=0;d<3;d++)gradient[slot+d]+=t.k*t.grad[i][d]
    }
    if(!end)return
    for(let i=0;i<count;i++){
      const a=dof[i],scale=.5*gradient[i]/volume
      for(let j=0;j<count;j++)if(a>=dof[j])k[index(a)+dof[j]]+=scale*gradient[j]
    }
    gradient.fill(0)
    count=volume=0
  }
}

export function restTangent({nodes,cells,node,sides,rows,rings}){
  const rest=Float64Array.from(nodes.flatMap(v=>v.position))
  let n=0
  // Number the two halves of each ring alternately. The periodic seam
  // then has the same small bandwidth as any neighbouring pair.
  const free=new Int32Array(nodes.length).fill(-1)
  for(let j=1;j<rows;j++)for(let i=0;i<sides;i++)for(let r=1;r<rings;r++){
    const id=node(j,i%2?-(i+1)/2:i/2,r)
    if(!nodes[id].fixed){free[id]=n;n+=3}
  }
  let width=3
  // Pressure couples all eight corners, not only vertices sharing a tet.
  for(let c=0;c<cells.length;c+=6){
    let lo=n,hi=-1
    for(let j=c;j<c+6;j++)for(const i of cells[j].ids)if(free[i]>=0){
      lo=Math.min(lo,free[i]);hi=Math.max(hi,free[i])
    }
    width=Math.max(width,hi-lo+3)
  }
  const k=new Float64Array(n*width),mass=new Float64Array(n/3)
  const index=i=>rowStart(i,width)
  const pressure=brickPressure(k,index,free)
  for(const [ci,cell] of cells.entries()){
    const {ids}=cell
    const data=tissueElement(rest,cell)
    if(!data)return
    const {t,size,mass:share,shear}=data
    pressure(cell,t,ci%6===5)
    cell.grad=t.grad
    cell.volume=size
    cell.bulk=t.k
    cell.shear=shear
    cell.active=new Float64Array(nodes[0].weights.length)
    // Eight times the mean fibre weights, as in the nonlinear material.
    if(!cell.cover)for(const id of ids)for(let h=0;h<cell.active.length;h++)cell.active[h]+=2*nodes[id].weights[h]
    for(let i=0;i<4;i++){
      const a=free[ids[i]],g=t.grad[i]
      if(a<0)continue
      mass[a/3]+=share
      for(let j=0;j<4;j++){
        const b=free[ids[j]],h=t.grad[j]
        if(b>=0&&a>=b){
          // Rest tangent of the compressible neo-Hookean energy.
          const dot=g[0]*h[0]+g[1]*h[1]+g[2]*h[2]
          for(let u=0;u<3;u++)for(let v=0;v<3;v++)if(a+u>=b+v)
            k[index(a+u)+b+v]+=.5*t.k*g[u]*h[v]+shear*(g[v]*h[u]+(u===v?dot:0))
        }
        const sheet=membrane(nodes[ids[i]],nodes[ids[j]])
        if(!sheet||i===j)continue
        const x=nodes[ids[i]].position,y=nodes[ids[j]].position
        const l2=(x[0]-y[0])**2+(x[1]-y[1])**2+(x[2]-y[2])**2
        for(let u=0;u<3;u++)for(let v=0;v<3;v++){
          const s=size*sheet*(x[u]-y[u])*(x[v]-y[v])/(l2*l2)
          if(u>=v)k[index(a+u)+a+v]+=s
          if(b>=0&&a>b)k[index(a+u)+b+v]-=s
        }
      }
    }
  }
  return {rest,n,k,width,mass,free}
}

// Symmetric small strain in engineering notation: xx yy zz xy xz yz.
export function strain(e,{ids,grad},free,mode){
  e.fill(0)
  for(let a=0;a<4;a++){
    const k=free[ids[a]]
    if(k<0)continue
    const [x,y,z]=grad[a],u=mode[k],v=mode[k+1],w=mode[k+2]
    e[0]+=u*x;e[1]+=v*y;e[2]+=w*z
    e[3]+=u*y+v*x;e[4]+=u*z+w*x;e[5]+=v*z+w*y
  }
}
