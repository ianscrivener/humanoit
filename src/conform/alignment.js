import {Matrix4,Quaternion,Vector3} from 'three'

// Jacobi diagonalization of a real symmetric 4x4 matrix. The eigenvector
// with greatest eigenvalue is the best fit unit quaternion. This also
// handles half turns, where iteration starting at the identity can stall.
export function principalQuaternion(a){
  const basis=new Float64Array(16)
  for(let i=0;i<4;i++)basis[5*i]=1
  for(let sweep=0;sweep<16;sweep++){
    let changed=false
    for(let i=0;i<3;i++)for(let j=i+1;j<4;j++){
      const x=a[5*i],y=a[5*j],v=a[4*i+j]
      if(Math.abs(v)<=Number.EPSILON*(Math.abs(x)+Math.abs(y)))continue
      const tau=(y-x)/(2*v)
      const t=(tau<0?-1:1)/(Math.abs(tau)+Math.hypot(tau,1))
      const c=1/Math.hypot(t,1),s=c*t
      for(let k=0;k<4;k++){
        const p=4*k+i,q=4*k+j
        if(k!==i&&k!==j){
          const u=a[p],w=a[q]
          a[4*i+k]=a[p]=c*u-s*w
          a[4*j+k]=a[q]=s*u+c*w
        }
        const u=basis[p],w=basis[q]
        basis[p]=c*u-s*w
        basis[q]=s*u+c*w
      }
      a[4*i+j]=a[4*j+i]=0
      a[5*i]=x-t*v
      a[5*j]=y+t*v
      changed=true
    }
    if(!changed)break
  }
  let best=3
  for(let i=0;i<3;i++)if(a[5*i]>a[5*best])best=i
  return new Quaternion(basis[best],basis[4+best],basis[8+best],basis[12+best]).normalize()
}

// Weighted rotation means treat opposite quaternion signs as the same
// orientation. Add their outer products, then take the principal direction.
export function addRotation(moment,quaternion,weight){
  const q=quaternion.toArray()
  for(let i=0;i<4;i++)for(let j=0;j<4;j++)moment[i*4+j]+=q[i]*q[j]*weight
}

// Best proper rotation from the source-to-target cross covariance.
export function covarianceRotation([xx,xy,xz,yx,yy,yz,zx,zy,zz]){
  return principalQuaternion([
    xx-yy-zz,xy+yx,xz+zx,yz-zy,
    xy+yx,yy-xx-zz,yz+zy,zx-xz,
    xz+zx,yz+zy,zz-xx-yy,xy-yx,
    yz-zy,zx-xz,xy-yx,xx+yy+zz
  ])
}

// Similarity registration with Horn's absolute orientation method. Keep
// scale separate from the rigid matrix for saved registration records.
export function solveAlignment(source,target,{translation=true,rotation=true,scale=true,mask}={}){
  const invalid=()=>{throw Error('Cannot align this surface. Check the units and the mesh bounds.')}
  if(source.length!==target.length||!source.length||source.length%3||mask&&mask.length!==source.length/3)invalid()
  const matrix=new Matrix4()
  if(!translation)return {matrix:matrix.toArray(),scale:1}
  const a=new Vector3(),b=new Vector3(),u=new Vector3(),v=new Vector3()
  // The template centres are accumulated in the same float precision as
  // the stored points. Keep free-form scan marks at full input precision.
  const centerType=mask&&source instanceof Float32Array?Float32Array:Float64Array
  const centers=new centerType(6)
  let total=0
  for(let i=0;i<source.length;i+=3){
    const weight=mask?mask[i/3]:1
    if(!Number.isFinite(weight)||weight<0)invalid()
    total+=weight
    for(let k=0;k<3;k++){
      centers[k]+=weight*source[i+k]
      centers[k+3]+=weight*target[i+k]
    }
  }
  if(!total)invalid()
  for(let i=0;i<6;i++)centers[i]/=total
  a.fromArray(centers)
  b.fromArray(centers,3)
  const cov=new Float64Array(9)
  let left=0,right=0
  for(let i=0;i<source.length;i+=3){
    const weight=mask?mask[i/3]:1
    u.fromArray(source,i).sub(a)
    v.fromArray(target,i).sub(b)
    left+=weight*u.lengthSq()
    right+=weight*v.lengthSq()
    if(rotation){
      u.multiplyScalar(weight)
      cov[0]+=u.x*v.x;cov[1]+=u.x*v.y;cov[2]+=u.x*v.z
      cov[3]+=u.y*v.x;cov[4]+=u.y*v.y;cov[5]+=u.y*v.z
      cov[6]+=u.z*v.x;cov[7]+=u.z*v.y;cov[8]+=u.z*v.z
    }
  }
  if(!Number.isFinite(left+right)||Math.min(left,right)<=0)invalid()
  if(rotation){
    matrix.makeRotationFromQuaternion(covarianceRotation(cov))
  }
  const ratio=scale?Math.sqrt(right/left):1
  matrix.setPosition(b.addScaledVector(a.applyMatrix4(matrix),-ratio))
  if(!matrix.elements.every(Number.isFinite)||!(ratio>0))invalid()
  return {matrix:matrix.toArray(),scale:ratio}
}

export async function alignParts(input,base,{translation=true,rotation=true,scale=true,alignLoose=false}={}){
  const names=Object.keys(input)
  if(!names.length)throw Error('Select a head, eyes or teeth.')
  for(const name of names){
    if(!['head','teeth','eyeLeft','eyeRight'].includes(name)||!base[name]||base[name].length!==input[name]?.length||input[name].length>24049*3||input[name].length%3!==0)throw Error('Invalid facial template.')
  }
  const options={translation,rotation,scale}
  if(input.head?.length===24049*3&&translation){
    const {faceFitMask}=await import('./face-fit-model.js')
    options.mask=await faceFitMask()
  }
  const parts={},transforms={}
  // One head fit carries all attached surfaces. Loose eyes and teeth each
  // receive their own registration against the current neutral pose.
  for(const part of input.head?['head']:names){
    const settings=input.head||alignLoose?options:{}
    const fit=solveAlignment(input[part],base[part],part==='teeth'&&base.teethMask?
      {...settings,mask:base.teethMask}:settings)
    transforms[part]=fit
    const matrix=new Matrix4().fromArray(fit.matrix).scale(new Vector3().setScalar(fit.scale))
    for(const name of input.head?names:[part]){
      const points=Float32Array.from(input[name]),v=new Vector3()
      if(!input.head||translation){
        for(let i=0;i<points.length;i+=3)v.fromArray(points,i).applyMatrix4(matrix).toArray(points,i)
      }
      if(!points.every(Number.isFinite))throw Error('Invalid aligned points.')
      // A legacy template can contain a different tongue in these slots.
      // Never save it as a sculpt on the generated surface.
      if(name==='teeth'&&base.teethMask)for(let id=0;id<base.teethMask.length;id++){
        if(!base.teethMask[id])points.set(base.teeth.subarray(3*id,3*id+3),3*id)
      }
      parts[name]=points
    }
  }
  return {parts,transforms}
}
