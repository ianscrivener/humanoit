import {groomMismatch} from '../../portrait/fiber-recipe.js'
import {isRigged} from '../../rig/schema.js'
import {lipBounds} from '../../portrait/pigment.js'
import {projection} from '../appearance/projection.js'
import {readAtlas} from '../appearance/transfer.js'
import {detect} from './detect.js'
import {browFrame} from './brow-trace.js'
import {fitBrows} from './fit-brows.js'
import {hairEvidence} from './brow-field.js'
import {lowerEvidence,lowerLoss,searchLowerHair} from './lower-hair-fit.js'
import {createPortraitSampler,evaluatePortrait} from './portrait-sampler.js'
import {reviewHair} from './photo-review.js'

function crop(frame,photo,left=-.28,right=1.28,top=-.42,bottom=1.32){
  const s=frame.span
  const corners=[left,right].flatMap(x=>[top,bottom].map(y=>frame.image(s*x,s*y)))
  const xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1])
  const x=Math.max(0,Math.floor(Math.min(...xs))),y=Math.max(0,Math.floor(Math.min(...ys)))
  return {x,y,width:Math.min(photo.width,Math.ceil(Math.max(...xs)))-x,
    height:Math.min(photo.height,Math.ceil(Math.max(...ys)))-y}
}

export async function fitFacialHair(ctx,pair){
  if(ctx.loading||ctx.pending)return
  const original=ctx.s
  if(original.look.faceFidelity!==true)return
  if(groomMismatch(original.look,ctx.body))return ctx.notify('Rebind the groom under Hair → Brows & lashes before fitting.',true)
  if(!pair.item())return ctx.notify('Add a front face reference first.',true)
  if(ctx.motion.active||ctx.comparing||ctx.hairPreview)return ctx.notify('Finish the active preview or playback first.',true)
  if(isRigged(original)||!original.head)return ctx.notify('Choose an editable face before fitting facial hair.',true)
  if(original.look.renderStyle==='anime'&&original.look.animeFace)
    return ctx.notify('Turn off the illustrated face to inspect facial hair.',true)
  if(original.look.fiberDebug&&original.look.fiberDebug!=='off')
    return ctx.notify('Switch facial hair inspection to Shaded before fitting.',true)
  const fingerprint=JSON.stringify(original),base=ctx.snapshot()
  let sampler,cancelled=false
  const cancel=e=>{if(e.key==='Escape'){e.stopImmediatePropagation();cancelled=true}}
  async function step(label){
    ctx.dom.busy.textContent=label+' · Esc to cancel'
    await new Promise(resolve=>setTimeout(resolve,16))
    if(cancelled||ctx.s!==original)throw new DOMException('Cancelled','AbortError')
  }
  try{
    const proposal=await ctx.task('Reading front reference…',async()=>{
      window.addEventListener('keydown',cancel,true)
      try{
        const data=await detect(pair.layer.querySelector('img'),true,pair.item().flip)
        if(data.error)throw Error(data.error)
        const frame=browFrame(data)
        if(!(frame.span>=145))throw Error('Use a closer front portrait for facial hair detail.')
        await step('Checking alignment and facial hair contrast…')
        const {uv}=projection(ctx,pair,data,evaluatePortrait(ctx,base),{referencePixels:true})
        const measure=hairEvidence(readAtlas(uv,data.photo))
        sampler=await createPortraitSampler(ctx,base,data)
        const rect=crop(frame,data.photo)
        const layers={},profiles=[],attached=[]
        for(const angle of ['Left','Right']){
          const side=ctx.dom.references.facePair(angle)
          const file=base.attachments['faceReference'+angle]
          if(!file||file.id!==side?.item()?.id)continue
          attached.push(angle)
          await step('Checking '+angle.toLowerCase()+' reference alignment…')
          const image=side.layer.querySelector('img')
          if(!image)continue
          // A missing or unreadable optional profile must not abort a
          // valid front fit. The review identifies ignored references.
          const detected=await detect(image,true,file.flip).catch(()=>null)
          if(detected?.photo)profiles.push({pair:side,data:detected})
        }
        const brows=await fitBrows(ctx,base,data,step,{measure,sampler,profiles})
        if(brows.info.changed)layers.brow=brows
        const render=state=>sampler.render(state,{rect,hideHair:true})
        for(const region of ['beard','mustache']){
          const target=lowerEvidence(measure,region,x=>lipBounds(ctx.body.anchor,x))
          const loss=target&&lowerLoss(target,uv,rect)
          if(!loss)continue
          const fit=await searchLowerHair(base,target,loss,render,step)
          if(fit)layers[region]=fit
        }
        await step('Preparing facial hair comparison…')
        const views={Face:rect,
          'Right brow':crop(frame,data.photo,-.23,.51,-.39,.02),
          'Left brow':crop(frame,data.photo,.49,1.23,-.39,.02),
          'Lower face':crop(frame,data.photo,-.15,1.15,.25,1.29)}
        return {layers,views,photo:data.photo,attached}
      }catch(error){
        if(error.name!=='AbortError')throw error
      }finally{
        window.removeEventListener('keydown',cancel,true)
      }
    })
    if(!proposal||ctx.s!==original)return
    if(!Object.keys(proposal.layers).length)
      return ctx.notify('No reliable improvement. Check front alignment, lighting and visible hair.')
    const result=await reviewHair(ctx,base,sampler,proposal)
    if(!result)return
    if(ctx.s!==original||ctx.loading||ctx.pending||JSON.stringify(original)!==fingerprint)
      return ctx.notify('The project changed. Run the fit again.',true)
    ctx.edit(s=>{
      if(result.head!==base.head)s.head=result.head
      s.look=result.look
    },'commit',{panel:true})
    if(ctx.s!==original||ctx.s.look!==result.look)return
    ctx.notify('Fitted facial hair · Undo to restore')
    return {applied:true}
  }finally{sampler?.dispose()}
}
