import {Matrix4} from 'three'
import {bestFour} from './reduce.js'
import {fiberResidual} from './fiber-residual.js'

// A barycentric skin root touches up to twelve exported influences. Dropping
// the eight smallest loses motion if one of them is a moving lip joint.
// Fit the four slots to the deformed triangle, using the same non-negative,
// sum-to-one solver as the body. All trajectory errors below are in mm.
const limit=12
// Cover short expression sweeps in full. Bound longer clips to about
// 14 MiB of joint samples at the current full facial rig size.
const sampleLimit=256

function trajectories({count,data}){
  const dim=count*3,rows=new Float64Array(limit*dim),target=new Float64Array(dim)
  const errors=new Float64Array(dim)
  let peak=0
  function project(dst,offset,bone,x,y,z,amount){
    for(let j=0,i=bone*dim*4;j<dim;j++,i+=4)
      dst[offset+j]+=amount*(data[i]*x+data[i+1]*y+data[i+2]*z+data[i+3])
  }
  function fill(skin,{indices,weights},joints){
    const {position,skinWeight,skinIndex}=skin
    target.fill(0)
    let x=0,y=0,z=0
    for(let i=0;i<3;i++){
      const v=indices[i],a=position.getX(v),b=position.getY(v),c=position.getZ(v)
      x+=weights[i]*a;y+=weights[i]*b;z+=weights[i]*c
      for(let j=4*v;j<4*v+4;j++){
        const w=weights[i]*skinWeight.array[j]
        if(w>0)project(target,0,skinIndex.array[j],a,b,c,w)
      }
    }
    for(let i=0;i<joints.length;i++){
      rows.set(target,i*dim)
      project(rows,i*dim,joints[i],x,y,z,-1)
    }
  }
  function worst(w,n){
    errors.fill(0)
    for(let i=0;i<n;i++)if(w[i]){
      for(let k=0;k<dim;k++)errors[k]+=w[i]*rows[i*dim+k]
    }
    let max=0
    for(let k=0;k<dim;k+=3){
      const e=errors[k]**2+errors[k+1]**2+errors[k+2]**2
      if(e>max){max=e;peak=k}
    }
    return Math.sqrt(max)
  }
  function emphasize(out,n){
    for(let a=0;a<n;a++)for(let b=0;b<=a;b++){
      const i=a*dim+peak,j=b*dim+peak
      const dot=rows[i]*rows[j]+rows[i+1]*rows[j+1]+rows[i+2]*rows[j+2]
      out[a*n+b]=out[b*n+a]=out[a*n+b]+.16*dot
    }
  }
  function gram(out,n){
    for(let a=0;a<n;a++)for(let b=0;b<=a;b++){
      let dot=0
      for(let k=0,i=a*dim,j=b*dim;k<dim;k++)dot+=rows[i+k]*rows[j+k]
      out[a*n+b]=out[b*n+a]=dot/count
    }
  }
  return {fill,worst,gram,emphasize,errors}
}

// With no selected animation, include the body solver's pose sweep. Facial
// branches rooted in different neck joints can move alike on expressions
// alone, yet separate considerably during a head turn.
function poseSweep(rig,reference,basis){
  if(!basis?.length)return reference
  const count=reference.count+basis.length
  const data=new Float32Array(12*count*rig.bones.length)
  const parent=new Map(),stride=12*reference.count
  for(const [i,bone] of rig.bones.entries()){
    const owner=i<rig.count?i:parent.get(bone.parent)
    parent.set(bone,owner)
    let p=12*i*count
    data.set(reference.data.subarray(i*stride,(i+1)*stride),p)
    p+=stride
    for(const pose of basis)for(let j=0;j<12;j++)
      data[p++]=(pose[12*owner+j]-(j%5===0?1:0))*1000
  }
  return {data,count,basis:'poses'}
}

function optimizer(samples,reference){
  const clip=trajectories(samples),poses=reference&&trajectories(reference)
  const regularizers=poses?[.02,.001,.00005,0]:[0]
  const A=new Float64Array(limit*limit),B=A.slice(),G=A.slice()
  const prior=new Float64Array(limit),old=prior.slice(),next=prior.slice(),best=prior.slice()
  const stats={basis:samples.total?'clip':samples.basis??'expressions',frames:samples.total??samples.count,
    samples:samples.count,changed:0,peakBeforeMm:0,peakAfterMm:0}
  function fit({skin,geometry,bindings,stride},r,residual){
    const binding=bindings[r],{indices,weights}=binding
    const {skinIndex,skinWeight}=geometry.attributes
    const joints=[]
    prior.fill(0)
    for(let i=0;i<3;i++)for(let k=4*indices[i];k<4*indices[i]+4;k++){
      const bone=skin.skinIndex.array[k],w=skin.skinWeight.array[k]*weights[i]
      if(w<=0)continue
      let id=joints.indexOf(bone)
      if(id<0)id=joints.push(bone)-1
      prior[id]+=w
    }
    const n=joints.length,first=4*stride*r
    old.fill(0)
    for(let k=first;k<first+4;k++)if(skinWeight.array[k]>0)
      old[joints.indexOf(skinIndex.array[k])]=skinWeight.array[k]
    clip.fill(skin,binding,joints)
    const before=clip.worst(old,n)
    stats.peakBeforeMm=Math.max(stats.peakBeforeMm,before)
    let after=before
    if(n>1&&before>.005){
      clip.gram(A,n)
      poses?.fill(skin,binding,joints)
      poses?.gram(B,n)
      // Prefer weights that also follow the canonical expression set.
      // Where a clip still drifts, try a closer fit and check its worst
      // sampled error before replacing the original row.
      for(const regularization of regularizers){
        for(let i=0;i<n;i++)for(let j=0;j<n;j++){
          const k=i*n+j
          // A small squared distance to the unreduced weight vector
          // resolves ties when multiple joints have identical motion.
          G[k]=A[k]+regularization*B[k]+.0004*((i===j?1:0)-prior[i]-prior[j])
        }
        bestFour(G,n,next)
        const error=clip.worst(next,n)
        if(error<after){
          best.set(next)
          after=error
        }
        if(after<.035)break
      }
      // A brief blink can contribute little to the average. Give extra
      // weight to whichever sample moved furthest on the previous fit,
      // retaining only candidates that reduce the peak across the clip.
      if(after>.055){
        clip.worst(after<before?best:old,n)
        for(let i=0;i<16&&after>.055;i++){
          clip.emphasize(G,n)
          bestFour(G,n,next)
          const error=clip.worst(next,n)
          if(error<after){best.set(next);after=error}
        }
      }
    }
    stats.peakAfterMm=Math.max(stats.peakAfterMm,after)
    if(after<before){
      const row=[]
      for(let i=0;i<n;i++)if(best[i]>0)row.push([joints[i],best[i]])
      row.sort((a,b)=>b[1]-a[1])
      for(let v=first;v<first+4*stride;v+=4)for(let k=0;k<4;k++){
        skinIndex.array[v+k]=row[k]?.[0]??0
        skinWeight.array[v+k]=row[k]?.[1]??0
      }
      stats.changed++
    }
    // Invert the final skin row, including any fitted change above.
    if(residual&&after>.055){
      clip.worst(after<before?best:old,n)
      residual.add(r,clip.errors)
    }
  }
  return {fit,stats}
}

export function portableFiberFit(rig,basis){
  const layers=[],matrix=new Matrix4()
  let samples,next=0
  return {
    add(geometry,skin,bindings,stride){layers.push({geometry,skin,bindings,stride})},
    sample(frame,total,time=frame){
      if(!layers.length)return
      const count=Math.min(sampleLimit,total)
      if(frame!==Math.round(next*(total-1)/Math.max(1,count-1)))return
      samples??={count,total,times:new Float32Array(count),data:new Float32Array(rig.bones.length*count*12)}
      samples.times[next]=time
      rig.root.updateMatrixWorld(true)
      for(let i=0;i<rig.bones.length;i++){
        const m=matrix.multiplyMatrices(rig.bones[i].matrixWorld,rig.skeleton.boneInverses[i]).elements
        const offset=(i*count+next)*12
        for(let r=0;r<3;r++)for(let c=0;c<4;c++)
          samples.data[offset+r*4+c]=(m[c*4+r]-(r===c?1:0))*1000
      }
      next++
    },
    async finish(progress,clip,out){
      if(!layers.length||!samples&&!this.reference?.count)return
      // Without a clip, reuse the body solver's existing expression sweep.
      const {fit,stats}=optimizer(samples??poseSweep(rig,this.reference,basis),samples?this.reference:null)
      for(const layer of layers){
        const mesh=clip&&out?.children.find(o=>o.geometry===layer.geometry)
        const residual=mesh&&samples&&fiberResidual(mesh,samples,clip,layer.stride)
        for(let i=0;i<layer.bindings.length;i++){
          if(progress&&i%2048===0)await progress('Fitting facial hair motion…')
          fit(layer,i,residual)
        }
        const info=residual?.finish()
        if(info)stats.correctionChannels=(stats.correctionChannels??0)+info.channels
      }
      layers.length=0
      samples=this.reference=null
      return stats
    }
  }
}
