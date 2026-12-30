// The saved index is a stable pin ID and the first corner of its triangle.
// Old profiles and arbitrary vertex constraints have no extra support.
export function anchorTable(marks,count,headCount){
  const anchors=new Map()
  for(const {index,anchor} of marks){
    if(anchor===undefined)continue
    if(!Array.isArray(anchor)||anchor.length!==4)throw Error('Invalid scan anchor')
    const [j,k,u,v]=anchor
    if(![index,j,k].every(i=>Number.isInteger(i)&&i>=0&&i<count&&(i<headCount)===(index<headCount))||
       new Set([index,j,k]).size!==3||!(u>0&&v>0&&u+v<.5)||!Number.isFinite(u+v)||anchors.has(index))
      throw Error('Invalid scan support')
    anchors.set(index,anchor)
  }
  return anchors
}

export function scanPoint(p,i,anchor){
  const a=3*i
  if(!anchor)return [p[a],p[a+1],p[a+2]]
  const [j,k,u,v]=anchor,b=3*j,c=3*k
  return [0,1,2].map(d=>p[a+d]+u*(p[b+d]-p[a+d])+v*(p[c+d]-p[a+d]))
}

// Each solver row acts on one vertex. Translate the patch by the common
// residual, splitting its weight to preserve both cost and first derivative.
export function constrainPoint(p,i,anchor,x,y,z,w,add,nx=0,ny=0,nz=0){
  if(!anchor)return add(i,x,y,z,w,nx,ny,nz)
  const [j,k,u,v]=anchor,[a,b,c]=scanPoint(p,i,anchor)
  function corner(id,f){
    const t=3*id
    add(id,p[t]+(x-a),p[t+1]+(y-b),p[t+2]+(z-c),w*f,nx,ny,nz)
  }
  corner(i,1-u-v);corner(j,u)
  if(v)corner(k,v)
}

// Solve the rank-one positional penalty together with the surface prior
// on all three corners. A hard pin reaches its target in one update.
export function pullPoint(goal,i,anchor,target,pin,strength){
  const [j,k,u,v]=anchor??[i,i,0,0],a=1-u-v
  const point=scanPoint(goal,i,anchor)
  const gain=pin/(strength+pin*(a*a+u*u+v*v))
  for(let d=0;d<3;d++){
    const shift=(target[d]-point[d])*gain
    goal[3*i+d]+=a*shift
    if(anchor){goal[3*j+d]+=u*shift;goal[3*k+d]+=v*shift}
  }
}
