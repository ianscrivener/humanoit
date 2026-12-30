// Dense positive-definite systems of a few internal coordinates. Factor
// the lower triangle in place so a fitted stiffness can be reused.
export function factor(a,n){
  for(let i=0;i<n;i++){
    const k=i*n
    for(let j=0;j<=i;j++){
      const h=j*n
      let x=a[k+j]
      for(let t=0;t<j;t++)x-=a[k+t]*a[h+t]
      if(i===j){
        if(!(x>0))throw RangeError('Non-positive stiffness pivot')
        a[k+j]=Math.sqrt(x)
      }else a[k+j]=x/a[h+j]
    }
  }
  return a
}

export function substitute(l,b){
  const n=b.length
  for(let i=0;i<n;i++){
    let x=b[i]
    for(let j=0;j<i;j++)x-=l[i*n+j]*b[j]
    b[i]=x/l[i*n+i]
  }
  for(let i=n-1;i>=0;i--){
    let x=b[i]
    for(let j=i+1;j<n;j++)x-=l[j*n+i]*b[j]
    b[i]=x/l[i*n+i]
  }
  return b
}
