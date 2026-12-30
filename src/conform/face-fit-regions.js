import {Matrix4,Quaternion,Vector3} from 'three'
import {JOINTS} from '../head/archive.js'

// In centimetres, minimize the squared observation residual plus a penalty
// on PCA coefficients and on separation between regions at shared points.
// The latter two weights were calibrated on known template fits.
const prior=.1,agreement=.5
const vector=n=>new Float64Array(n)
function dot(x,y){
  let sum=0
  for(let i=0;i<x.length;i++)sum+=x[i]*y[i]
  return sum
}

// Keep the large XYZ products in a separate loop. Each basis column is
// packed as floats while the normal equation is accumulated in doubles.
function dotColumn(values,column){
  let x=0,y=0,z=0
  for(let i=0;i<values.length;i+=3){
    x+=values[i]*column[i]
    y+=values[i+1]*column[i+1]
    z+=values[i+2]*column[i+2]
  }
  return x+y+z
}

// Solve in each region's local frame. Scale belongs to the preceding
// alignment step. The neck can change shape but its frame stays attached.
function region(p,mean,offset){
  const {ids,modes,pca,weights,origin}=p,n=ids.length*3
  const columns=Array.from({length:modes},(_,i)=>pca.subarray(n*i,n*(i+1)))
  const base=vector(n)
  for(let i=0;i<ids.length;i++){
    for(let c=0;c<3;c++)base[3*i+c]=mean[3*ids[i]+c]-origin[c]
  }
  if(p.id!=='neck'){
    for(let c=0;c<6;c++){
      const col=new Float32Array(n)
      if(c<3)for(let k=c;k<n;k+=3)col[k]=1
      columns.push(col)
    }
  }
  return {ids,weights,modes,offset,columns,base,border:p.border,local:vector(n),world:vector(n),
    rotation:new Quaternion(),shift:new Vector3(),frame:new Matrix4(),
    diagonal:vector(n),factor:vector(columns.length**2)}
}

function combine(out,columns,x,offset,count){
  out.fill(0)
  for(let j=0;j<count;j++){
    const w=x[offset+j],col=columns[j]
    if(w)for(let k=0;k<out.length;k+=3){
      out[k]+=w*col[k]
      out[k+1]+=w*col[k+1]
      out[k+2]+=w*col[k+2]
    }
  }
}

// The block diagonal of the normal matrix is small and positive definite.
// Its Cholesky factors precondition the global solve. Only the last three
// columns (infinitesimal rotations) change as the local shape develops.
function factorRegion(block,first){
  const {columns,diagonal,factor:l,local,modes}=block
  const n=columns.length
  if(n>modes){
    const [rx,ry,rz]=columns.slice(-3)
    for(let k=0;k<local.length;k+=3){
      const x=local[k],y=local[k+1],z=local[k+2]
      rx[k+1]=-z;rx[k+2]=y
      ry[k]=z;ry[k+2]=-x
      rz[k]=-y;rz[k+1]=x
    }
  }
  for(let i=first?0:modes+3;i<n;i++){
    const col=columns[i]
    for(let k=0;k<local.length;k++)local[k]=diagonal[k]*col[k]
    for(let j=0;j<=i;j++){
      let value=dotColumn(local,columns[j])
      if(i===j&&i<modes)value+=prior
      for(let t=0;t<j;t++)value-=l[i*n+t]*l[j*n+t]
      l[i*n+j]=i===j?Math.sqrt(Math.max(value,1e-12)):value/l[j*n+j]
    }
  }
}

function precondition(blocks,r,z){
  for(const {offset,columns,factor:l} of blocks){
    const n=columns.length
    for(let i=0;i<n;i++){
      let value=r[offset+i]
      for(let j=0;j<i;j++)value-=l[i*n+j]*z[offset+j]
      z[offset+i]=value/l[i*n+i]
    }
    for(let i=n-1;i>=0;i--){
      let value=z[offset+i]
      for(let j=i+1;j<n;j++)value-=l[j*n+i]*z[offset+j]
      z[offset+i]=value/l[i*n+i]
    }
  }
  return dot(r,z)
}

// Apply a Gauss-Newton step by conjugate gradients without materializing
// dense cross-region derivatives for all overlapping points.
function solveStep(blocks,normal,gradient){
  const n=gradient.length,x=vector(n),z=vector(n),q=vector(n)
  const r=gradient.map(v=>-v)
  let energy=precondition(blocks,r,z)
  const direction=z.slice(),limit=Math.max(1e-8,energy*1e-5)
  for(let pass=0;pass<60&&energy>limit;pass++){
    normal(direction,q)
    const step=energy/dot(direction,q)
    for(let i=0;i<n;i++){
      x[i]+=step*direction[i]
      r[i]-=step*q[i]
    }
    const next=precondition(blocks,r,z),beta=next/energy
    for(let i=0;i<n;i++)direction[i]=z[i]+beta*direction[i]
    energy=next
  }
  return x
}

export function fitRegions({mean,patches,mask},observed,target){
  let size=0
  const blocks=patches.map(p=>{
    const b=region(p,mean,size)
    size+=b.columns.length
    return b
  })
  const weights=vector(size),gradient=vector(size)
  const count=new Uint8Array(observed.length),confidence=vector(observed.length)
  // A feather sample contributes to the projected position, but is
  // extrapolated from a neighbour. It is not an independent observation
  // and must not impose a second full-strength continuity constraint.
  for(const b of blocks)for(let i=0;i<b.ids.length;i++)if(!b.border?.[i])count[b.ids[i]]++
  for(let v=JOINTS;v<count.length;v++)confidence[v]=observed[v]*(mask[v-JOINTS]??1)**2
  for(const b of blocks){
    for(let i=0;i<b.ids.length;i++){
      const v=b.ids[i],w=b.weights[i]
      const d=confidence[v]*w*w+(b.border?.[i]?0:agreement*observed[v]*(count[v]-1))
      b.diagonal.fill(d,3*i,3*i+3)
    }
  }

  const change=vector(mean.length),sum=vector(mean.length)
  // A point can participate in multiple regions. Track both its blended
  // displacement and the sum needed for all pairwise continuity errors.
  function project(parameters,pose){
    change.fill(0)
    sum.fill(0)
    for(const b of blocks){
      const {ids,columns,offset,modes,base,local,world,shift}=b
      const m=b.frame.makeRotationFromQuaternion(b.rotation).elements
      combine(local,columns,parameters,offset,pose?modes:columns.length)
      if(pose)for(let k=0;k<local.length;k++)local[k]+=base[k]
      for(let i=0;i<ids.length;i++){
        const j=3*ids[i],k=3*i,w=b.weights[i]
        const x=local[k],y=local[k+1],z=local[k+2]
        world[k]=m[0]*x+m[4]*y+m[8]*z+(pose?shift.x-base[k]:0)
        world[k+1]=m[1]*x+m[5]*y+m[9]*z+(pose?shift.y-base[k+1]:0)
        world[k+2]=m[2]*x+m[6]*y+m[10]*z+(pose?shift.z-base[k+2]:0)
        for(let c=0;c<3;c++){
          change[j+c]+=w*world[k+c]
          if(!b.border?.[i])sum[j+c]+=world[k+c]
        }
      }
    }
  }

  // For displacements u₁…uₙ at the same vertex, the derivative of half
  // the sum of squared pairwise distances at uᵢ is n*uᵢ - sum(u).
  function normal(parameters,out,pose=false,first=false){
    project(parameters,pose)
    if(pose)for(const b of blocks)factorRegion(b,first)
    for(let k=0;k<change.length;k++)change[k]=confidence[(k/3)|0]*(change[k]-(pose?target[k]:0))
    for(const b of blocks){
      const {ids,columns,offset,modes,local,world}=b,m=b.frame.elements
      for(let i=0;i<ids.length;i++){
        const v=ids[i],j=3*v,k=3*i,w=b.weights[i],s=b.border?.[i]?0:agreement*observed[v]
        const x=w*change[j]+s*(count[v]*world[k]-sum[j])
        const y=w*change[j+1]+s*(count[v]*world[k+1]-sum[j+1])
        const z=w*change[j+2]+s*(count[v]*world[k+2]-sum[j+2])
        local[k]=m[0]*x+m[1]*y+m[2]*z
        local[k+1]=m[4]*x+m[5]*y+m[6]*z
        local[k+2]=m[8]*x+m[9]*y+m[10]*z
      }
      for(let j=0;j<columns.length;j++){
        out[offset+j]=dotColumn(local,columns[j])+(j<modes?prior*parameters[offset+j]:0)
      }
    }
  }

  for(let pass=0;pass<6;pass++){
    normal(weights,gradient,true,pass===0)
    const step=solveStep(blocks,normal,gradient)
    if(-dot(step,gradient)<1e-7)break
    for(const {offset,modes,columns,rotation,shift} of blocks){
      for(let i=offset;i<offset+modes;i++)weights[i]+=step[i]
      if(columns.length===modes)continue
      const k=offset+modes,axis=new Vector3().fromArray(step,k+3),angle=axis.length()
      shift.add(new Vector3().fromArray(step,k).applyQuaternion(rotation))
      if(angle)rotation.multiply(new Quaternion().setFromAxisAngle(axis.normalize(),angle)).normalize()
    }
  }
  project(weights,true)
  return {change,patches:blocks.map(({rotation,shift,offset,modes})=>[
    1,10*shift.x,10*shift.y,10*shift.z,...rotation.toArray(),...weights.subarray(offset,offset+modes)
  ])}
}
