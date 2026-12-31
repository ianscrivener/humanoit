// The least squares estimate of the body controls from a surface. No imports, so
// that it also serves code which runs without the character runtime.

function solvePositiveDefinite(a,x){
  const n=x.length
  for(let i=0;i<n;i++){
    const row=i*n
    for(let j=0;j<=i;j++){
      let s=a[row+j]
      for(let k=0;k<j;k++)s-=a[row+k]*a[j*n+k]
      a[row+j]=i===j?Math.sqrt(Math.max(s,1e-12)):s/a[j*n+j]
    }
    for(let j=0;j<i;j++)x[i]-=a[row+j]*x[j]
    x[i]/=a[row+i]
  }
  for(let i=n-1;i>=0;i--){
    for(let j=i+1;j<n;j++)x[i]-=a[j*n+i]*x[j]
    x[i]/=a[i*n+i]
  }
  return x
}

// The control vector which best explains a surface, without any limit.
export function estimateRaw(body,p,ids){
  // Sparse normal equations in the same centimetres used by the
  // measurement basis. A final free vertical translation absorbs grounding.
  const {base,basis,basisIds,basisOffsets}=body
  const R=body.rawNames.length,n=R+1
  const gram=new Float64Array(n*n),rhs=new Float64Array(n)
  for(let v=0;v<p.length/3;v++){
    const id=ids?ids[v]:v
    const x=p[3*v]-base[3*id],y=p[3*v+1]-base[3*id+1],z=p[3*v+2]-base[3*id+2]
    const first=basisOffsets[id],end=basisOffsets[id+1]
    for(let a=first;a<end;a++){
      const i=basisIds[a],u=basis[3*a],v1=basis[3*a+1],w=basis[3*a+2]
      rhs[i]+=x*u+y*v1+z*w
      gram[R*n+i]+=v1
      // The archive sorts non-zero coefficients by row then control.
      for(let j=first;j<=a;j++){
        gram[i*n+basisIds[j]]+=u*basis[3*j]+v1*basis[3*j+1]+w*basis[3*j+2]
      }
    }
    rhs[R]+=y;gram[R*n+R]++
  }
  for(let i=0;i<R;i++)gram[i*n+i]+=1.0
  return solvePositiveDefinite(gram,rhs).subarray(0,R)
}
