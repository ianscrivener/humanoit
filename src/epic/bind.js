// Old profiles address a vertex. Fitted profiles anchor a joint to
// a triangle and store the two off-center barycentric coordinates.
export function surfaceCoordinate(positions,anchor,k){
  if(typeof anchor==='number')return positions[3*anchor+k]
  const [v,a,b,u,w]=anchor,x=positions[3*v+k]
  return x+u*(positions[3*a+k]-x)+w*(positions[3*b+k]-x)
}

export function updateHelpers(data,positions,joints,round=Number){
  const prev=joints.slice()
  for(const [i,src] of data.dependent){
    for(let c=0;c<3;c++){
      let v=0
      for(const [j,w] of src)v=round(v+round(prev[3*j+c]*round(w)))
      joints[3*i+c]=v
    }
  }
  for(const [v,j] of data.surface)for(let k=0;k<3;k++)joints[3*j+k]=surfaceCoordinate(positions,v,k)
}

// Evaluate every helper from the same incoming skeleton. This also lets
// callers rebind in place after a surface edit without accumulating offsets.
export function createBind(data){
  const nv=3*data.vertexCount,nj=3*data.jointNames.length
  return (positions,joints)=>{
    if(positions.length!==nv||joints.length!==nj)throw Error('Invalid bind dimensions')
    updateHelpers(data,positions,joints,Math.fround)
  }
}
