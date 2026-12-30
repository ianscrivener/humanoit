// A portable WebGL skinned mesh has four influences. Fitting on the
// animated surface keeps a small lip joint if it makes a large difference.
// The primary DNA files retain the complete original weight tables.
import {Matrix3,Matrix4,Vector3} from 'three'
import {HEAD,LEFT,RIGHT,LIDS,LASH} from '../head/archive.js'
import {poseRaw,mappedPoses} from './morphs.js'

const limit=24
// Minimise w'Gw subject to sum(w)=1, w>=0 and support size <=4.
// Eliminate the first weight, then use Schur complements of each leading
// minor. Testing the lower-dimensional faces handles boundary minimisers.
export function compactRows(rows,n,length,used,index,packed){
  used.fill(0,0,length)
  for(let a=0;a<n;a++)for(let k=0,o=a*length;k<length;k++)if(rows[o+k]!==0)used[k]=1
  let m=0
  for(let k=0;k<length;k++)if(used[k])index[m++]=k
  for(let a=0;a<n;a++)for(let t=0,o=a*length,q=a*m;t<m;t++)packed[q+t]=rows[o+index[t]]
  return m
}

let scratch
export function bestFour(G,n,w=new Float64Array(limit)){
  if(!scratch||scratch.size<n){
    const size=Math.max(limit,n)
    scratch={size,P:new Float64Array(size),F:new Float64Array(size),C:new Float64Array(size),
      H:new Float64Array(size),S:new Float64Array(size),E:new Float64Array(size*size)}
  }
  const {P,F,C,H,S,E}=scratch
  let best=Infinity,x=0,y=0,z=0,t=0,I=-1,J=-1,K=-1,L=-1
  for(let i=0;i<n;i++){
    const a=i*n,r=G[a+i]
    if(r<best){best=r;x=1;y=z=t=0;I=i;J=K=L=-1}
    for(let l=i+1;l<n;l++){
      P[l]=r-G[a+l]
      F[l]=G[l*n+l]-r+2*P[l]
    }
    for(let k=i+1;k<n;k++){
      const c=k*n,v=P[k]
      for(let l=k+1;l<n;l++)E[c+l]=G[c+l]-r+v+P[l]
    }
    for(let j=i+1;j<n;j++){
      const b=j*n,u=P[j],A=F[j]
      if(!(A>1e-15))continue
      const f=u/A,e=r-u*f
      if(f>0&&f<1&&e<best){best=e;x=1-f;y=f;z=t=0;I=i;J=j;K=L=-1}
      for(let l=j+1;l<n;l++){
        const q=G[b+l]-r+u+P[l],h=q/A
        C[l]=q;H[l]=h;S[l]=F[l]-q*h
      }
      for(let k=j+1;k<n;k++){
        const c=k*n,v=P[k],B=C[k],d=H[k],Q=F[k]-B*d
        if(!(Q>1e-15))continue
        const s=v-B*f,h=s/Q,g=f-d*h,beta=e-s*h
        if(g>0&&h>0&&g+h<1&&beta<best){
          best=beta;x=1-g-h;y=g;z=h;t=0;I=i;J=j;K=k;L=-1
        }
        for(let l=k+1;l<n;l++){
          const Ekl=E[c+l],Hl=H[l],U=Ekl-Hl*B,V=U/Q,W=S[l]-U*V
          if(!(W>1e-15))continue
          const R=P[l]-C[l]*g-Ekl*h,T=R/W
          if(T<=0||T>=1)continue
          const Z=h-V*T,Y=g+(d*V-Hl)*T,X=1-T-Z-Y
          if(X<=0||Y<=0||Z<=0)continue
          const err=beta-R*T
          if(err<best){best=err;x=X;y=Y;z=Z;t=T;I=i;J=j;K=k;L=l}
        }
      }
    }
  }
  w.fill(0)
  w[I]=x
  if(J>=0)w[J]=y
  if(K>=0)w[K]=z
  if(L>=0)w[L]=t
  return w
}
function vertices(m,space){
  const out=new Float32Array((LIDS+LASH)*3),p=new Vector3()
  out.set(m.positions.subarray(0,3*HEAD))
  for(const [key,offset] of [['teeth',HEAD],['eyeLeft',LEFT],['eyeRight',RIGHT],['lashes',LIDS]]){
    const positions=m.head[key]
    for(let i=0;i<positions.length;i+=3)p.fromArray(positions,i).applyMatrix4(space.model).toArray(out,3*offset+i)
  }
  return out
}
export async function reduceWeights(rig,b,m,settings,options={}){
  const {progress,lambda=1,fit=0.85,metric}=options
  const raw=mappedPoses(b.head).map(entry=>poseRaw(b.head.rawControls,entry.channels))
  const count=raw.length,dim=3*count,stride=12*count
  const pose=b.head.previewPose(settings),neutral=pose(new Float32Array(263)),target=new Float32Array(neutral.length)
  const ref=new Float32Array(neutral.length*count),posesWorld=new Float32Array(rig.bones.length*stride)
  const pos=vertices(m,rig.space)
  const p=new Vector3(),mat=new Matrix4()
  const rot=new Matrix3().setFromMatrix4(rig.space.root),extra=new Matrix3().setFromMatrix4(rig.space.model)
  try{
    for(let frame=0;frame<count;frame++){
      pose(raw[frame],target)
      for(let j=0;j<neutral.length;j+=3){
        p.set(target[j]-neutral[j],target[j+1]-neutral[j+1],target[j+2]-neutral[j+2])
        p.applyMatrix3(j<rig.space.faceEnd*3?rot:extra).multiplyScalar(1000).toArray(ref,j*count+frame*3)
      }
      rig.expression(raw[frame]);rig.root.updateMatrixWorld(true)
      for(let i=rig.count;i<rig.bones.length;i++){
        const e=mat.multiplyMatrices(rig.bones[i].matrixWorld,rig.skeleton.boneInverses[i]).elements
        for(let r=0;r<3;r++){
          const j=i*stride+12*frame+4*r
          posesWorld[j]=(e[r]-(r===0))*1000;posesWorld[j+1]=(e[r+4]-(r===1))*1000
          posesWorld[j+2]=(e[r+8]-(r===2))*1000;posesWorld[j+3]=e[r+12]*1000
        }
      }
      if(progress&&frame%12===0)await progress(.4*frame/count)
    }
  }finally{
    for(let i=rig.count;i<rig.bones.length;i++){
      const bone=rig.bones[i],rest=rig.bind[i]
      bone.position.copy(rest.position);bone.quaternion.copy(rest.quaternion);bone.scale.copy(rest.scale)
    }
    rig.root.updateMatrixWorld(true)
  }
  const G=new Float64Array(limit*limit),w=new Float64Array(limit)
  // Reuse the canonical expression samples to guard against overfitting
  // portable strand weights to the selected clip.
  if(rig.fiberFit)rig.fiberFit.reference={data:posesWorld,count}
  const rows=new Float64Array(dim*limit),pred=new Float64Array(dim)
  const packed=new Float64Array(dim*limit),used=new Uint8Array(dim),index=new Int32Array(dim)
  let changed=0,omitted=0
  for(let idx=0;idx<pos.length/3;idx++){
    if(progress&&idx%4096===0)await progress(.4+.6*idx/(pos.length/3))
    const top=rig.influences(idx),all=metric?.mix(idx,rig.full[idx])||rig.full[idx],n=Math.min(limit,all.length)
    if(n<2||all.every(a=>a[0]<rig.count))continue
    const j=idx*3,X=pos[j],Y=pos[j+1],Z=pos[j+2],at=idx*dim
    let max=0
    pred.fill(0)
    for(let a=0;a<all.length;a++){
      const [bone,weight]=all[a]
      for(let k=0,i=bone*stride;k<dim;k++,i+=4){
        const d=posesWorld[i]*X+posesWorld[i+1]*Y+posesWorld[i+2]*Z+posesWorld[i+3]
        pred[k]+=d*weight
        if(a<n)rows[a*dim+k]=d
        if(Math.abs(d)>max)max=Math.abs(d)
      }
    }
    if(max<.02&&(!metric||idx>=HEAD))continue
    for(let k=0;k<dim;k++)pred[k]+=fit*(ref[at+k]-pred[k])
    for(let a=0;a<n;a++)for(let k=0;k<dim;k++)rows[a*dim+k]-=pred[k]
    const moving=compactRows(rows,n,dim,used,index,packed)
    for(let a=0;a<n;a++){
      for(let c=0;c<=a;c++){
        let dot=0
        for(let k=0,x=a*moving,y=c*moving;k<moving;k++)dot+=packed[x+k]*packed[y+k]
        // Regularise towards the unmodified DNA weights. Give the body
        // portion of neck seams a high penalty to preserve body motion.
        const pa=!metric&&all[a][0]<rig.count?250:lambda,pc=!metric&&all[c][0]<rig.count?250:lambda
        G[a*n+c]=G[c*n+a]=dot+(a===c?pa:0)-pa*all[a][1]-pc*all[c][1]
      }
    }
    if(metric&&idx<HEAD)metric.add(idx,all,n,G,.45)
    bestFour(G,n,w)
    top.length=0
    for(let a=0;a<n;a++)if(w[a]>0)top.push([all[a][0],w[a]])
    top.sort((a,b)=>b[1]-a[1])
    if(!top.length||top.length>4||!top.every(item=>Number.isFinite(item[1])))throw Error('Unstable skin reduction')
    if(all.length>limit)omitted++
    changed++
  }
  return {changed,omitted}
}
