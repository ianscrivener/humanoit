import {browEnvelope,browStyle} from '../../portrait/brows.js'
import {groomMismatch} from '../../portrait/fiber-recipe.js'
import {projector} from '../../portrait/attachment.js'
import {photoGrids} from '../../portrait/photo-field.js'
import {projection} from '../appearance/projection.js'
import {clamp,readAtlas} from '../appearance/transfer.js'
import {browField,browResidual,hairEvidence} from './brow-field.js'
import {createView} from './features.js'
import {browFrame,traceBrow} from './brow-trace.js'
import {browTarget} from './brow-image.js'
import {fitBrowLocks,lockView} from './fit-brow-locks.js'
import {searchBrows} from './brow-search.js'
import {createPortraitSampler,evaluatePortrait} from './portrait-sampler.js'

export async function fitBrows(ctx,state,data,progress=async()=>{},prepared={}){
  const skip=reason=>({state,info:{changed:0,reason}})
  if(groomMismatch(state.look,ctx.body))return skip('Rebind the groom before fitting eyebrows.')
  const item=state.attachments?.faceReferenceFront
  if(!item?.height||!data?.photo||!data.points?.[336]||data.crop)return skip('Use a clear front face reference.')
  if(state.look.browDensity===0||state.look.faceFidelity===true&&state.look.browLengthMm===0)return skip('Eyebrow hair is hidden.')
  if(Math.abs(item.camera?.yaw||0)>28)return skip('Use a front view for eyebrow fitting.')
  await progress('Checking visible brow edges…')
  const frame=browFrame(data)
  const {span}=frame
  const traces=[0,1].map(i=>traceBrow(data.photo,frame,i))
  if(!traces.some(t=>t.length>=6))return skip('Too little visible brow between hair and eyelids.')
  const pair={angle:'Front',key:'faceReferenceFront',item:()=>item}
  const view=createView(ctx,pair,data,true,'face')
  if(!view)return skip('Align the face before fitting eyebrows.')
  const model=evaluatePortrait(ctx,state),{rows,point}=view.landmarks(model)
  const angle=(item.rotation||0)*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle)
  function reference(p){
    const x=(p.x-item.x)/item.height,y=(p.y-item.y)/item.height
    return frame.pixel({x:x*c-y*s,y:y*c+x*s})
  }
  const gaps=rows.map(r=>{
    const [x,y]=reference(r.model),[u,v]=frame.pixel(r.photo)
    return Math.hypot(x-u,y-v)
  }).sort((a,b)=>a-b)
  if(!gaps.length||!Number.isFinite(gaps[gaps.length>>1])||gaps[gaps.length>>1]>.074*span)return skip('Align the front face before fitting eyebrows.')
  const target=browTarget(data.photo,frame,traces)
  if(!target)return skip('No reliable visible brow pixels. Check alignment and fringe.')
  await progress('Isolating the visible brow hairs…')
  let derive
  if(state.look.faceFidelity===true&&span>=145){
    // Atlas registration has a tighter alignment tolerance than the
    // silhouette fit. Keep the latter available when fine detail is unsafe.
    let measure=prepared.measure
    if(!measure){
      try{
        const {uv}=projection(ctx,pair,data,model)
        measure=hairEvidence(readAtlas(uv,data.photo))
      }catch(error){
        if(!/^(Align |Use a |Too few )/.test(error.message))throw error
      }
    }
    if(measure){
      const mix=clamp(.5-.25*model.values[28])
      const stations=Array.from({length:photoGrids.brow.width},(_,i)=>i/(photoGrids.brow.width-1))
      derive=(candidate,details)=>{
        const style=browStyle(candidate.look,mix,candidate.head.anatomy)
        const edges=browEnvelope(style,stations)
        const result=browField(measure,edges,target.support,state.look.faceGroomPhoto?.brow)
        const roots=new Float32Array(edges.length/2)
        for(let i=0;i<roots.length;i+=3){
          roots[i]=edges[2*i]
          roots[i+1]=(edges[2*i+1]+edges[2*i+4])*.5
        }
        const posed=roots.slice()
        projector(ctx.body,false,true)(roots)(posed,{anchor:model.positions})
        const project=i=>frame.local(reference(point(posed,i)))[0]
        return {...result,...browResidual(result.field,details,project,span,candidate.look.browLengthMm??6)}
      }
    }
  }
  const sampler=prepared.sampler??await createPortraitSampler(ctx,state,data)
  try{
    const coarse=await searchBrows(state,sampler,target,progress,derive)
    if(!derive)return coarse
    const views=[{pair,data},...(prepared.profiles??[])].map(v=>lockView(ctx,model,v.pair,v.data)).filter(Boolean)
    return await fitBrowLocks(ctx,model,coarse,views,sampler,target,progress,!!prepared.profiles)
  }
  finally{if(!prepared.sampler)sampler.dispose()}
}
