import {supportedSurface} from './partial.js'
import {Matrix3,Quaternion,Vector3} from 'three'
import {HEAD,JOINTS} from '../../head/archive.js'
import {normals} from '../../math/mesh.js'
import {readFaceFitModel} from '../face-fit-model.js'
import {projectRegions} from '../face-projection.js'
import {applySkin} from '../fit-skeleton.js'
import {schedule,pinAnchors} from './config.js'
import {scanPoint,constrainPoint} from './anchors.js'

function startRegions(patches,seed){
  let cursor=0
  return patches.map(({modes})=>{
    const quaternion=new Quaternion(),translation=[0,0,0],weights=new Float64Array(modes)
    let scale=1
    if(seed){
      if(seed[cursor+8]!==modes)throw Error('Saved region does not match the facial model.')
      scale=seed[cursor]
      for(let c=0;c<3;c++)translation[c]=seed[cursor+1+c]
      quaternion.fromArray(seed,cursor+4).normalize()
      weights.set(seed.subarray(cursor+9,cursor+9+modes))
      cursor+=9+modes
    }
    return {scale,quaternion,translation,weights,details:[]}
  })
}

// The unknowns in one patch are its shape coefficients, local translation
// and infinitesimal rotation. Damping is relative to each column's norm.
function solve(a,b,damping){
  const n=b.length
  for(let i=0;i<n;i++){
    const k=i*n
    a[k+i]+=a[k+i]*damping+1e-9
    for(let j=0;j<=i;j++){
      let d=a[k+j]
      for(let t=0;t<j;t++)d-=a[k+t]*a[j*n+t]
      if(i===j)a[k+i]=Math.sqrt(d)
      else{
        a[k+j]=d/a[j*n+j]
        b[i]-=a[k+j]*b[j]
      }
    }
    b[i]/=a[k+i]
  }
  for(let i=n-1;i>=0;i--){
    for(let j=i+1;j<n;j++)b[i]-=a[j*n+i]*b[j]
    b[i]/=a[n*i+i]
  }
  if(!b.every(Number.isFinite))throw Error('The face constraints do not determine a stable fit.')
}

// Accumulate the lower triangle of the normal equations. Keep the order of
// the sums, since a saved fit has to reproduce the same coefficients.
function addRow(a,rhs,n,d,weight,error){
  for(let i=0,k=0;i<n;i++,k+=n){
    const f=weight*d[i]
    rhs[i]+=f*error
    for(let j=0;j<=i;j++)a[k+j]+=f*d[j]
  }
}
function addPoint(a,rhs,n,x,y,z,weight,ex,ey,ez){
  for(let i=0,k=0;i<n;i++,k+=n){
    const fx=weight*x[i],fy=weight*y[i],fz=weight*z[i]
    rhs[i]=rhs[i]+fx*ex+fy*ey+fz*ez
    for(let j=0;j<=i;j++)a[k+j]=a[k+j]+fx*x[j]+fy*y[j]+fz*z[j]
  }
}

// Each overlapping patch sees the same residual at a blended point.
// Weighting its local system by its share of that point gives a separable
// upper bound on the squared error of the combined displacement.
function update(p,mean,change,state,rows,prior,smooth,damping){
  const {ids,modes,pca,origin,projection}=p
  const {weights,translation,quaternion,scale}=state
  // The neck follows the body skeleton. Its shape can still change.
  const n=modes+(p.id==='neck'?0:6)
  const vec=()=>new Float64Array(n)
  const x=vec(),y=vec(),z=vec(),axis=vec(),a=new Float64Array(n*n),rhs=vec()
  const inv=quaternion.clone().conjugate(),u=new Vector3(),gap=new Vector3()
  if(n>modes)x[modes]=y[modes+1]=z[modes+2]=1
  for(let i=0;i<ids.length;i++){
    const v=ids[i]-JOINTS,w=p.weights[i]
    if(v<0||v>=HEAD||!w)continue
    const terms=rows[v],overlap=smooth&&w<1
    if(!terms&&!overlap)continue
    const k=3*i,t=3*ids[i],stride=3*ids.length
    for(let j=0,h=k;j<modes;j++,h+=stride){
      x[j]=scale*pca[h];y[j]=scale*pca[h+1];z[j]=scale*pca[h+2]
    }
    const px=mean[t]-origin[0],py=mean[t+1]-origin[1],pz=mean[t+2]-origin[2]
    const local=projection.points
    const lx=scale*(px+local[k]),ly=scale*(py+local[k+1]),lz=scale*(pz+local[k+2])
    if(n>modes){
      x[modes+4]=lz;x[modes+5]=-ly
      y[modes+3]=-lz;y[modes+5]=lx
      z[modes+3]=ly;z[modes+4]=-lx
    }
    if(terms)for(let h=0;h<terms.length;h+=5){
      u.fromArray(terms,h).applyQuaternion(inv)
      for(let j=0;j<n;j++)axis[j]=u.x*x[j]+u.y*y[j]+u.z*z[j]
      addRow(a,rhs,n,axis,w*terms[h+3],terms[h+4])
    }
    if(overlap){
      // A vertex with no correspondence still constrains continuity.
      // Stored translations use mm. The shape model uses cm.
      gap.set(px+change[t]-.1*translation[0],py+change[t+1]-.1*translation[1],
        pz+change[t+2]-.1*translation[2]).applyQuaternion(inv)
      addPoint(a,rhs,n,x,y,z,w*smooth,gap.x-lx,gap.y-ly,gap.z-lz)
    }
  }
  for(let j=0;j<modes;j++){
    a[j*n+j]+=prior;rhs[j]-=prior*weights[j]
  }
  solve(a,rhs,damping)
  for(let j=0;j<modes;j++)weights[j]+=rhs[j]
  if(n>modes){
    u.fromArray(rhs,modes).applyQuaternion(quaternion)
    translation[0]+=10*u.x;translation[1]+=10*u.y;translation[2]+=10*u.z
    const angle=u.fromArray(rhs,modes+3).length()
    if(angle)quaternion.multiply(new Quaternion().setFromAxisAngle(u.normalize(),angle)).normalize()
  }
}

export async function createFacePass(b,cfg,closest,frame){
  const {mean,mask,patches}=await readFaceFitModel()
  // The numerical archive is shared. Projection caches belong to this fit.
  const model={mean,patches:patches.map(p=>({...p,quant:new Float32Array(p.modes).fill(1),
    projection:{values:new Float64Array(p.modes),points:new Float32Array(3*p.ids.length)}}))}
  const regions=startRegions(patches,cfg.faceSeed)
  const faceData=new Float32Array(mean.length+patches.reduce((s,p)=>s+9+p.modes,0))
  const faceDeltaCm=new Float32Array(3*HEAD),metrics=new Float32Array(4)
  const camera=cfg.stages.find(s=>s.kind===1).camera
  const {state,rest,blend}=frame,scale=state[580],pins=[]
  for(let h=0;h<cfg.keypoints.length;h+=4)
    if(cfg.keypoints[h]<HEAD)pins.push(cfg.keypoints.subarray(h,h+4))
  let data
  function project(){
    faceData.set(projectRegions(model,regions,1))
    faceDeltaCm.set(faceData.subarray(3*JOINTS,3*(HEAD+JOINTS)))
    data=applySkin(state,rest,blend,faceDeltaCm)
  }
  function measure(offset){
    let sum=0,pin=0
    for(let i=0;i<HEAD;i++)sum+=closest(data,3*i).distance**2
    for(const [i,x,y,z] of pins){
      const [a,b,c]=scanPoint(data,i,pinAnchors.get(i))
      pin+=(x-a)**2+(y-b)**2+(z-c)**2
    }
    metrics[offset]=10*Math.sqrt(sum/HEAD)
    metrics[offset+1]=10*Math.sqrt(pin/(pins.length||1))
  }
  function advance(v,step){
    project()
    measure(0)
    for(let iter=1;iter<=v[0];iter++){
      const ratio=(iter-1)/Math.max(1,v[0]-1)
      const [icp,tolerance,compatibility,pin,prior,smooth]=[2,5,8,11,14,17].map(i=>schedule(v,i,ratio))
      const rows=new Array(HEAD),u=new Vector3(),m=new Matrix3()
      let cost=0,count=0
      // Pull each scan-space plane back through the blended skin. This
      // preserves its direction even at points influenced by several bones.
      function plane(i,x,y,z,w,nx,ny,nz){
        if(i>=HEAD||!w)return
        const k=3*i,r=(nx*(x-data[k])+ny*(y-data[k+1])+nz*(z-data[k+2]))/scale
        u.set(nx,ny,nz)
        if(blend)u.applyMatrix3(m.fromArray(blend,4*k).transpose())
        const row=rows[i]??=[]
        row.push(u.x,u.y,u.z,w,r)
        cost+=w*r*r
      }
      // Normalize dense matches to unit weight on the central face.
      // A manually placed pin has the support of a small neighborhood.
      if(icp){
        const normal=normals(data,b.triangles)
        for(let i=0;i<HEAD;i++){
          const k=3*i,hit=closest(data,k),{normal:n,point:p,distance}=hit
          if(distance>tolerance||n.dot(u.fromArray(normal,k))<compatibility)continue
          if(cfg.partialHead&&!supportedSurface(data,k,normal,hit))continue
          count++
          plane(i,p.x,p.y,p.z,icp/30*(.1+.9*mask[i]),n.x,n.y,n.z)
        }
      }
      for(const [i,x,y,z] of pins){
        const anchor=pinAnchors.get(i)
        constrainPoint(data,i,anchor,x,y,z,100*pin,plane,1,0,0)
        constrainPoint(data,i,anchor,x,y,z,100*pin,plane,0,1,0)
        constrainPoint(data,i,anchor,x,y,z,100*pin,plane,0,0,1)
      }
      cfg.camera?.constrain(data,null,camera,ratio,plane)
      for(const p of model.patches)
        update(p,mean,faceData,regions[p.index],rows,prior*.005,smooth*.05,v[1])
      project()
      step(iter,cost,count,data)
    }
    measure(2)
    let k=mean.length
    for(const {scale,translation,quaternion,weights} of regions){
      faceData.set([scale,...translation,...quaternion.toArray(),weights.length],k)
      faceData.set(weights,k+9)
      k+=9+weights.length
    }
  }
  return {advance,faceData,faceDeltaCm,metrics}
}
