// Fit a translation correction to the original facial preview. Rotations,
// scales, the bind pose and the DNA stay unchanged. This conversion is local
// to a baked animation. The base pose evaluator remains the source of truth.
import {Matrix3,Matrix4,Vector3,Group} from 'three'
import {HEAD,LEFT,RIGHT,LIDS,LASH} from '../head/archive.js'
import {follower} from '../portrait/surface.js'
import {restDentition} from '../head/dental-envelope.js'
import {biteTransfer} from './dental-transfer.js'

// Sparse LDL' of the fixed skin-weight normal matrix. Factor once per clip,
// then solve three translation components at each key. Damping limits the
// motion of nearly redundant or weakly weighted joints.
export function factorSkin(matrix,n){
  const indices=[],values=[],start=new Uint32Array(n+1)
  const inv=new Float64Array(n),active=new Uint16Array(n)
  for(let i=0;i<n;i++)matrix[i*n+i]=matrix[i*n+i]*1.003+.02
  for(let k=0;k<n;k++){
    const o=k*n,d=matrix[o+k]
    if(!(d>0))throw Error('The animation skin matrix is singular.')
    const v=inv[k]=1/d
    let count=0
    for(let i=k+1;i<n;i++)if(Math.abs(matrix[o+i])>1e-14)active[count++]=i
    for(let a=0;a<count;a++){
      const i=active[a],f=matrix[o+i]*v
      indices.push(3*i);values.push(f)
      for(let b=a;b<count;b++){
        const j=active[b]
        matrix[i*n+j]-=f*matrix[o+j]
      }
    }
    start[k+1]=indices.length
  }
  const ids=new Uint16Array(indices),weights=new Float64Array(values)
  return rhs=>{
    for(let i=0;i<n;i++){
      const j=3*i,x=rhs[j],y=rhs[j+1],z=rhs[j+2]
      for(let t=start[i];t<start[i+1];t++){
        const k=ids[t],w=weights[t]
        rhs[k]-=w*x;rhs[k+1]-=w*y;rhs[k+2]-=w*z
      }
    }
    for(let i=n-1;i>=0;i--){
      const j=3*i
      let x=rhs[j]*inv[i],y=rhs[j+1]*inv[i],z=rhs[j+2]*inv[i]
      for(let t=start[i];t<start[i+1];t++){
        const k=ids[t],w=weights[t]
        x-=w*rhs[k];y-=w*rhs[k+1];z-=w*rhs[k+2]
      }
      rhs[j]=x;rhs[j+1]=y;rhs[j+2]=z
    }
    return rhs
  }
}
export function facialTransfer(rig,b,m,settings){
  const N=LIDS+LASH,n=rig.bones.length-rig.count
  const lower=m.head.layout?.jaws?.[1]
  const bite=settings?.faceFidelity===true&&lower&&biteTransfer(m.head)
  // A rigid pin represents many procedural crown vertices. Preserve their
  // registration while mixed weights in the lining follow soft tissue.
  const importance=new Float64Array(N).fill(1)
  if(bite)for(const [i,{start,end}] of restDentition(m.head).arches.entries()){
    const {ids}=m.head.layout.jaws[i]
    for(const id of ids)importance[HEAD+id]=(end-start)/ids.length
  }
  const matrix=new Float64Array(n*n),offsets=new Uint32Array(N+1)
  const keys=[],values=[]
  for(let i=0;i<N;i++){
    const row=rig.multi?rig.multi.face(i):rig.influences(i)
    for(const [joint,w] of row){
      const k=joint-rig.count
      if(k<0)continue
      keys.push(k);values.push(w)
      for(const [other,q] of row)if(other>=joint)matrix[k*n+other-rig.count]+=w*q*importance[i]
    }
    offsets[i+1]=keys.length
  }
  const solve=factorSkin(matrix,n),rhs=new Float64Array(n*3)
  const ids=new Uint16Array(keys),weights=new Float64Array(values)
  const u=new Vector3(),v=u.clone(),trans=new Matrix4()
  const pose=b.head.previewPose(settings),source=pose(new Float32Array(263)),dst=source.slice()
  const rot=new Matrix3().setFromMatrix4(rig.space.root)
  const extra=[['teeth',HEAD],['eyeLeft',LEFT],['eyeRight',RIGHT],['lashes',LIDS]]
  const points=new Float32Array(N*3),target=points.slice()
  points.set(m.positions.subarray(0,HEAD*3))
  const anchors=[m.head.anchor.slice(),m.head.anchor.slice()],group=new Group(),align=follower(b.anchor,group)
  let index=0
  for(const [name,start] of extra){
    const raw=m.head[name]
    for(let k=0;k<raw.length;k+=3)u.fromArray(raw,k).applyMatrix4(rig.space.model).toArray(points,k+start*3)
  }
  const driver=bite&&rig.influences(HEAD+lower.ids[0])[0][0]
  // The coupled attachment delta is relative to the native positions.
  // Keep that frame intact as the solver switches to fitted coordinates.
  const base=bite?points.slice():points
  if(bite)bite(points.subarray(HEAD*3,LEFT*3),rig.space.model)
  function desired(raw){
    // follower caches its reference by object identity. Alternate buffers
    // like the live animation player so each expression gets a fresh frame.
    const anchor=anchors[index^=1]
    pose(raw,dst)
    for(let j=0;j<HEAD*3;j+=3){
      u.fromArray(dst,j).sub(v.fromArray(source,j))
      v.fromArray(m.head.anchor,j).add(u).toArray(anchor,j)
      u.applyMatrix3(rot).add(v.fromArray(points,j)).toArray(target,j)
    }
    align(target,anchor)
    for(const [name,start] of extra){
      const ref=m.head[name]
      for(let k=0,j=start*3;k<ref.length;k+=3,j+=3){
        u.fromArray(dst,j).sub(v.fromArray(source,j))
        if(start<rig.space.faceEnd)u.applyMatrix3(rot).add(v.fromArray(base,j))
        else u.add(v.fromArray(ref,k)).applyMatrix4(group.matrix)
        u.toArray(target,j)
      }
    }
  }
  const mouth=target.subarray(HEAD*3,LEFT*3)
  const palette=new Float64Array(n*12)
  return function(raw,world,corrections){
    if(!raw.some(Boolean))return
    desired(raw)
    const clearance=bite&&bite(mouth,HEAD<rig.space.faceEnd?rig.space.model:group.matrix)
    for(let i=0;i<n;i++){
      const id=i+rig.count,delta=corrections[id]
      const a=trans.multiplyMatrices(world[id],rig.skeleton.boneInverses[id]).elements
      for(let row=0;row<3;row++){
        const j=12*i+4*row
        palette[j]=a[row]-(row===0);palette[j+1]=a[row+4]-(row===1);palette[j+2]=a[row+8]-(row===2)
        palette[j+3]=a[row+12]+delta.getComponent(row)
      }
    }
    rhs.fill(0)
    for(let i=0,j=0;i<N;i++,j+=3){
      const x=points[j],y=points[j+1],z=points[j+2]
      let a=target[j]-x,b=target[j+1]-y,c=target[j+2]-z
      for(let t=offsets[i];t<offsets[i+1];t++){
        const k=ids[t]*12,w=weights[t]
        a-=w*(palette[k]*x+palette[k+1]*y+palette[k+2]*z+palette[k+3])
        b-=w*(palette[k+4]*x+palette[k+5]*y+palette[k+6]*z+palette[k+7])
        c-=w*(palette[k+8]*x+palette[k+9]*y+palette[k+10]*z+palette[k+11])
      }
      for(let t=offsets[i];t<offsets[i+1];t++){
        const k=ids[t]*3,w=weights[t]*importance[i]
        rhs[k]+=a*w;rhs[k+1]+=b*w;rhs[k+2]+=c*w
      }
    }
    solve(rhs)
    for(let i=0;i<n;i++){
      u.fromArray(rhs,i*3)
      if(u.lengthSq()>1e-13)corrections[i+rig.count].add(u.clampLength(0,.008))
    }
    if(bite)corrections[driver].add(clearance)
  }
}
