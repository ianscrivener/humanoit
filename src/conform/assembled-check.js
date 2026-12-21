import {Matrix4,Vector3} from 'three'
import {HEAD} from '../head/archive.js'
import {faceSettings} from '../head/catalog.js'
import {fittedSettings} from './face-settings.js'
import {solveAlignment} from './alignment.js'
import {pointLabel} from './head-target.js'

// Only allow a rigid registration. Refitting the scale here would conceal
// errors caused by the user's head scale or by the body's neck attachment.
export function registerAssembly(positions,fit){
  const reference=fit.reconstructedPositionsCm.subarray(0,HEAD*3)
  const candidate=Float32Array.from(positions.subarray(0,reference.length),x=>x*100)
  const {matrix}=solveAlignment(candidate,reference,{scale:false})
  const v=new Vector3(),move=new Matrix4().fromArray(matrix)
  for(let i=0;i<candidate.length;i+=3)v.fromArray(candidate,i).applyMatrix4(move).toArray(candidate,i)
  return {positionsCm:candidate,matrix}
}

// The current body may already contribute some of the measured size. Estimate
// the actual scale response after welding, including the fixed neck seam. The
// reference is the solved neutral surface, so no review landmarks participate.
export function matchAssemblyScale(evaluate,reference,scale){
  const initial=evaluate(scale),step=scale<=1.29 ? .01 : -.01
  const a=initial.positionsCm,b=evaluate(scale+step).positionsCm
  let numerator=0,denominator=0,loss=0
  for(let i=0;i<a.length;i++){
    const gap=reference[i]-a[i],change=b[i]-a[i]
    numerator+=gap*change;denominator+=change*change;loss+=gap*gap
  }
  if(!(denominator>1e-10))return initial
  const next=Math.max(.8,Math.min(1.3,scale+step*numerator/denominator))
  if(Math.abs(next-scale)<.000005)return initial
  const candidate=evaluate(next)
  let residual=0
  for(let i=0;i<a.length;i++)residual+=(reference[i]-candidate.positionsCm[i])**2
  return residual<loss?candidate:initial
}

export function assembledHead(ctx,fit,neckInfluence,scale,match=false){
  const s=ctx.snapshot(),head=ctx.runtime.root.head
  try{
    return head.withTemporaryNeutral(fit.face.snapshot,id=>{
      const base={...faceSettings(id),templateFit:fit.face.templateFit}
      const evaluate=size=>{
        s.head={...fittedSettings(s.head,base,neckInfluence,size),expression:{},rawExpression:{}}
        const frame=ctx.fitIdentity(false,s)
        return {...registerAssembly(frame.restPositions,fit),scale:size}
      }
      return match?matchAssemblyScale(evaluate,fit.reconstructedPositionsCm,scale):evaluate(scale)
    })
  }finally{
    // Body and pose solvers reuse work buffers. Restore the live frame,
    // including the current expression, even if assembly failed.
    ctx.draw()
  }
}

const regions={Eyes:/eye|lid/i,Lips:/lip/i,Chin:/chin/i,Neck:/neck|throat|nape/i}
export function assemblyReport({matrix,positionsCm},distances,landmarks){
  // Summarize local surface samples within 7 mm of each named landmark.
  // Duplicates across overlapping neighbourhoods count only once per region.
  const local={}
  for(const [name,pattern] of Object.entries(regions)){
    const centers=landmarks.filter(p=>p.region==='head'&&pattern.test(pointLabel(p)))
      .map(p=>new Vector3().fromArray(positionsCm,3*p.index))
    const v=new Vector3()
    let sum=0,samples=0,maxMm=0
    for(let i=0;i<distances.count;i++){
      v.fromArray(positionsCm,3*i)
      if(!centers.some(c=>c.distanceToSquared(v)<=.49))continue
      const mm=distances.mm[i]
      sum+=mm*mm;maxMm=Math.max(maxMm,mm);samples++
    }
    if(samples)local[name]={samples,rmsMm:Math.sqrt(sum/samples),maxMm}
  }
  return {matrix,forward:{samples:distances.count,rmsMm:distances.rms,p95Mm:distances.p95,maxMm:distances.mm[distances.worst]},
    reverse:distances.reverseGaps,local}
}
