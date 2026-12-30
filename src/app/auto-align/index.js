import {bodyCandidate,applyStance,bodyInputs} from '../../wizard/body.js'
import {bodyResiduals} from './body-residuals.js'
import {drawingDisplay} from './drawing-display.js'
import {drawingBoard,drawingScopes} from '../reference-data.js'
import {extent} from '../../math/mesh.js'
import {readDrawing,drawingView} from './drawing.js'
import {fitDrawing} from './fit-drawing.js'
import {fitFace} from './fit-face.js'
import {irisPositions,neutralEyes} from './iris-height.js'
import {fitIris} from './fit-iris.js'
import {readT,refineT} from './fit-t.js'
import {fitBody} from './fit-body.js'
import {correspondences} from './overlay.js'
import {detect,detectHead,hipCrop} from './detect.js'
import {createView} from './features.js'
import {faceControls,extremityControls} from './controls.js'
import {solve} from './solve.js'
import {isRigged} from '../../rig/schema.js'

const pause=()=>new Promise(resolve=>setTimeout(resolve,0))
export async function autoAlign(ctx,pairs,face,scope,onOutline,options={}){
  let visible
  // The outline, when shown, owns the measuring rig until it closes.
  // Failed and cancelled fits have no subsequent consumer.
  function display(){
    visible=drawingDisplay(ctx.body,ctx.s)
    return visible
  }
  function show(views,results,skip){
    if(!onOutline)return
    onOutline(views,results,skip,visible?.dispose)
    visible=null
  }
  try{return await align(ctx,pairs,face,scope,show,display,options)}
  finally{visible?.dispose()}
}

async function align(ctx,pairs,face,scope,onOutline,display,{temporaryPhotos,refitOnCopy,guard,beforeCommit,onProgress}){
  if(ctx.loading||ctx.pending)return
  if(ctx.motion.active)return ctx.notify('Stop motion playback before fitting a still pose.',true)
  if(!pairs.length)return ctx.notify('Add a reference first.')
  const original=ctx.s
  const inspect=scope==='outline'
  // Wizard previews exist only for this fit. Keep the artist's board,
  // camera settings and attachments independent of these measurements.
  const drawing=!temporaryPhotos&&drawingBoard(original,face,ctx.fixed)
  if(drawing&&!inspect&&!drawingScopes.some(([id])=>id===scope))
    return ctx.notify('Drawings support Body + pose and Body only. Switch Reference type to Photos for landmark fitting.',true)
  if(inspect)scope='glutes'
  const facial=['face','shape','eyes','mouth'].includes(scope)
  const local=scope==='hands'||scope==='feet'
  const locked=isRigged(original)
  const skip=[],views=[],results=[]
  const wizardBody=temporaryPhotos&&!face&&scope==='body'
  let irises,feedback,prepared
  async function refine(state,placements,info,valid){
    if(!irises)return state
    const front=views.find(v=>v.angle==='Front')
    const camera=placements.find(([key])=>key===front.key)?.[1].camera??(temporaryPhotos?undefined:state.attachments[front.key].camera)
    const fit=await fitIris(ctx,state,irises,camera,valid,progress,original.head)
    if(!fit)return state
    if(fit.result){info.iris=fit.result;info.changed++}
    if(fit.spacing){info.spacing=fit.spacing;info.changed++}
    if(fit.inward)info.inward=fit.inward
    if(fit.motionRejected)info.irisMotionRejected=true
    return fit.state
  }
  let cancel=false,last=0
  function escape(e){
    if(e.key==='Escape'){e.stopImmediatePropagation();cancel=true}
  }
  async function progress(text,force=false){
    guard?.()
    if(force||performance.now()-last>75){
      if(onProgress)await onProgress(text)
      ctx.dom.busy.textContent=text+' · Esc to cancel'
      await pause()
      last=performance.now()
    }
    if(cancel||ctx.s!==original)throw new DOMException('Cancelled','AbortError')
  }
  const outcome=await ctx.task('Detecting landmarks…',async()=>{
    window.addEventListener('keydown',escape,true)
    let touched=false
    try{
      if(drawing){
        const height=extent(ctx.model.positions)[1]
        const visible=display()
        const lockedViews=original.look.calibrateDrawings===false
        for(const pair of pairs){
          await progress('Reading '+pair.angle.toLowerCase()+' silhouette',true)
          const mask=await readDrawing(pair)
          const camera=pair.item().camera
          const fixed=inspect||lockedViews||!!(camera&&!camera.animeFit)
          views.push(drawingView(ctx.body,pair,mask,height,ctx.stage.figure.group.position,fixed,visible))
        }
        if(inspect)return {inspect:true}
        touched=true
        const fit=await fitDrawing(ctx,ctx.snapshot(),views,scope==='both',progress,visible)
        await progress('Checking fitted silhouette',true)
        if(fit.info)results.push(fit.info)
        return fit
      }
      for(const pair of pairs){
        await progress('Detecting '+pair.angle.toLowerCase()+' landmarks',true)
        const image=pair.layer.querySelector('img')
        if(!image.src){
          if(!face&&['both','pose','body','glutes'].includes(scope))
            return {error:pair.angle+' reference is unavailable. Wait for it to load or replace it before fitting.'}
          skip.push(pair.angle+' is still loading')
          continue
        }
        if(facial&&pair.angle==='Back')continue
        const data=facial&&!face?await detectHead(image,pair.item().flip):await detect(image,face,pair.item().flip)
        if(!face&&pair.angle==='Side'&&['both','pose','body'].includes(scope)&&ctx.body.head&&data.inside){
          // The optional crop comes from the body photo, never the portrait board.
          const crop=await detectHead(image,pair.item().flip,data).catch(()=>null)
          if(crop?.points)data.profile=crop
        }
        if(!face&&pair.angle==='Side'&&['both','body','glutes'].includes(scope)&&ctx.body.engine==='epic'&&data.inside)
          data.hip=hipCrop(image,pair.item().flip,data)
        const view=!data.error&&createView(ctx,pair,data,face,locked&&facial?'photo':scope)
        if(!view){skip.push(pair.angle+' · '+(data.error||'Too few visible points'));continue}
        if(face&&!locked&&pair.angle==='Front'&&['face','shape','eyes'].includes(scope)&&neutralEyes(original.head))
          irises=irisPositions(data)
        views.push(view)
      }
      if(temporaryPhotos&&!views.some(view=>view.angle==='Front'))
        return {error:'No reliable front landmarks. Check the crop and visibility of the subject.'}
      if(!views.length)return {error:(skip.join(' · ')||'Choose a front or profile photo')+'. Try a clearer crop.'}
      if(inspect){
        for(const v of views)v.calibrate(ctx.model)
        return {inspect:true}
      }
      let state=ctx.snapshot()
      const modes=scope==='photo'?[]:local?[scope]:facial?locked?[]:['face']:
        ['pose','body'].filter(k=>(scope==='both'||scope===k)&&(k==='pose'||!ctx.fixed&&!locked))
      touched=true
      const full=modes.includes('body')||modes.includes('pose')
      if(face&&!locked&&['face','shape'].includes(scope)){
        await progress('Measuring face contours',true)
        const fit=await fitFace(ctx,state,views,scope,progress)
        fit.state=await refine(fit.state,fit.placements,fit.info,fit.valid)
        await progress('Checking face fit',true)
        results.push(fit.info)
        return fit
      }
      if(scope==='glutes'){
        if(locked||ctx.fixed||ctx.body.engine!=='epic')return {error:'Choose an editable MetaHuman body.'}
        if(!views.some(v=>v.hipFrame))return {error:'Show an aligned side reference with the hips visible.'}
        const fit=await fitBody(ctx,state,views,['glutes'],progress)
        if(!fit.results.length)return {unchanged:'Glutes unchanged · No reliable improvement in the side profile.'}
        results.push(...fit.results)
        return {state:fit.state,placements:[]}
      }
      if(full){
        if(wizardBody)prepared=bodyCandidate(state,refitOnCopy)
        let fit=await fitBody(ctx,state,views,modes,progress,prepared?.pinnedState)
        if(wizardBody){
          const {pins,keepPose}=bodyInputs(original)
          if(refitOnCopy||!keepPose){
            const seed=prepared.pinnedState??state
            fit=await refineT(ctx,fit,seed,readT(pairs),progress,refitOnCopy?[]:pins)
            // A contour fit from the original measurements can outperform
            // the released candidate. Preserve those targets and provenance.
            if(prepared.pinnedState&&fit.state.targets===seed.targets)prepared.released=0
          }
        }
        state=fit.state
        results.push(...fit.results)
      }else for(const mode of modes){
        await progress('Preparing '+mode+' fit',true)
        const m=ctx.fitIdentity(false,state)
        const controls=local?extremityControls(state,views,mode):faceControls(ctx,state,m,views,scope)
        const result=await solve(controls,s=>{
          const model=ctx.fitIdentity(false,s)
          return {model,residual:views.flatMap(v=>v.measure(model,mode).residual)}
        },(pass,i,n)=>progress('Fitting '+mode+' · pass '+(pass+1)+(n?' · '+(i+1)+'/'+n:'')))
        const {changed,start,end,count}=result
        results.push({mode,changed,start,end,count})
        state=result.state
        if(mode==='face')state=await refine(state,[],results.at(-1),controls.valid)
      }
      await progress('Checking alignment',true)
      const m=ctx.fitIdentity(false,state)
      if(wizardBody)feedback=bodyResiduals(views,m)
      const placements=views.map(view=>[view.key,{...view.measure(m,'photo').placement,
        ...(view.camera?{camera:view.camera}:{})}])
      return {state,placements}
    }catch(e){
      if(e.name==='AbortError')return {error:'Auto Align cancelled.'}
      throw e
    }finally{
      window.removeEventListener('keydown',escape,true)
      // Candidate evaluations share the live rig's mutable buffers.
      if(touched)ctx.draw()
    }
  })
  if(!outcome||original!==ctx.s)return
  if(temporaryPhotos&&outcome.error)throw Error(outcome.error)
  if(outcome.unchanged){ctx.notify(outcome.unchanged);return}
  if(outcome.error){ctx.notify(outcome.error,true);return}
  if(outcome.inspect){
    onOutline?.(views,results,skip)
    return {inspected:true}
  }
  if(wizardBody){
    // A successful T placement is independently useful. Never release
    // artist pins on a rejected solve or a stance-only change.
    if(refitOnCopy&&!results.some(r=>(r.mode==='body'||r.mode==='outline'&&!prepared.released)&&r.changed))
      return {message:'No reliable body improvement. Kept original pins and stance. Check preview outlines and visibility.',results}
    if(prepared.poseChanged)results.unshift({mode:'pose',changed:1})
    const {pins,keepPose}=bodyInputs(original)
    const constraints=refitOnCopy&&prepared.released?'Released '+prepared.released+' pin'+(prepared.released===1?'':'s')+' on working copy.':
      'Kept '+pins.length+' artist pin'+(pins.length===1?'':'s')+(keepPose&&!refitOnCopy?' and custom stance':'')+'.'
    const contour=results.find(r=>r.mode==='outline')
    const report=contour?'T fit, weighted gaps in model mm '+['arms','width','profile','legs'].map((label,i)=>
      label+' '+contour.before[i].toFixed(1)+' → '+contour.after[i].toFixed(1)).join(', ')+'. ':''
    if(contour)feedback=contour.gaps.length?'Largest remaining gaps in the review view (mm, + larger or higher): '+
      contour.gaps.map(([label,mm])=>label+' '+(mm>0?'+':'')+mm).join(', ')+'.':'Every measured region is within 3 mm.'
    feedback=constraints+' '+report+feedback
  }
  const changed=results.filter(r=>r.changed)
  const body=changed.some(r=>r.mode==='body')
  const {state}=outcome
  const placements=temporaryPhotos?[]:outcome.placements
  const placementChanged=outcome.info?.clearArm||placements.some(([key,placement])=>
    Object.entries(placement).some(([field,value])=>original.attachments[key][field]!==value))
  let applied=false
  if(temporaryPhotos&&!changed.length)return {message:'No reliable change found. Check the pose and landmarks. '+(feedback??'')+' '+skip.join(' · '),results}
  beforeCommit?.()
  ctx.edit(s=>{
    for(const [key,placement] of placements){
      const ref=s.attachments[key]
      if(outcome.info?.mode==='drawing'&&ref.camera?.animeFit&&!placement.camera)delete ref.camera
      if(outcome.info?.clearArm&&key==='referenceSide')delete ref.armPose
      Object.assign(ref,placement)
    }
    if(wizardBody&&prepared.poseChanged)applyStance(s,state)
    for(const {mode,pitch} of changed){
      if(mode==='outline'){s.detail=state.detail;s.angles=state.angles}
      if(mode==='drawing'){
        s.detail=state.detail
        s.pose=state.pose
        s.angles=state.angles
        s.digits=state.digits
        if(state.fittedArms)s.fittedArms=true
      }
      if(mode==='face'){
        s.head=state.head
        if(pitch!=null)s.angles=state.angles
      }
      if(mode==='body'){s.targets=state.targets;if(state.fitTargets)s.fitTargets=state.fitTargets}
      if(mode==='glutes'||mode==='profile')s.detail=state.detail
      if(mode==='neck'){s.angles=state.angles;s.detail=state.detail}
      if(mode==='pose'||local){s.pose=state.pose;s.angles=state.angles}
    }
    applied=true
  },'commit',{measure:body,resetFit:true,panel:true})
  if(!applied||original!==ctx.s)return
  for(const view of views){
    const pair=pairs.find(p=>p.key===view.key)
    pair.matches=correspondences(view,pair.item(),face||facial)
  }
  const labels={outline:'T silhouette',drawing:'Anime proportions',profile:'Contours',glutes:'Glutes',neck:'Neck & shoulders',pose:'Pose',body:'Body',face:'Face',hands:'Wrists',feet:'Ankles'}
  const detail=(changed.some(r=>r.mode==='neck')?changed:results).map(({mode,changed})=>labels[mode]+(changed?
    ' · '+changed+(changed===1?' control':' controls'):' unchanged'))
  for(const result of results)if(result.mode==='face'){
    if(result.irisMotionRejected)detail.push('Skipped unsafe eye adjustment · check blink and gaze')
    if(result.spacing)detail.push('Globe spacing +'+result.spacing.delta)
    if(result.inward?.some(v=>Math.abs(v)>=.025)){
      const pct=v=>(v>0?'+':'')+(v*100).toFixed(1)+'%'
      detail.push('Check pupils · image L/R inward vs photo '+result.inward.map(pct).join(' / ')+' of eye width')
    }
    if(!result.changed)continue
    if(result.iris)detail.push('Iris vertical position '+(result.iris.delta>0?'+':'')+result.iris.delta)
    if(result.pitch!=null)detail.push('Head pitch '+result.pitch+'°')
    for(const [i,v] of views.entries()){
      if(v.angle==='Front'||result.after?.[i]==null)continue
      detail.push('Profile gap '+result.before[i].toFixed(1)+' → '+result.after[i].toFixed(1)+' px')
    }
  }
  if(feedback)detail.unshift(feedback)
  if(outcome.info?.registered)detail.push('Front and back registered')
  if(outcome.info?.cameras)detail.push('Adjusted projection')
  if(outcome.info?.sideArms)detail.push('Separate side arm pose')
  if(outcome.info?.clearArm)detail.push('Restored shared arm pose')
  const hips=changed.find(r=>r.mode==='glutes')
  if(hips)detail.push('Rear hip gap '+hips.gapBefore.toFixed(1)+' → '+hips.gapAfter.toFixed(1)+' mm')
  if(scope==='photo')detail.push('Photos only')
  else if(!changed.length&&placementChanged&&!outcome.info?.sideArms&&!outcome.info?.clearArm)detail.push('Reference alignment only')
  if(scope!=='photo'&&(locked||!face&&ctx.fixed&&!facial))detail.push('Identity locked')
  for(const v of views)if(v.camera)detail.push(v.angle+' lens estimate · '+v.camera.focal+' mm')
  if(changed.length||placementChanged)detail.push('Undo to restore')
  const message=[views.map(v=>v.angle).join(' + '),...detail,...skip].join(' · ')
  ctx.notify(message)
  if(!face&&['body','both','glutes','pose'].includes(scope)&&ctx.body.engine==='epic'&&!locked&&!ctx.fixed)
    onOutline?.(views,results,skip)
  return {...(temporaryPhotos&&{message,applied}),views:views.map(v=>({angle:v.angle,marks:v.marks.length,sections:v.spans.length,contour:v.outline?.samples.length})),results}
}
