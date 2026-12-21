import {browFollicles} from '../../portrait/brow-fibers.js'
import {projector} from '../../portrait/attachment.js'
import {browStyle} from '../../portrait/brows.js'
import {createView} from './features.js'
import {inferLocks,lockError} from './brow-locks.js'

export function lockView(ctx,model,pair,data){
  const view=createView(ctx,pair,data,true,'face')
  if(!view)return
  const {point,rows}=view.landmarks(model)
  const item=pair.item(),{photo}=data,{angle}=pair
  const {width,height,ratio,reverse}=photo
  const theta=(item.rotation||0)*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta)
  function image({x,y}){
    const a=x-item.x,b=y-item.y
    return [(a*c-b*s)/item.height,(a*s+b*c)/item.height]
  }
  const distances=rows.map(r=>{
    const [x,y]=image(r.model)
    return item.height*Math.hypot(x-r.photo.x,y-r.photo.y)
  }).sort((a,b)=>a-b)
  if(!(distances[distances.length>>1]<.008))return
  const cache=new Map()
  function pixel(offset){
    if(!cache.has(offset)){
      const [x,y]=image(point(model.positions,offset/3))
      cache.set(offset,[(.5+(reverse?-1:1)*x/ratio)*width-.5,(.5-y)*height-.5])
    }
    return cache.get(offset)
  }
  return {angle,mask:angle==='Front'?1:angle==='Left'?2:4,photo,pixel}
}

export async function fitBrowLocks(ctx,model,coarse,views,sampler,target,progress,review){
  if(!views.length)return coarse
  await progress('Tracing aligned brow strands…')
  const {state,info}=coarse
  const style=browStyle(state.look,Math.max(0,Math.min(1,.5-.25*model.values[28])),state.head.anatomy)
  const {anchor}=ctx.body
  const candidates=browFollicles(style,anchor,projector(ctx.body,false,true).sample)
    .filter(c=>target.support[+(c.side>0)]>=4)
  const locks=inferLocks(anchor,candidates,views)
  if(!locks)return coarse
  const {rows,used,groups}=locks
  const previous=state.look.faceGroomPhoto?.locks??[]
  const replaced=new Set(rows.map(row=>row[0]))
  const untouched=previous.filter(row=>!replaced.has(row[0]))
  const residuals=new Map()
  const basis=await detail(state)
  if(!(basis>0&&info.end>0))return coarse
  async function detail(candidate){
    let cost=0,mass=0
    for(const view of used){
      const {angle,photo,rect}=view
      const image=await sampler.render(candidate,{angle,photo,rect,hideHair:true})
      const w=Math.sqrt(view.obs.length)
      cost+=w*lockError(view,image,candidate===state?residuals:null)
      mass+=w
      info.renders++
    }
    return cost/mass
  }
  let best
  await progress('Checking rendered locks against '+used.length+(used.length===1?' view…':' views…'))
  // Measure excess or missing coverage under the actual candidate light.
  // Compare a local correction, relative texture, and direction alone.
  for(const [density,gain] of [['residual',1],['residual',.58],['relative',1],['none',1],['none',.58]]){
    const fitted=rows.map(([id,d,x,y,mask,seed])=>{
      const {delta,mass}=residuals.get(id)
      const correction=100+Math.round(Math.max(-62,Math.min(56,260*delta/mass)))
      const factor=density==='residual'?correction:density==='relative'?d:100
      return [id,factor,Math.round(x*gain),Math.round(y*gain),mask,seed]
    })
    const merged=untouched.concat(fitted).sort((a,b)=>a[0]-b[0])
    const look={...state.look,faceGroomPhoto:{...state.look.faceGroomPhoto,locks:merged}}
    const candidate={...state,look}
    const image=await sampler.render(candidate,{rect:target.rect,hideHair:true})
    info.renders++
    const {total,parts}=target.compare(image)
    const costs=parts.map(part=>part.reduce((sum,x)=>sum+x*x,0))
    if(total>info.end*1.06||costs.some((v,i)=>v>info.sides[i].end*1.12+1))continue
    const error=await detail(candidate)
    const score=.78*error/basis+.22*total/info.end
    if(score<.997&&(!best||score<best.score))best={candidate,score,total,costs,error,gain}
  }
  if(!best)return coarse
  const changes=[...info.changes,{key:'faceGroomPhoto',region:'locks'}]
  const sides=info.sides.map((s,i)=>({...s,end:best.costs[i]}))
  const details={roots:rows.length,groups,views:used.map(v=>v.angle),start:basis,end:best.error,
    overlap:rows.filter(row=>row[4]===3||row[4]===5).length,
    confidence:best.gain*rows.reduce((n,r)=>n+Math.hypot(r[2],r[3]),0)/(100*rows.length)}
  const result={state:best.candidate,info:{...info,changed:changes.length,changes,sides,end:best.total,locks:details}}
  delete result.info.reason
  if(review){
    result.coarse=coarse
    result.profiles=used.filter(v=>v.angle!=='Front').map(({photo,rect,angle})=>({photo,rect,angle}))
  }
  return result
}
