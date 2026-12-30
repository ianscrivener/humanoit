import {assembly} from '../dna/archive.js'
import {sampleTemplate} from '../character/scan-program.js'
import {optimizer} from './fit-step.js'
import {applySkin,residuals,solverCounts} from './fit-skeleton.js'
import {seedPose,estimateEnds} from './fit-volume.js'

// Interpolate a strip of unobserved head vertices while keeping every
// supplied body vertex fixed, including duplicate seam references.
export function extendSeam(b,known,detail,iterations=3,rings=12,weight=1.5){
  const {offsets,neighbors}=b.topology
  const out=new Float32Array(detail.length),front=known.slice(),strip=[]
  for(let r=0;r<rings;r++){
    const start=strip.length
    for(let i=0;i<front.length;i++){
      if(front[i])continue
      let count=0
      for(let h=offsets[i];h<offsets[i+1];h++){
        const j=neighbors[h]
        if(!front[j])continue
        const data=known[j]?detail:out
        for(let k=0;k<3;k++)out[3*i+k]+=data[3*j+k]
        count++
      }
      if(!count)continue
      for(let k=0;k<3;k++)out[3*i+k]/=count
      strip.push(i)
    }
    if(start===strip.length)break
    for(let j=start;j<strip.length;j++)front[strip[j]]=1
  }
  for(let s=0;s<iterations;s++){
    for(const i of strip)for(let k=0;k<3;k++){
      let sum=0
      for(let h=offsets[i];h<offsets[i+1];h++){
        const j=neighbors[h]
        sum+=(known[j]?detail:out)[3*j+k]
      }
      const average=sum/(offsets[i+1]-offsets[i])
      out[3*i+k]+=(average-out[3*i+k])*weight/(1+weight)
    }
  }
  return out
}

export function selection(table,known,body){
  // Project each lower-resolution sample to the highest-weight available
  // corner in the full-resolution model, one observation per vertex.
  const used=new Uint8Array(known.length),ids=table.ids2,w=table.w2
  const rows=body?table.bodyIndex2:Array.from({length:ids.length/3},(_,i)=>i)
  for(const i of rows){
    let best=-1
    for(let j=i*3;j<i*3+3;j++)if(known[ids[j]]&&!used[ids[j]]&&(best<0||w[j]>w[best]))best=j
    if(best>=0)used[ids[best]]=1
  }
  return used
}
// Stored masks describe complete surfaces. A sparse import has no target
// for an absent vertex, even when that vertex belongs to a fitted cell.
export function templateSamples(record,known,body){
  const mask=record[body?'body':'combined']
  if(record.version!==undefined&&record.version!==1||!(mask instanceof Uint8Array)||
     mask.length!==known.length||!mask.every(v=>v<=1))throw Error('Invalid template sample mask')
  if(mask.reduce((n,v)=>n+v,0)<3)throw Error('The selected template mask has too few corresponding vertices.')
  const selected=mask.map((v,i)=>v&&known[i])
  // A sparse import can miss nearly every prepared sample. Retain all
  // supplied points in that case, without creating zero-valued targets.
  return selected.reduce((n,v)=>n+v,0)>=3?selected:known
}

export function templateSolver(b){
  const {names,axes,rig,evaluate,step}=optimizer(b)
  async function run({positions,ids,scale,flags,strength,inputAngles}){
    const t=performance.now()
    const target=new Float32Array(b.base.length),known=new Uint8Array(b.vertexCount)
    for(let i=0;i<positions.length;i+=3){
      const v=ids?ids[i/3]:i/3
      known[v]=1
      for(let k=0;k<3;k++)target[3*v+k]=positions[i+k]
    }
    const body=positions.length===30455*3&&known.subarray(24049).every(Boolean)
    let selected=known
    if(flags&1){
      if(b.scanProgram===1)selected=sampleTemplate(b,known)
      else if(import.meta.env?.HUMANOIT_PROFILE_ONLY){
        const {converted}=await import('../character/compatibility.js')
        const points=await converted('samples')
        selected=templateSamples(points,known,body)
      }else selected=selection(await assembly(),known,body)
    }
    const samples=[]
    for(let i=0;i<selected.length;i++)if(selected[i])samples.push(i)
    if(samples.length<3)throw Error('The selected template mask has too few corresponding vertices.')
    const active=new Uint8Array(581).fill(1),state=new Float64Array(581)
    const penalty=new Float64Array(581).fill(1,0,429).fill(.682**2,429,444).fill(.25,450,580)
    state[580]=scale
    if(!(flags&2)||inputAngles)active.fill(0,450,580)
    if(!(flags&4)||inputAngles)active.fill(0,447,450)
    if(flags&8)active[580]=0
    if(flags&16)active.fill(0,444,447)
    if(body)active.fill(0,465,474)
    if(inputAngles)rig.fromAngles(state,inputAngles)
    else if(flags&64){
      seedPose(b,state,axes,rig,target,known)
      for(let i=447;i<580;i++)if(!active[i])state[i]=0
    }
    const pose=active.subarray(450,580).reduce((v,x)=>v+x,0)
    const w=70*strength/samples.length
    const info=new Float32Array(32)
    info.set([samples.length,pose,w]);info.set([+body,...solverCounts],10)
    const constraints=add=>{
      for(const i of samples)add(i,target[3*i],target[3*i+1],target[3*i+2],w)
    }
    function cost(frame){
      let sum=0
      for(const i of samples)for(let k=i*3;k<3*i+3;k++)sum+=(target[k]-frame.positions[k])**2
      sum*=w
      for(let i=0;i<581;i++)if(active[i])sum+=penalty[i]*frame.state[i]**2
      return sum
    }
    let frame=evaluate(state),previous=cost(frame)
    info[3]=previous
    for(let iteration=0;iteration<5;iteration++){
      const {change}=step(frame,{active,penalty},constraints)
      let amount=1
      for(let j=447;j<580;j++)if(Math.abs(change[j])>1)amount=Math.min(amount,1/Math.abs(change[j]))
      for(;amount>.01;amount*=.5){
        const next=frame.state.map((x,i)=>x+amount*change[i])
        if(!(next[580]>.001&&next[580]<=100))continue
        const candidate=evaluate(next),value=cost(candidate)
        if(value>=previous)continue
        frame=candidate;previous=value
        break
      }
      info[4]++
      info[5+iteration]=previous
      if(amount<=.01||previous<1e-8)break
    }
    const {state:final,raw,positions:fittedPositionsCm,blend,rest}=frame
    const vertexDeltasCm=residuals(final,fittedPositionsCm,target,blend,known)
    const seamDeltasCm=body?extendSeam(b,known,vertexDeltasCm):new Float32Array(rest.length)
    const reconstructedPositionsCm=applySkin(final,rest,blend,vertexDeltasCm.map((v,i)=>v+seamDeltasCm[i]))
    return {elapsed:performance.now()-t,names,info,raw,scale:final[580],gui:Float32Array.from(final.subarray(0,580)),
      fittedPositionsCm,vertexDeltasCm,seamDeltasCm,reconstructedPositionsCm}
  }
  return {run,jointDeltas:(baseline,target,scale)=>baseline.map((v,i)=>(target[i]-v)/scale),
    estimate:(positions,joints,rotations,scale,reference,referenceJoints)=>estimateEnds(b,reference,positions,joints,rotations,scale,referenceJoints)}
}
