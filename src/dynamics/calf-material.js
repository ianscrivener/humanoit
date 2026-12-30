import {determinant} from './tissue-mesh.js'

// Components of the through-thickness chord along the two tangents
// of the rotating fascial surface. Rigid rotations contribute no slip.
function chord(p,a,b,c,d,uv){
  const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
  let u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2]
  const l=p[d]-p[a],m=p[d+1]-p[a+1],n=p[d+2]-p[a+2]
  const r=x*x+y*y+z*z,dot=(x*u+y*v+z*w)/r
  u-=dot*x;v-=dot*y;w-=dot*z
  uv[0]=(x*l+y*m+z*n)/Math.sqrt(r)
  uv[1]=(u*l+v*m+w*n)/Math.sqrt(u*u+v*v+w*w)
}

export function calfMaterial({nodes,cells,node,rows,sides},fit){
  const {rest,modes,free}=fit
  const steps=[],planes=[]
  const at=(j,i,r=2)=>3*node(j,i,r)
  for(let j=0;j<rows;j++)for(let i=0;i<sides;i++){
    const a=at(j,i),b=at(j,i+1),c=at(j+1,i),d=at(j,i,3)
    const uv=[]
    chord(rest,a,b,c,d,uv)
    planes.push({a,b,c,d,uv})
  }
  const initial=[0,0,0]
  let plane=-1
  for(let i=0;i<cells.length;i++){
    const {ids,volume,glide,cover,bulk}=cells[i]
    const a=3*ids[0],b=3*ids[1],c=3*ids[2],d=3*ids[3]
    const label=glide?1:cover?2:0
    if(glide&&i%6===0)plane++
    const det=determinant(rest,a,b,c,d)
    initial[label]+=volume
    steps.push({a,b,c,d,label,volume,inv:1/det,bulk,plane:glide?plane:-1})
  }
  const p=rest.slice(),uv=new Float64Array(2)
  const offsets=new Float64Array(modes[0].length)
  function expand(q){
    // Project contiguous columns into a free-coordinate displacement.
    // Preserve the modal summation order for each coordinate.
    offsets.fill(0)
    for(let k=0;k<q.length;k+=2){
      const a=modes[k],b=modes[k+1]??a,u=q[k],v=q[k+1]??0
      for(let j=0;j<offsets.length;j++)offsets[j]=offsets[j]+u*a[j]+v*b[j]
    }
    let magnitude=0
    for(let i=0;i<nodes.length;i++){
      const j=free[i]
      if(j<0)continue
      const x=offsets[j],y=offsets[j+1],z=offsets[j+2]
      p[3*i]=rest[3*i]+x;p[3*i+1]=rest[3*i+1]+y;p[3*i+2]=rest[3*i+2]+z
      magnitude=Math.max(magnitude,x*x+y*y+z*z)
    }
    return Math.sqrt(magnitude)
  }
  function inspect(q,details=false){
    const magnitude=expand(q),volumes=[0,0,0]
    const pressures=details?new Float64Array(planes.length):null
    const sliding=details?new Float64Array(planes.length):null
    let slip=0,peak=0,squeeze=0,minJ=Infinity,maxJ=0,pressure=0,size=0
    for(let i=0;i<steps.length;i++){
      const {a,b,c,d,label,volume,inv,bulk,plane}=steps[i]
      const det=determinant(p,a,b,c,d)*inv
      minJ=Math.min(minJ,det);maxJ=Math.max(maxJ,det)
      volumes[label]+=volume*det
      if(plane<0)continue
      // Volumetric part of the Cauchy stress. The signed field retains
      // tension; only positive squeeze contributes to vascular pressure.
      pressure-=.001*bulk*Math.log(Math.max(.01,det))/Math.max(.01,det)
      size+=volume
      if(i%6!==5)continue
      if(details)pressures[plane]=pressure/size
      peak=Math.max(peak,pressure/size)
      squeeze+=Math.max(0,pressure);pressure=0;size=0
      const face=planes[plane]
      chord(p,face.a,face.b,face.c,face.d,uv)
      const x=uv[0]-face.uv[0],y=uv[1]-face.uv[1]
      slip=Math.max(slip,x*x+y*y)
      if(details)sliding[plane]=Math.sqrt(x*x+y*y)
    }
    const volumeRatio=volumes.map((v,i)=>v/initial[i])
    const result={peak,mean:squeeze/initial[1],slip:Math.sqrt(slip),minJ,maxJ,
      volumeRatio,magnitude}
    if(details)Object.assign(result,{positions:p.slice(),sliding,pressures})
    return result
  }
  return {inspect,expand,positions:p}
}
