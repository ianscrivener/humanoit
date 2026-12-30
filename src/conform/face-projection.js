import {predict} from '../character/student.js'
import {sculptOrigin} from '../character/sculpt-blend.js'
import {Matrix4,Quaternion} from 'three'

// Bind the full precision fitting data to this editor's landmark rows.
// The projection cache belongs to the head instance, never the shared data.
export function bindFaceModel(db,model){
  const {mean}=model
  const patches=model.patches.map((p,i)=>{
    const template=db.patches[i]
    if(template?.id!==p.id||template.modes!==p.modes||template.ids.length!==p.ids.length||
      !template.ids.every((v,k)=>v===p.ids[k]))throw Error('Face regions do not match the loaded template.')
    const origin=sculptOrigin(p,mean,true)
    return {...p,origin:template.fitOrigin??origin,row:template.row,quant:new Float32Array(p.modes).fill(1)}
  })
  return {patches,mean,best:db.best,markerSamples:db.markerSamples}
}

export function blendPatch(p,state,sources,mode,relative,meanRotation,reference=state){
  const out=state[p.index]
  const sum=sources.reduce((a,t)=>a+t.weight,0)
  if(!(sum>0))return
  const norm=Math.max(1,sum),opacity=Math.min(1,sum)
  // In placement/volume mode size belongs to local shape. The original
  // proportions/features split keeps size with the patch transform.
  if(mode!=='proportions'&&mode!=='placement'){
    const details=[]
    function append(list,w){
      if(w)for(const {patch,amount} of list)details.push({patch,amount:amount*w})
    }
    append(out.details,1-opacity)
    for(const {src,weight} of sources)append(src[p.index].details,weight/norm)
    out.details=details
    for(let i=0;i<out.weights.length;i++){
      let x=out.weights[i]*(1-opacity)
      for(const {src,weight} of sources)x+=src[p.index].weights[i]*weight/norm
      out.weights[i]=x
    }
  }
  if(mode==='features')return
  if(mode!=='placement'){
    let scale=out.scale*(1-opacity)
    for(const {src,weight} of sources)scale+=src[p.index].scale*weight/norm
    out.scale=scale
  }
  if(mode==='volume')return
  const q=meanRotation||new Quaternion(0,0,0,0)
  const delta=[0,0,0]
  for(const {src,weight} of sources){
    const w=weight/norm,t=src[p.index]
    const rot=t.quaternion
    if(!meanRotation){q.x+=rot.x*w;q.y+=rot.y*w;q.z+=rot.z*w;q.w+=rot.w*w}
    for(let k=0;k<3;k++){
      let d=t.translation[k]-out.translation[k]
      if(relative&&p.neighbours.length){
        for(const j of p.neighbours)d+=(reference[j].translation[k]-src[j].translation[k])/p.neighbours.length
      }
      delta[k]+=w*d
    }
  }
  for(let k=0;k<3;k++)out.translation[k]+=delta[k]
  out.quaternion.slerp(meanRotation??q.normalize(),opacity)
}

// A transform drag only rotates a patch's previously evaluated local
// shape. Keep one projection per patch and update it only after a sculpt
// or blend changes the coefficients. This cache never escapes the model.
function projection(p,weights,active){
  const {pca,quant}=p,n=p.ids.length*3
  if(!p.projection)p.projection={values:new Float64Array(p.modes),points:new Float32Array(n)}
  const {values,points}=p.projection
  let needsUpdate=false
  for(let i=0;i<weights.length;i++)if(values[i]!==weights[i]){needsUpdate=true;break}
  if(needsUpdate){
    values.set(weights)
    points.fill(0)
    if(active&&p.student){
      p.projection.buffer??=new Float64Array(n)
      points.set(predict(p.student,weights,p.projection.buffer))
    }else if(active)for(let j=0;j<weights.length;j++){
      const w=weights[j]*quant[j]
      if(!w)continue
      for(let k=0,off=j*n;k<n;k++)points[k]+=pca[off+k]*w
    }
  }
  return points
}

export function projectRegions(db,state,detailScale,strength=1){
  const change=new Float32Array(db.mean.length)
  const matrix=new Matrix4()
  for(const p of db.patches){
    const {weights,quaternion,scale,translation,details}=state[p.index]
    const {ids,origin}=p
    const active=weights.some(w=>w!==0)
    if(!active&&!details.length&&scale===1&&quaternion.w===1&&!translation.some(x=>x))continue
    const n=ids.length*3
    const predicted=projection(p,weights,active)
    const local=details.length?predicted.slice():predicted
    for(const {patch,amount} of details){
      const w=patch.unit*amount*detailScale
      if(w)for(let k=0;k<n;k++)local[k]+=patch.offsets[k]*w
    }
    const r=matrix.makeRotationFromQuaternion(quaternion).elements
    const [tx,ty,tz]=translation.map(x=>x*.1)
    for(let i=0,k=0;i<ids.length;i++,k+=3){
      const t=3*ids[i],w=p.weights[i]*strength
      const a=db.mean[t]-origin[0],b=db.mean[t+1]-origin[1],c=db.mean[t+2]-origin[2]
      const x=local[k]+a,y=local[k+1]+b,z=local[k+2]+c
      change[t]+=w*(tx+scale*(r[0]*x+r[4]*y+r[8]*z)-a)
      change[t+1]+=w*(ty+scale*(r[1]*x+r[5]*y+r[9]*z)-b)
      change[t+2]+=w*(tz+scale*(r[2]*x+r[6]*y+r[10]*z)-c)
    }
  }
  return change
}
