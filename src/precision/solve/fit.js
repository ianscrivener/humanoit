import {landmarkTerms} from './landmarks.js'
import {step,folded} from './step.js'
export {step,folded}
import {Vector3} from 'three'
import {sliders,adjusted,protectedPoints,displaced,motionGuard} from './parameters.js'
export {sliders}
import {measureSurface,point,skinSamples} from './surface.js'

const clamp=(v,l,h)=>Math.min(h,Math.max(l,v))
export function validationStats(matches){
  const rows={}
  for(const {name,distance,hold} of matches){
    if(!hold)continue
    for(const key of [name,'All'])(rows[key]??=[]).push(distance)
  }
  return Object.fromEntries(Object.entries(rows).map(([key,a])=>{
    a.sort((x,y)=>x-y)
    const withinMm=Object.fromEntries([.5,1,2].map(limit=>[limit,a.filter(d=>d<=limit).length]))
    return [key,{n:a.length,mean:a.reduce((s,x)=>s+x,0)/a.length,p90:a[Math.floor(.9*a.length)],withinMm}]
  }))
}
// Compare the same reserved vertices throughout the solve. A local tail
// can worsen even when both the pooled and regional means improve.
export function regionalRegressions(before,after){
  const increases=[]
  for(const [region,row] of Object.entries(after)){
    if(region==='All')continue
    for(const metric of ['mean','p90']){
      const increaseMm=row[metric]-before[region][metric]
      if(increaseMm>0)increases.push({region,metric,increaseMm,n:row.n})
    }
  }
  return increases.sort((a,b)=>b.increaseMm-a.increaseMm)
}
// Keep the same initial eligibility test for the editor, optional offline
// passes and the serialized candidate. A new miss must not disappear.
export function fitSamples(data,start,nearest){
  const candidates=skinSamples(data)
  const samples=candidates.filter(({i,normal})=>{
    const hit=nearest(point(start,i))
    return hit.distance<13&&hit.normal.dot(normal)>.25
  })
  return {candidates,samples,excludedSamples:candidates.length-samples.length}
}

// Each optional axis landmark specifies a head vertex, targetMm in point()'s
// registered frame and a direction in that frame. Repeat a vertex for
// multiple measured axes. weight and scaleMm tune confidence and falloff.
export function fitSurface({data,pose,head,bvh,rig,iterations=12,split=true,fitBite=false,
  include=()=>true,onStep=()=>{},penalty=.002,smooth=true,axisLandmarks=[],
  landmarks=[],hold=3,skull=[]}){
  const addLandmarks=landmarkTerms(axisLandmarks)
  const base=structuredClone(head)
  const pins=protectedPoints(rig,base)
  const safe=motionGuard(rig,data,base,true)
  const coupled=new Set('mouthHeight mouthWidth mouthDepth upperLip lowerLip cornerLift cheekVolume noseLength noseWidth noseDepth tipAngle bridge mandibleDepth maxillaDepth midfaceLength biteDepth dentalWidth jawPitch'.split(' '))
  const params=sliders(base,split,false,skull.length>0).filter(c=>include(c.key)&&(fitBite||(!coupled.has(c.key)&&
    (c.region!=='Skeleton'||['boneSpan','chinShift','boneChinHeight','boneChinDepth'].includes(c.key)))))
  if(!params.length)throw Error('No sliders available')
  const change=x=>adjusted(base,params,x)
  const start=pose(base),nearest=measureSurface(bvh)
  const {samples,excludedSamples}=fitSamples(data,start,nearest)
  if(samples.length<1200||!samples.some(s=>s.hold))throw Error('Insufficient matching facial surface. Check the alignment.')
  // Facial samples stop at the temples, but width controls move the whole
  // cranium. Use the reliable skull of a complete scan to hold it in place.
  // Reported validation keeps its original facial samples.
  const cranium=skull.filter(({i,normal,hold})=>{
    if(hold)return false
    const hit=nearest(point(start,i))
    return hit.distance<20&&hit.normal.dot(normal)>.25
  })
  const arcs=[]
  for(const chain of [[2912,2911,13051,2910,12104,2909,12207,2908,12407,2907,12409,2906],
                    [12689,2882,12687,2881,12685,2880,12177,2879,12071,2878]]){
    for(let j=1;j<chain.length-1;j++){
      const [a,i,b]=chain.slice(j-1,j+2),v=point(data.anchor,i)
      const left=v.distanceTo(point(data.anchor,a)),right=v.distanceTo(point(data.anchor,b))
      arcs.push({i,a,b,mix:left/(left+right)})
    }
  }
  const history=[]
  const evaluate=x=>{
    const p=pose(change(x)),rows=[],matches=[]
    let uncertain=0
    let loss=penalty*x.reduce((sum,v)=>sum+v*v,0)
    for(const sample of samples){
      const {i,name,hold}=sample,u=point(p,i)
      const {distance,normal,target}=nearest(u)
      if(normal.dot(sample.normal)<.25)uncertain++
      matches.push({name,i,distance,hold})
      if(hold)continue
      // Robust point-to-surface energy. The residual direction is the exact
      // distance gradient on triangle edges as well as face interiors.
      const scale=name==='Forehead'?1.5:3
      const w=1+(distance/scale)**2
      loss+=scale*scale*Math.log(w)
      const n=distance>1e-6?u.sub(target).multiplyScalar(1/distance):normal
      rows.push({i,n:n.multiplyScalar(1/Math.sqrt(w)),r:-distance/Math.sqrt(w)})
    }
    for(const {i,normal} of cranium){
      const u=point(p,i),{distance,target}=nearest(u)
      const w=1+(distance/4)**2,k=Math.sqrt(.5/w)
      loss+=8*Math.log(w)
      const n=distance>1e-6?u.sub(target).multiplyScalar(1/distance):normal.clone()
      rows.push({i,n:n.multiplyScalar(k),r:-distance*k})
    }
    loss+=addLandmarks(p,rows)
    for(const i of pins){
      const offset=point(start,i).sub(point(p,i))
      for(const axis of ['x','y','z']){
        const n=new Vector3(),r=180*offset[axis]
        n[axis]=180
        rows.push({i,n,r});loss+=r*r
      }
    }
    // Keep marked eye corners, nose and chin on their own scan points. The
    // same robust loss lets clear surface evidence outvote a stray mark.
    for(const {i,target} of landmarks){
      const gap=new Vector3().fromArray(target).sub(point(p,i))
      const w=1+gap.lengthSq()/36,k=hold/Math.sqrt(w)
      loss+=36*hold*hold*Math.log(w)
      for(const axis of ['x','y','z']){
        const n=new Vector3()
        n[axis]=k
        rows.push({i,n,r:k*gap[axis]})
      }
    }
    // Closest-point distance alone barely sees a spike at the vermilion
    // border. Penalize abrupt changes of tangent along each external arc.
    // Respect nonuniform edge lengths. Never bridge the mouth opening.
    if(smooth)for(const {i,a,b,mix} of arcs){
      const d=point(p,i).sub(point(p,a).lerp(point(p,b),mix))
      const n=new Vector3(0,d.y,d.z),len=n.length()
      if(len<=.055)continue
      const excess=len-.055
      const scale=10
      loss+=(scale*excess)**2
      rows.push({i,a,b,mix,n:n.multiplyScalar(scale/len),r:-scale*excess})
    }
    return {p,loss,rows,uncertain,validation:validationStats(matches)}
  }
  let x=new Float64Array(params.length),state=evaluate(x)
  const log=()=>{
    const entry={iteration:history.length,loss:state.loss,normalWarnings:state.uncertain,validation:state.validation}
    history.push(entry);onStep(entry)
  }
  log()
  let stop='iteration limit',blocked=0
  for(let k=0;k<iterations;k++){
    const {rows,p}=state
    // Forward differences pass through the actual rig, preset, sculpt layer,
    // smile corrective and body fit, including any nonlinear interactions.
    const cols=params.map(({hi},j)=>{
      const y=x.slice(),delta=hi-x[j]>=1?1:Math.max(-1,params[j].lo-x[j])||hi-x[j]
      y[j]+=delta
      const q=pose(change(y))
      function derivative(i,n){
        const a=i*3
        return 1000*((q[a]-p[a])*n.x+(q[a+1]-p[a+1])*n.y+(q[a+2]-p[a+2])*n.z)/delta
      }
      return Float64Array.from(rows,({i,n,a,b,mix})=>a===undefined?derivative(i,n):
        derivative(i,n)-(1-mix)*derivative(a,n)-mix*derivative(b,n))
    })
    const d=step(cols,Float64Array.from(rows,v=>v.r),x,params,penalty)
    const valid=(y,p)=>!pins.some(id=>displaced(start,p,id))&&!folded(data.triangles,start,p)&&safe(change(y))
    const trial=scale=>x.map((v,i)=>clamp(Math.round(2*(v+d[i]*scale))/2,params[i].lo,params[i].hi))
    let accepted=false,rejected=false
    for(const scale of [1,.5,.25,.125,.0625]){
      const y=trial(scale)
      if(y.every((v,i)=>v===x[i]))break
      const next=evaluate(y)
      if(next.loss>=state.loss-1e-5)continue
      if(!valid(y,next.p)){blocked++;rejected=true;continue}
      x=y;state=next;log();accepted=true;break
    }
    // Isolate a restricted control by bisecting the step. Keep motion in
    // unrelated regions, then check the actual surface loss of the union.
    if(!accepted&&rejected){
      const full=trial(1)
      let y=x.slice()
      function retain(lo,hi){
        const part=y.slice()
        part.set(full.subarray(lo,hi),lo)
        if(part.every((v,i)=>v===y[i]))return
        if(valid(part,pose(change(part)))){y=part;return}
        if(hi-lo===1)return
        const mid=(lo+hi)>>1
        retain(lo,mid);retain(mid,hi)
      }
      retain(0,params.length)
      const next=evaluate(y)
      if(next.loss<state.loss-1e-5&&valid(y,next.p)){
        x=y;state=next;log();accepted=true
      }
    }
    if(!accepted){stop='no safe decreasing step';break}
    if(history.at(-2).loss-state.loss<state.loss*.0001){stop='small relative change';break}
  }
  const label=({key,side})=>side?side+'.'+key:key
  const gaps=p=>landmarks.map(({i,target})=>point(p,i).distanceTo(new Vector3().fromArray(target)))
  const changes=Object.fromEntries(params.flatMap((param,i)=>x[i]?[[label(param),x[i]]]:[]))
  const limits=params.filter(({lo,hi},i)=>x[i]&&(x[i]===lo||x[i]===hi)).map(label)
  const regressions=regionalRegressions(history[0].validation,history.at(-1).validation)
  return {head:change(x),report:{history,stop,blocked,penalty,split,fitBite,refine:false,smooth,controls:params.length,
    changes,limits,samples:samples.length,excludedSamples,regressions,
    ...(landmarks.length&&{landmarkMm:{before:gaps(start),after:gaps(state.p)}})}}
}
