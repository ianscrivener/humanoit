import {projectInputLimit} from '../platform/project-file.js'
import {reflectionStatusLabel} from './reflection-status.js'
import {sceneSpan,sceneTimingFailure} from '../studio/scene-timing.js'
import {groomMismatch,recordGroomEdit} from '../portrait/fiber-recipe.js'
import {moduleFailure} from '../platform/module-errors.js'
import {prepareAtlas} from '../head/tissue/atlas/index.js'
import {directLibrary} from '../platform/library-cache.js'
import {addGarmentPreset} from '../clothing/atelier.js'
import {starter} from '../content/starter.js'
import {hasClothing} from '../clothing/visibility.js'
import {skinLibrary} from '../skin/parameters.js'
import {faceFidelityStudy} from '../content/face-fidelity.js'
import {crossedHands} from '../content/crossed-hands.js'
import {definitionPreview} from '../epic/definition.js'
import {torsoPreview} from '../epic/torso.js'
import {measurementPreview} from './measurement-preview.js'
import {bindControl} from './control-properties.js'
import {markerProperties} from './selection-properties.js'
import {posing} from './pose-gizmo.js'
import {applySupports} from './support-locks.js'
import {jointProperties} from './parts.js'
import {clothingWorkspace} from '../clothing/workspace.js'
import {getAsset,cacheClothPreview} from './storage.js'
import {confirmHairExport} from '../hair-studio/export-terms.js'
import {characterNotice} from '../character/export-source.js'
import {stateType} from '../epic/identity-files.js'
import {identityKey,isRigged,checkRig,lockMessage} from '../rig/schema.js'
import {resetPoint,restoreTab} from './reset.js'
import {eyePresets,checkedPair} from '../portrait/creator-eyes.js'
import {eyePlayback} from '../app/eye-playback.js'
import {aimAtTarget} from './gaze-target.js'
import {gazeChanged} from '../posing/gaze-target.js'
import {dynamics,isLab} from './dynamics.js'
import {footLift} from './foot-lift.js'
import {motionPlayback} from './motion.js'
import './editor.css'
import {createStage} from '../studio/stage.js'
import {cameraTools} from '../studio/view.js'
import {creatorCamera} from '../studio/optics.js'
import {profileNames,qualitySet} from '../studio/quality.js'
import {overlay} from './overlay.js'
import {startPrecision} from './precision-panel.js'
import {rangeDialog} from './range-report.js'
import {shell,pages,libraryOverlay} from './shell.js'
import {project} from './models.js'
import {normalizeProject,lastSavedProject,rememberSavedProject,legacyDraft,listProjects,saveProject,saveOutfit,removeProject,saveAsset,readProject,needsPrivateCopy,labelOf,bundle,projectFilename} from './storage.js'
import {knownEngine,savedEngine,UnsupportedEngine} from './studio-presets.js'
import {bindRuntime,engineFor,openPreset,stateFor} from './runtime.js'
import {editorSession} from '../automation/session.js'
import {projectWorkspace,previousWorkspace,readWorkspaceProject} from './projects.js'
import {rememberTabWorkspace,tabSavedProject,workspaceFileTarget} from './workspace-identity.js'
import {bindDialogs} from './dialogs.js'
import {h,span,button,$,readFile,download,slug} from './ui.js'
import {preference} from './preferences.js'
import {capture,thumbnail} from './photo.js'
import {workshop} from '../accessories/workshop.js'
import {freeze,sameValue} from './snapshots.js'

const clone=structuredClone
let frozen
const query=new URLSearchParams(location.search)
let safeGraphics=query.get('graphics')==='safe'
function onGraphics(state){
  safeGraphics=true
  const viewport=ctx.dom.host.parentElement
  let notice=viewport.querySelector('.graphics-notice')
  if(!notice){
    notice=span('graphics-notice')
    notice.setAttribute('role','status')
    viewport.append(notice)
  }
  notice.textContent={
    safe:'Safe graphics · Untextured preview',
    lost:'Graphics interrupted. Waiting for your browser to restore the viewport. Save your changes.',
    restored:'Graphics restored · Safe graphics · Untextured preview',
    shader:'A shader failed. Switched to safe graphics with an untextured preview.',
    failed:'Preview paused. Save your changes before reopening the editor.'
  }[state]
}
const requestedFile=query.get('project')
// A file link opens the saved character, even if this tab last showed a
// preset. Only view options may accompany it, never demo state overrides.
const params=requestedFile?new URLSearchParams([...query].filter(([key])=>['tab','tool','motion','precision'].includes(key))):query
// Reload linked presets in this tab until Save or Open.
const preview=!requestedFile&&history.state?.presetPreview
const validTab=(tab,s)=>['Body','Style','Clothing','Pose'].includes(tab)||s.engine==='epic'&&['Face','Eyes','Hair','Hands','Feet','Dynamics','Animation'].includes(tab)
const cropFor=tab=>({Face:'head',Eyes:'eyes',Hair:'head',Hands:'hands',Feet:'feet'})[tab]||'full'
const ctx={
  measurements:measurementPreview(),
  bindControl(...args){bindControl(ctx,...args)},
  creatorSequence:params.has('clip')?false:params.get('sequences')==='creator'||params.get('source')==='creator'?true:undefined,
  undo:[],redo:[],pending:null,open:new Map(),watchers:[],saved:[],origin:null,
  get saveId(){return ctx.origin?.id},
  get isolatedHands(){return ctx.crop==='handPair'&&ctx.stage?.cropDepth>0},
  get resetLabel(){return ctx.saveId||ctx.origin?.file?'last save':'starting point'},
  gluteTab:params.get('hips')==='glutes'?'shape':'measure',
  breastTab:params.get('chest')==='breasts'?'shape':'measure',
  collection:'studio',prevCollection:'studio',query:'',compareKey:null,comparing:false,
  tab:'Body',sub:'Params',tabs:{},crop:'full',side:'both',units:preference('units'),resolution:preference('textureSize'),
  showRanges:false,showEnds:preference('showEnds'),ruler:preference('ruler'),compareSurvey:false,allBones:preference('allBones'),
  markers:true,marker:null,adding:false,gauge:null,globalBlend:true,poseMirror:true,loading:false,
  // The Blend panel has no measurement sliders. A full native range sweep
  // can wait until a measurement control or alignment operation reads it.
  get bounds(){return ctx.cachedBounds??=ctx.rangeTable()},
  watch(fn){ctx.watchers.push(fn);fn()},
  refresh(){for(const fn of ctx.watchers)fn();ctx.inspector.refresh()},
  repaint(){ctx.refresh();ctx.dom.update();ctx.guides?.paint();ctx.updateView()},
  updateView(){if(ctx.view&&ctx.model)ctx.dom.updateView()},
  panel(keep=false){ctx.dom.panel(keep)},
  hoverTape(id){ctx.guides.hover(id)},
  snapshot(includeView=false){
    const s=clone(ctx.s)
    if(includeView&&ctx.view&&!ctx.comparing)s.viewpoint=ctx.view.save(ctx.crop,ctx.crop==='eyes'?ctx.eyeSelection||'both':ctx.side)
    if(s.engine==='epic'&&ctx.model?.raw&&Object.keys(s.targets).length)s.solved=Array.from(ctx.model.raw)
    return s
  },
  rememberSelection(){
    return ctx.files.remember()
  },
  async recoverDraft(){
    return ctx.task('Opening prior draft…',async()=>{
      const draft=legacyDraft()
      delete draft.resetPoint
      const state=normalizeProject(draft,(await engineFor(savedEngine(draft))).library)
      await ctx.replace(state,{newProject:true})
    })
  },
  notify(label,error=false){
    const launcherError=$('dialog.pg-project-launcher[open] .pg-project-error')
    if(launcherError&&error)launcherError.textContent=label
    const toast=ctx.dom?.toast
    if(!toast)return
    clearTimeout(ctx.timer)
    toast.textContent=label;toast.classList.toggle('error',error);toast.classList.add('show')
    ctx.timer=setTimeout(()=>toast.classList.remove('show'),error?6800:2800)
  },
  error(e){console.error(e);ctx.notify(e?.message||String(e),true)},
  async task(label,fn,assistantSignal){
    if(ctx.loading)return
    ctx.loading=true
    const {busy,root}=ctx.dom
    const wasInert=root.inert
    busy.textContent=label;busy.hidden=false;root.inert=true
    try{return await fn()}catch(e){
      ctx.error(e)
      if(assistantSignal&&e instanceof UnsupportedEngine)throw e
    }
    finally{root.inert=wasInert;ctx.loading=false;busy.hidden=true}
  },
  draw(fit=false,follow=false,ranges=false,bodyEditing=false,blendPreview){
    const pose=ctx.previewDentalPose()
    const state=pose?{...ctx.s,head:{...ctx.s.head,expression:pose,rawExpression:{}}}:ctx.s
    const dragging=bodyEditing&&!ctx.motion.active&&!ctx.motion.dynamic
    const sample=dragging&&ctx.bodyPreview.fit?.sample
    const m=sceneSpan('Character identity fit',()=>ctx.fitIdentity(follow,sample?{...state,targets:sample.targets}:state,{
      inspectTeeth:ctx.showDental()&&!pose,
      measurementPreview:dragging?ctx.bodyPreview.fit:undefined,
      posePreview:dragging?ctx.bodyPreview.pose:undefined,
      blendPreview:dragging?blendPreview:undefined
    }))
    ctx.drawnDentalPose=pose
    ctx.model=m
    if(ranges)ctx.cachedBounds=ctx.tab==='Body'&&ctx.sub==='Blend'?null:ctx.rangeTable()
    // Reuse the fitted hair and tissue preview during a drag without
    // overriding the user's viewport material or outfit visibility.
    const look=ctx.hairPreview?.state===ctx.s?{...ctx.s.look,...ctx.hairPreview.look}:ctx.s.look
    const preview=dragging?{...look,bodyEditing:true,
      fixedGround:ctx.tab==='Face'||ctx.tab==='Eyes'||ctx.tab==='Hands'&&!ctx.bodyPreview.fit}:look
    if(ctx.motion.dynamic&&ctx.motion.active)return ctx.motion.refresh()
    if(ctx.motion.feet&&ctx.motion.active)return ctx.motion.refresh(fit)
    if(dragging&&!ctx.footLift.active){
      const {base,delta}=ctx.bodyPreview
      for(let i=0;i<delta.length;i++)delta[i]=m.positions[i]-base[i]
      ctx.clothing.previewSurface(ctx.bodyPreview)
    }
    const simulate=!dragging&&(ctx.dynamics.active()||preview.clothing!==false&&ctx.dynamics.hasGarments())
    const shown=simulate&&!ctx.motion.active?sceneSpan('Cloth/dynamics update',()=>ctx.dynamics.update(m,0,true)):m
    if(!ctx.footLift.active||!dragging)ctx.stage.update(shown,preview,fit)
    if(ctx.footLift.active)ctx.footLift.update(shown,dragging)
    ctx.motion?.refresh()
  },
  remember(snapshot){
    if(!snapshot)return
    ctx.undo.push(snapshot)
    if(ctx.undo.length>90)ctx.undo.shift()
    ctx.redo.length=0
    ctx.files.recovery.changed()
  },
  frozen(includeView=false){
    const s={...ctx.s}
    if(includeView&&ctx.view&&!ctx.comparing)s.viewpoint=ctx.view.save(ctx.crop,ctx.crop==='eyes'?ctx.eyeSelection||'both':ctx.side)
    if(s.engine==='epic'&&ctx.model?.raw&&Object.keys(s.targets).length)s.solved=Array.from(ctx.model.raw)
    frozen=freeze(s,frozen)
    return frozen
  },
  checkpoint(){return {s:ctx.frozen(),origin:ctx.origin}},
  editPolish(write,phase){
    // Switching out of clay/wire still requires a scene update. Color alone
    // leaves the body, floor shadows, wardrobe and plate geometry intact.
    const live=ctx.s.look.shade==='studio'&&!ctx.motion.active
    ctx.edit(s=>{
      write(s)
      s.look.shade='studio'
      if(live){
        ctx.stage.figure.updatePolish(s.look)
        ctx.stage.render()
      }
    },phase,{scene:!live})
  },
  edit(write,phase='commit',options={}){
    if(ctx.loading)return
    const first=!ctx.pending
    if(first)ctx.pending=sceneSpan('Undo checkpoint',()=>ctx.checkpoint())
    const end=phase!=='drag',{panel,measure,resetFit,scene=true,range,fit}=options
    try{
      const goal=ctx.gazeGoal
      write(ctx.s)
      if(end&&ctx.s.engine==='epic')recordGroomEdit(ctx.s,ctx.pending.s,ctx.body)
      // Gaze edits can come from Eyes, Expression, Precision or the raw rig.
      if(goal&&goal===ctx.gazeGoal&&gazeChanged(ctx.pending.s.head,ctx.s.head))ctx.gazeGoal=null
      if(isRigged(ctx.pending.s)&&identityKey(ctx.s)!==identityKey(ctx.pending.s)){
        ctx.s=clone(ctx.pending.s);ctx.pending=null
        ctx.panel(true);ctx.repaint();ctx.notify(lockMessage)
        return
      }
      // Static shape gestures share a preview lifetime. A local sculpt
      // keeps its fitted skeleton. Global edits still solve the moving pins.
      const face=ctx.tab==='Face'||ctx.tab==='Eyes'
      const digits=(ctx.tab==='Hands'||ctx.tab==='Feet')&&ctx.sub==='Shape'
      const modeling=ctx.tab==='Body'||digits||face
      // Pose gestures move the fitted skeleton. Keep the identity cache
      // intact and carry clothing with the skin until the final contact fit.
      const pose=posing(ctx)||(ctx.tab==='Hands'||ctx.tab==='Feet')&&ctx.sub==='Pose'
      const bodyEditing=scene&&!end&&(pose||ctx.s.engine==='epic'&&modeling)&&!ctx.motion.active&&!ctx.motion.dynamic
      if(!bodyEditing){ctx.bodyPreview=null;ctx.measurements.cancel()}
      else{
        if(!ctx.bodyPreview||first){
          const displayed=ctx.stage.figure.geometry.attributes.position.array
          const region=options.torso??(options.definition?'muscleDefinition':null)
          if(region){
            const start=ctx.pending.s.detail[region]
            const render=options.torso?torsoPreview(ctx.body,ctx.model,displayed,region,start):
              definitionPreview(ctx.body,ctx.model,displayed,start)
            ctx.bodyPreview={region,render}
          }else{
            const base=ctx.model.positions.slice()
            // Face and digit controls leave body measurements alone. The
            // neck is the exception because it moves the skeleton as well.
            ctx.bodyPreview={base,delta:new Float32Array(base.length),scale:1}
            if(!measure&&!options.neck&&(face||pose||digits)){
              ctx.bodyPreview.pose=face?{face:ctx.body.head.facePreview(ctx.model.head)}:{}
            }else ctx.bodyPreview.fit={fixedSculpt:!!measure}
          }
        }
        const {region,render}=ctx.bodyPreview
        if(render){
          const surface=render(ctx.s.detail[region])
          ctx.clothing.previewSurface(surface)
          ctx.stage.previewSurface(surface)
          options.updateReadings?.()
          return
        }
      }
      if(measure){
        ctx.s.solved=null
        // A subsequent body fit is a new edit on top of the blended shape.
        const layer=ctx.s.layers.at(-1)
        if(layer?.sources.some(v=>v.weight>0))layer.sealed=true
        if(bodyEditing&&!resetFit&&ctx.s.reference&&!ctx.file&&!layer){
          const stableFat=!ctx.s.ranges?.creatorFit&&Number.isFinite(ctx.s.targets[27])
          const fatOnly=stableFat&&options.measurementId===27
          const gesture=ctx.bodyPreview
          if(ctx.measurements.request(gesture,ctx.model,ctx.s.targets,{stableFat,fatOnly},sample=>{
            if(gesture!==ctx.bodyPreview||!ctx.pending||ctx.loading)return
            try{
              gesture.fit.sample=sample
              ctx.draw(false,true,false,true)
              ctx.refresh()
            }catch(error){ctx.abortEdit(error)}
          }))return
        }
      }
      const adjust=end&&(range||measure||ctx.rebounds)
      if(scene&&end&&pose&&ctx.supports?.size)applySupports(ctx)
      if(scene&&end&&ctx.gazeGoal&&(pose||ctx.tab==='Body'||ctx.s.pose!==ctx.pending.s.pose))aimAtTarget(ctx)
      if(scene)sceneSpan('Editor character draw',()=>ctx.draw(!!fit,measure&&!resetFit,adjust,bodyEditing,options.blendPreview))
      else if(adjust)ctx.cachedBounds=ctx.rangeTable()
      // A slider release is another solve. Preserve its result even after
      // the last pin disappears so undo, reload and rigging see the same body.
      if(measure&&scene&&ctx.s.ranges?.creatorFit&&Object.keys(ctx.pending.s.targets).length&&!Object.keys(ctx.s.targets).length){
        ctx.s.solved=Array.from(ctx.model.raw)
      }
      if(end){
        ctx.rebounds=false
        const before=ctx.pending.s,after=sceneSpan('Freeze editor state',()=>ctx.frozen())
        if(after!==before&&!sameValue(before,after))ctx.remember(ctx.pending)
        ctx.pending=null
        if(panel)sceneSpan('Rebuild editor panel',()=>ctx.panel(true))
      }
      // Stage render already repaints guides and camera controls. Between
      // the first input and release only the bound fields have changed.
      if(bodyEditing&&!first)ctx.refresh()
      else sceneSpan('Repaint editor UI',()=>ctx.repaint())
    }catch(err){ctx.abortEdit(err)}
  },
  abortEdit(err){
    sceneTimingFailure('Editor edit aborted')
    ctx.bodyPreview=null;ctx.measurements.cancel()
    const snapshot=ctx.pending;ctx.pending=null
    if(snapshot){ctx.s=clone(snapshot.s);ctx.draw(false,false,true);ctx.panel(true);ctx.repaint()}
    ctx.error(err)
  },
  async setup(state,{fit=true,restore=false,id,origin,tab,sub,keep=false,newProject=false,fresh=false,assistantSignal}={}){
    ctx.supports?.clear()
    ctx.bodyPreview=null;ctx.measurements.cancel()
    ctx.footLift.cancel(false)
    ctx.beforeFootTests=null
    ctx.footCloseUp=null
    ctx.gazeGoal=null
    if(newProject){
      ctx.armSide='both'
      ctx.resumeDynamic=null
      if(ctx.assistant.enabled&&!ctx.assistant.openingProject(assistantSignal))ctx.assistant.leaveProject()
    }
    if(newProject||ctx.s?.engine!==state.engine)ctx.inspector.select(null)
    const continuing=ctx.motion.dynamic&&!ctx.motion.clothing&&restore&&state.engine==='epic'&&(!tab||tab==='Body')
    const resume=ctx.motion.dynamic&&!ctx.motion.clothing&&!continuing&&!newProject?ctx.motion.time:null
    if(!continuing)ctx.motion.stop(false)
    ctx.clothing.clear()
    ctx.dynamics.clear()
    const changeEngine=ctx.s?.engine!==state.engine||!ctx.stage
    // Viewpoints belong to saved files. Undoing a tweak or replacing a map
    // should leave the live camera where the artist put it.
    const importedCopy=!origin&&needsPrivateCopy(state)
    const viewpoint=state.viewpoint
    if(viewpoint){state={...state};delete state.viewpoint}
    if(changeEngine||!restore){
      ctx.balance=null
      ctx.precision=null
    }
    // Assign before the first checkpoint so undo, renaming and replacing a
    // hairstyle cannot detach the draft from its local generation history.
    if(state.engine==='epic')state.hairHistoryId??=id||crypto.randomUUID()
    if(origin?.state.hairHistoryId)state.hairHistoryId=origin.state.hairHistoryId
    if(isRigged(state))await checkRig(state,getAsset)
    if(state.engine==='epic'){
      if(directLibrary&&state.head?.tissue)await prepareAtlas()
      const {usesFootProfile,loadFootProfile}=await import('./footsie-profile.js')
      if(usesFootProfile(state))await loadFootProfile().catch(()=>ctx.notify(directLibrary?'Could not download fitted feet. Reopen to retry.':'Fitted foot details unavailable. Check Settings → Integrations → Packages.'))
    }
    await ctx.openIdentity(state)
    if(state.engine==='epic')ctx.measurements.warm()
    if(!restore&&(!keep||newProject))ctx.motion.projectClip(state.startClip)
    if(params.has('precision')){
      startPrecision(ctx,params.get('precision'))
      params.delete('precision')
    }
    if(changeEngine){
      ctx.joint=ctx.boneEnd=null
      ctx.eyes.set('off')
      ctx.view?.dispose();ctx.guides?.dispose();ctx.stage?.dispose()
      ctx.stage=await createStage(ctx.dom.host,ctx.runtime.root,{panOnDrag:true,safeGraphics,onGraphics,
        syntheticComparison:new URL(location.href).searchParams.get('syntheticComparison')==='1',
        onReflectionStatus:status=>{
          const badge=ctx.dom.reflections,text=reflectionStatusLabel(status)
          if(badge.textContent!==text)badge.textContent=text
          badge.hidden=!text
          badge.dataset.state=status.state
        }})
      ctx.dom.diagnostics.attach()
      ctx.dom.references.attach()
      ctx.view=cameraTools(ctx.stage,ctx.dom.host)
      ctx.guides=overlay(ctx,ctx.dom.host)
      ctx.stage.onRender.add(()=>{ctx.guides.paint();ctx.updateView()})
    }else if(ctx.comparing)ctx.stage.clearComparison()
    ctx.comparing=false
    ctx.view.stop()
    ctx.clothing.attach()
    ctx.workshop??=workshop(ctx)
    ctx.workshop.attach()
    ctx.stage.setOptics(state.camera)
    ctx.stage.setProjection(!!state.camera?.ortho)
    if(!keep&&!restore||tab&&tab!=='Style'||sub&&sub!=='Textures')ctx.leaveTextureInspection(true)
    await ctx.restoreAssets()
    ctx.origin=origin??resetPoint(state,ctx.saved.find(row=>row.id===id))
    if(importedCopy)ctx.origin.migration={}
    if(fresh)ctx.origin.fresh=true
    ctx.tab=validTab(tab||ctx.tab,state)?tab||ctx.tab:'Body'
    const list=pages(ctx)[ctx.tab]
    ctx.sub=list.includes(sub)?sub:list.includes(ctx.sub)?ctx.sub:list[0]
    if(ctx.tab==='Face'&&['Sculpt','Transform','Blend'].includes(ctx.sub))await Promise.all([ctx.body.head.enableCreator(),ctx.body.head.enablePicking()])
    if(ctx.s.engine!=='epic'&&ctx.collection!=='saved')ctx.collection='studio'
    if(!keep&&!restore&&!id){
      const type=ctx.library?.get(ctx.s.preset)?.kind
      ctx.collection=ctx.prevCollection=type==='fixed'?'fixed':type==='preset'?'creator':'studio'
      ctx.query=''
    }
    ctx.pending=null;ctx.adding=false
    if(viewpoint){
      ctx.crop=viewpoint.crop
      if(ctx.crop==='eyes')ctx.eyeSelection=viewpoint.side
      else ctx.side=viewpoint.side
    }
    ctx.guides.hover(null,false)
    ctx.draw(fit||changeEngine,false,true)
    await ctx.workshop.ready()
    if(isLab(ctx.tab))ctx.dynamics.enter()
    ctx.dom.tabsUI();ctx.dom.library();ctx.panel(keep||restore);ctx.repaint()
    if(viewpoint){
      ctx.view.restore(viewpoint);ctx.updateView()
    }else if(fit||changeEngine){
      ctx.crop=ctx.featureCrop()|| (ctx.tab==='Style'&&ctx.sub==='Makeup'?'head':cropFor(ctx.tab))
      if(ctx.crop!=='full')ctx.focus(ctx.crop,false)
      else ctx.updateView()
    }
    if(resume!=null)await ctx.motion.startRoutine(resume)
    if(newProject&&!assistantSignal)ctx.assistant.restore()
    const mismatch=state.engine==='epic'&&groomMismatch(state.look,ctx.body)
    if(mismatch)ctx.notify(mismatch+' Rebind in Hair → Brows & lashes to restore brush and photo edits.',true)
  },
  async replace(state,options={}){
    if(options.newProject)return ctx.files.activate({state,...options})
    if(isRigged(ctx.s)&&ctx.s.rig.signature===state.rig?.signature&&identityKey(ctx.s)!==identityKey(state))throw Error(lockMessage)
    if(!ctx.clothing.confirmReplace(state.wardrobe))return false
    const prev=ctx.checkpoint()
    const restoreTests=ctx.clothing.clearTests(state.wardrobe)
    try{
      if(options.resetFace){ctx.marker=null;ctx.gauge=null;ctx.globalBlend=true}
      await ctx.setup(state,{origin:ctx.origin,...options})
      ctx.remember(prev)
      if(options.id)ctx.rememberSelection()
      ctx.repaint()
      return true
    }catch(e){
      restoreTests()
      await ctx.setup(clone(prev.s),{origin:prev.origin,fit:false,restore:true})
      throw e
    }
  },
  travel(dir){
    const from=dir<0?ctx.undo:ctx.redo,to=dir<0?ctx.redo:ctx.undo
    if(!from.length||ctx.loading)return
    return ctx.task(dir<0?'Undoing…':'Redoing…',async()=>{
      const next=from.at(-1)
      if(!ctx.clothing.confirmReplace(next.s.wardrobe))return
      const last=ctx.checkpoint()
      const fit=last.s.preset!==next.s.preset||ctx.comparing
      const restoreTests=ctx.clothing.clearTests(next.s.wardrobe)
      try{
        await ctx.setup(clone(next.s),{fit,origin:next.origin,restore:true})
        to.push(last);from.pop()
        if(last.origin!==ctx.origin)ctx.rememberSelection()
        ctx.files.recovery.changed()
        ctx.repaint()
        ctx.dom.toast.classList.remove('show')
      }catch(e){
        restoreTests()
        await ctx.setup(clone(last.s),{fit:false,origin:last.origin,restore:true})
        throw e
      }
    })
  },
  async loadCard(id,saved){
    if(saved)return ctx.files.open({id,name:saved.state.name})
    if(isRigged(ctx.s))return ctx.notify(lockMessage)
    return ctx.task('Opening '+labelOf(id)+'…',async()=>{
      const s=await openPreset(id,ctx.s.engine,ctx.library,{previous:ctx.s,onWarning:message=>ctx.notify(message,true)})
      if(hasClothing(ctx.s))s.look.clothing=ctx.s.look.clothing
      // Keep the editor's range options without revealing the preset's fit tapes.
      s.ranges={...ctx.s.ranges,showMeasurements:s.ranges.showMeasurements&&ctx.s.ranges.showMeasurements}
      if(ctx.s.camera)s.camera=clone(ctx.s.camera)
      if(!await ctx.replace(s,{newProject:true}))return false
      ctx.drawer(null)
      return true
    })
  },
  cacheClothPreview(id,drape){
    const row=ctx.saved.find(project=>project.id===ctx.saveId)
    cacheClothPreview(row,id,drape).catch(e=>console.warn('Could not cache the cloth preview.',e))
  },
  save(asNew=false){
    if(ctx.hairPreview)return ctx.notify('Apply or leave the hairstyle preview before saving the project.')
    return ctx.task('Saving locally…',async()=>{
      const scope=ctx.s.hairHistoryId
      const id=asNew?undefined:ctx.saveId
      // An imported project can open detached from an existing saved project.
      const fork=!!scope&&!id&&(asNew||ctx.saved.some(row=>(row.state.hairHistoryId||row.id)===scope))
      const snapshot=ctx.snapshot(true)
      // Only settled drapes have rest snapshots. Keep the cache for hidden
      // garments too, before the temporary publication layers replace them.
      const cloth=ctx.clothing.previewSnapshot()
      const thumb=await ctx.motion.still(()=>thumbnail(ctx))
      const savedId=await saveProject(snapshot,thumb,id,fork,cloth)
      if(asNew&&ctx.origin.file){
        ctx.saved=await listProjects()
        ctx.collection='saved';ctx.query=''
        ctx.dom.library()
        ctx.notify('Saved a browser preset. The workspace file stays open.')
        return
      }
      if(fork)ctx.s.hairHistoryId=snapshot.hairHistoryId=savedId
      let recentError=false
      if(snapshot.hairHistoryId&&snapshot.look.clothing!==false&&snapshot.wardrobe?.items.some(i=>i.visible)){
        try{await saveOutfit(snapshot.wardrobe,thumb,snapshot.hairHistoryId)}
        catch{recentError=true}
        if(ctx.tab==='Clothing'&&ctx.sub==='Library')ctx.panel(true)
      }
      ctx.saved=await listProjects()
      // Use the exact revision that IndexedDB committed. A second Date.now()
      // differs from the version read back on reload.
      const point=resetPoint(snapshot,ctx.saved.find(row=>row.id===savedId))
      Object.assign(ctx.origin,point,{file:undefined,version:undefined})
      ctx.files.mark()
      if(ctx.motion.dynamic)ctx.motion.rememberRoutine()
      for(const entry of [...ctx.undo,...ctx.redo]){
        if(entry.origin.id===savedId)Object.assign(entry.origin,point)
      }
      ctx.repaint()
      if(asNew){ctx.collection='saved';ctx.query=''}
      ctx.dom.library();await ctx.rememberSelection();ctx.notify(recentError?'Project saved. Could not update recent outfits.':'Saved locally · Reset now returns to this save',recentError)
    })
  },
  deleteSaved(item){
    return ctx.task('Removing saved copy…',async()=>{
      await removeProject(item.id)
      ctx.files.forget(item.id)
      if(lastSavedProject(ctx.saved)?.id===item.id)rememberSavedProject(null)
      for(const {origin} of [ctx,...ctx.undo,...ctx.redo]){
        if(origin.id===item.id)Object.assign(origin,{id:undefined,updated:undefined})
      }
      ctx.repaint()
      ctx.saved=await listProjects();ctx.dom.library()
      ctx.notify('Removed saved copy')
    })
  },
  async downloadProject(state=ctx.snapshot(true)){
    if(!await confirmHairExport(state.look?.groom,undefined,state.attachments?.groom?.id).catch(e=>{ctx.error(e);return false}))return false
    const notice=characterNotice(ctx.runtime.root,state,'project')
    return ctx.task('Packing project…',async()=>download(await bundle(state),projectFilename(state),'application/zip',{covered:!!notice,kind:notice}))
  },
  async importDocument(file){
    return ctx.task('Importing '+file.name+'…',async()=>{
      const bytes=new Uint8Array(await file.arrayBuffer())
      const kind=stateType(bytes)
      if(kind){
        if(isRigged(ctx.s))throw Error(lockMessage)
        const result=await ctx.importCreatorState(file,bytes,kind)
        if(!await ctx.replace(result.state,{id:ctx.saveId,tab:result.tab,sub:kind==='body'?'Params':'Sculpt'}))return false
        ctx.notify(result.message)
      }else if(/\.(face|body|bin)$/i.test(file.name))throw Error('Choose a Creator body or face state for the current template.')
      else if(/\.dna$/i.test(file.name)){
        const result=await ctx.importDNA(file,bytes,await saveAsset(bytes,file.name))
        if(!await ctx.replace(result.state,{newProject:true,tab:result.tab,sub:result.tab==='Body'?'Params':'Shape'}))return false
        ctx.notify(result.message)
      }else{
        const library=(await engineFor('epic')).library
        let state
        if(/\.json$/i.test(file.name)){
          const json=JSON.parse(new TextDecoder().decode(bytes))
          if(json.version===1&&json.head&&!json.preset)return ctx.importPrecision(json)
        }
        state=await readProject(bytes,library)
        if(!await ctx.replace(state,{newProject:true}))return false
        ctx.notify('Opened '+state.name+(needsPrivateCopy(state)?' · Save As to keep the converted copy.':''))
      }
      ctx.drawer(null)
      return true
    })
  },
  async addGarment(slot,file,fit){
    if(ctx.s.engine!=='epic')return ctx.notify('Switch to the MetaHuman body to fit a garment.')
    file??=await readFile('.glb')
    if(!file)return
    if(!fit)return ctx.chooseGarment(file,slot)
    if(file.size>128e6)return ctx.notify('Choose an embedded GLB under 128 MB',true)
    return ctx.task('Fitting garment…',async()=>{
      const s=ctx.snapshot()
      s.attachments[slot]=await saveAsset(await file.arrayBuffer(),file.name,{fit})
      s.look[slot]='custom';s.look.clothing=true;s.look.shade='studio'
      await ctx.replace(s,{fit:false,tab:'Clothing',sub:'Outfit',keep:true})
      ctx.notify('Fitted '+file.name)
    })
  },
  removeGarment(slot){
    return ctx.task('Removing garment…',async()=>{
      const s=ctx.snapshot()
      delete s.attachments[slot];s.look[slot]='none'
      await ctx.replace(s,{fit:false,keep:true})
    })
  },
  capture(){return ctx.task('Capturing…',async()=>download(await capture(ctx),slug(ctx.s.name)+'.png','image/png',{covered:false}))},
  characterSheet(){return ctx.task('Drawing character sheet…',async()=>{
    const {characterSheet}=await import('./character-sheet.js')
    download(await characterSheet(ctx),slug(ctx.s.name)+'-sheet.png','image/png',{covered:false})
  })},
  compare(id){
    if(id&&ctx.dom.references.active)ctx.dom.references.close()
    return ctx.task(id?'Opening comparison…':'Closing comparison…',async()=>{
      ctx.motion.stop()
      ctx.view.stop()
      if(id){
        const state=ctx.snapshot()
        try{
          const {model,look,label}=await ctx.compareFrame(id)
          await ctx.stage.compare(model,look,label)
          ctx.compareKey=id;ctx.comparing=true
        }finally{
          ctx.s=state
          ctx.draw(true,false,true)
        }
      }else{ctx.comparing=false;await ctx.stage.compare(null)}
      ctx.crop='full';ctx.dom.library();ctx.repaint()
    })
  },
  drawer(kind){
    const {root}=ctx.dom
    if(kind==='gallery'&&!libraryOverlay())root.classList.toggle('no-library')
    else if(kind==='inspector'&&innerWidth>=1024)root.classList.toggle('no-inspector')
    else{
      const open=kind&&!root.classList.contains('open-'+kind)
      root.classList.remove('open-gallery','open-inspector')
      if(open)root.classList.add('open-'+kind)
    }
    ctx.dom.update()
  },
  maximize(){
    ctx.drawer(null)
    ctx.dom.root.classList.toggle('maximized')
    ctx.view.stop();ctx.updateView()
  },
  toggleProjection(){
    ctx.view.stop()
    const ortho=!ctx.stage.camera.isOrthographicCamera
    ctx.stage.setProjection(ortho)
    ctx.s.camera={...ctx.s.camera,ortho}
    ctx.inspector.refresh()
  },
  shade(v){ctx.edit(s=>s.look.shade=v,'commit',{panel:['Style','Clothing','Eyes','Hair','Pose'].includes(ctx.tab)})},
  setDigitSide(side){
    ctx.side=side
    ctx.panel(true)
    if(ctx.tab!=='Hands'||!ctx.isolatedHands)ctx.focus(ctx.tab.toLowerCase())
  },
  setPose(id){
    ctx.supports?.clear()
    ctx.motion.stop(false)
    const reframePair=ctx.isolatedHands&&(id!==ctx.s.pose||ctx.s.poseOffsets||ctx.s.poseGround!=null)
    ctx.edit(s=>{
      if(s.poseOffsets){s.angles={};s.translations={};s.poseOffsets=null;delete s.keepRootHeight;delete s.footContact}
      delete s.poseGround
      s.pose=id
    },'commit',{panel:ctx.tab==='Pose'})
    if(ctx.dom.references.active){
      // Resolve the underlying studio camera without moving the board's
      // independent pan and zoom. It is still used by PNG and project saves.
      if(reframePair)ctx.view.focus('handPair','front',false,ctx.side)
      return
    }
    // A different body pose can move the hands behind the close-up crop.
    if(reframePair||['head','feet','hands'].includes(ctx.crop))ctx.focus(ctx.crop)
    else if(ctx.crop==='full'&&ctx.stage.orbit.getDistance()>=.9*ctx.stage.baseDistance)ctx.focus('full')
  },
  focus(id,animated=true,eyeSide=ctx.eyeSelection||'both'){
    ctx.crop=id
    ctx.beforeFootTests=null
    ctx.footCloseUp=null
    const side=id==='eyes'?eyeSide:ctx.side
    if(ctx.dom.references.active){
      ctx.dom.references.frameRegion(id,side)
      animated=false
    }
    if(id==='full'&&ctx.comparing){ctx.view.stop();ctx.stage.frame()}
    else ctx.view.focus(id,['head','eyes','mouth','full','far','handPair'].includes(id)?'front':id==='feet'||id==='hands'?(['Hands','Feet'].includes(ctx.tab)?'surface':'threeQuarter'):null,animated,side)
    ctx.updateView()
  },
  featureCrop(){
    if(ctx.tab==='Animation'&&ctx.sub==='Voice')return 'head'
    if(ctx.tab==='Face'&&ctx.sub==='Features')return ctx.featureTool==='lashes'?'eyes':'mouth'
    if(ctx.tab==='Hair'&&ctx.sub==='Brows & lashes')return 'eyes'
  },
  showDental(){
    const teeth=ctx.tab==='Style'&&ctx.sub==='Textures'&&ctx.textureTeeth===true
    return ctx.s.engine==='epic'&&!ctx.suspendDental&&(teeth||ctx.featureCrop()==='mouth'&&ctx.teethVisible!==false)
  },
  previewDentalPose(){
    return ctx.showDental()&&ctx.featureCrop()==='mouth'?ctx.dentalPose||'':''
  },
  leaveTextureInspection(){
    ctx.textureTeeth=false
  },
  refreshDental(){
    const pose=ctx.previewDentalPose()
    if(ctx.drawnDentalPose!==pose||!!ctx.model?.head?.inspectTeeth!==(ctx.showDental()&&!pose))ctx.draw()
  },
  prepareSculpt(){
    const head=ctx.body.head
    if(ctx.tab==='Face'&&['Sculpt','Transform','Blend'].includes(ctx.sub)&&head&&(!head.direct||!head.picker)){
      return ctx.task('Preparing Creator landmarks…',async()=>{
        await Promise.all([head.enableCreator(),head.enablePicking()])
        ctx.panel(true);ctx.repaint()
      })
    }
  },
  switchTab(id,preserve=false,sub){
    ctx.balance?.cancel()
    if(!validTab(id,ctx.s))return
    if(id!=='Feet'||sub==='Measure')ctx.footLift.cancel()
    const lab=isLab(id),leaving=isLab(ctx.tab)
    if(lab&&leaving)preserve=true
    const resume=leaving&&id==='Body'?ctx.resumeDynamic:null
    if(!lab)ctx.resumeDynamic=null
    else if(!leaving)ctx.resumeDynamic=ctx.motion.dynamic&&!ctx.motion.clothing?ctx.motion.time:null
    if(ctx.tab==='Animation'&&ctx.sub==='Voice'&&id!=='Animation')ctx.motion.stop()
    if(ctx.motion.dynamic){
      if(id!==(ctx.motion.clothing?'Clothing':'Body'))ctx.motion.stop()
    }else if(!lab&&!(ctx.motion.feet&&id==='Feet'&&sub!=='Measure')&&(id!=='Pose'||ctx.tab==='Body'&&ctx.motion.active||leaving))ctx.motion.stop()
    ctx.dom.showTool()
    if(id!=='Face'&&ctx.tab==='Face'&&ctx.sub==='Features')ctx.teethVisible=true
    ctx.tabs[ctx.tab]=ctx.sub
    // Following a control can cross tool tabs without replacing the
    // reference photos being used to inspect that very control.
    ctx.dom.preview.toolChanged(preserve)
    ctx.tab=id;ctx.sub=sub||ctx.tabs[id]||pages(ctx)[id][0]
    if(ctx.tab!=='Style'||ctx.sub!=='Textures')ctx.leaveTextureInspection()
    if(leaving||lab)ctx.dynamics.enter()
    ctx.adding=false;ctx.guides.hover(null)
    ctx.refreshDental();ctx.dom.tabsUI();ctx.panel();ctx.repaint();ctx.prepareSculpt()
    if(resume!=null)ctx.motion.startRoutine(resume)
    // Adjusting the skin or studio lighting should keep the same framing
    // as the fingers. Explicit camera and focus controls still reframe.
    if(ctx.isolatedHands&&(id==='Hands'||id==='Style'))return
    if(!preserve)ctx.focus(ctx.featureCrop()||(id==='Style'&&['Skin','Makeup'].includes(ctx.sub)?'head':cropFor(id)))
  },
  switchSub(id){
    if(id==='Measure')ctx.footLift.cancel()
    ctx.balance?.cancel()
    ctx.dom.preview.toolChanged()
    if(!ctx.motion.dynamic&&id!=='Motion'&&!isLab(ctx.tab)&&!(ctx.motion.feet&&ctx.tab==='Feet'&&id!=='Measure'))ctx.motion.stop()
    if(ctx.tab==='Face'&&ctx.sub==='Features'&&id!=='Features')ctx.teethVisible=true
    ctx.sub=id;ctx.tabs[ctx.tab]=id;if(isLab(ctx.tab))ctx.dynamics.enter();ctx.adding=false;ctx.guides.hover(null)
    if(ctx.tab!=='Style'||ctx.sub!=='Textures')ctx.leaveTextureInspection()
    ctx.refreshDental();ctx.panel();ctx.repaint();ctx.prepareSculpt()
    if(ctx.featureCrop())return ctx.focus(ctx.featureCrop())
    if(ctx.crop==='mouth'&&ctx.tab==='Face')ctx.focus('head')
    if(ctx.tab==='Hair'||ctx.tab==='Style'&&!ctx.isolatedHands&&['Skin','Makeup'].includes(ctx.sub))ctx.focus('head')
  },
  selectJoint(id,end=null){
    if(id)ctx.motion.stop()
    if(ctx.joint!==id||ctx.boneEnd!==end)ctx.poseAxes=false
    ctx.joint=id;ctx.boneEnd=end
    if(id)ctx.poseBones=true
    ctx.inspector.select(id?jointProperties(ctx,id,end):null)
    ctx.repaint()
  },
  markerList(){
    return ctx.sub==='Sculpt'?ctx.body.head.markers(ctx.s.head):ctx.body.head.gizmos
  },
  markerLimits(mark,field,i,sculpt=ctx.sub==='Sculpt'){
    const rot=field==='rotation'
    if(ctx.s.head.symmetry&&mark.id===mark.mirror&&(!rot&&i===0||rot&&i!==0))return [0,0]
    if(sculpt)return [-38,38]
    if(ctx.s.head.bounds===false)return rot?[-90,90]:[-60,60]
    const l=ctx.body.head.transformInfo(ctx.s.head,mark.id)||mark.limits
    return rot?[l.minRotation[i],l.maxRotation[i]]:[l.min[i],l.max[i]]
  },
  selectMarker(id,orient){
    ctx.marker=id;ctx.globalBlend=id==='global'
    ctx.inspector.select(markerProperties(ctx,id))
    if(orient&&/back|occip/i.test(id))ctx.view.orient('back')
    ctx.panel(true);ctx.repaint()
  },
  changeLandmark(vertex,add){
    if(ctx.loading||ctx.tab!=='Face'||ctx.sub!=='Sculpt'||isRigged(ctx.s))return
    ctx.adding=false
    ctx.edit(s=>ctx.body.head.writeLayout(s.head,vertex,add),'commit',{panel:true})
    const mark=add&&ctx.markerList().find(x=>x.vertex===vertex)
    if(mark)ctx.selectMarker(mark.id,false)
  },
  toggleMarkerPin(id){
    ctx.edit(s=>{
      const a=s.head.pins,p=a.indexOf(id)
      if(p<0)a.push(id);else a.splice(p,1)
    },'commit',{panel:true})
  },
  setMarker(s,mark,field,value,soft=false,sculpt=ctx.sub==='Sculpt'){
    const h=s.head
    if(sculpt)return ctx.body.head.stroke(h,ctx.pending.s.head,mark,value)
    ctx.body.head.editRegion(h,ctx.pending.s.head,mark,field,value,soft)
  },
  convertFixed(){
    return ctx.task('Converting fixed body…',async()=>{
      const {convertFixed}=await import('./conform-dialog.js')
      await convertFixed(ctx)
    })
  },
  resetParametricBody(){
    return ctx.task('Restoring Creator body…',async()=>{
      const state=ctx.snapshot(),neutral=project('neutral')
      for(const field of ['preset','scale','prior','targets','solved','parametric','bodyDelta','sourceRaw','blend','layers','clean','custom','detail'])
        state[field]=neutral[field]
      delete state.attachments.body
      await ctx.replace(state,{keep:true,fit:true,id:ctx.saveId})
      ctx.notify('Neutral body restored. Undo brings back the previous shape.')
    })
  },
  changeLayers(write,keep=true){
    return ctx.task('Loading blend sources…',async()=>{
      const state=ctx.snapshot()
      const before=state.layers.slice(),last=before.at(-1)
      write(state.layers,state)
      const removed=before.find(layer=>!state.layers.includes(layer))
      if(removed?.pair&&state.head.appliedBlends)state.head.appliedBlends=state.head.appliedBlends.filter(step=>step.pair!==removed.pair)
      if(removed?.sources.some(v=>v.weight>0)){
        if(removed===last&&removed.pins&&!Object.keys(state.targets).length){
          state.targets={...removed.pins};state.solved=removed.anchor??null
        }else state.solved=null
      }
      await ctx.replace(state,{fit:false,keep,id:ctx.saveId})
    })
  },
  bakeBlend(){
    if(ctx.s.engine==='momentum'){
      const values={...ctx.model.values}
      ctx.edit(s=>{s.targets=values;s.blend.amount=0},'commit',{panel:true})
    }else if(ctx.s.layers.length)ctx.changeLayers(list=>{list.at(-1).sealed=true})
    else ctx.edit(s=>{
      s.sourceRaw=Array.from(ctx.model.raw);s.prior=null;s.blend.amount=0;s.solved=null
    },'commit',{measure:true,panel:true,resetFit:true})
  },
  resetPart(all=false){
    if(ctx.hairPreview)return ctx.notify('Apply or leave the hairstyle preview before resetting.')
    const tab=ctx.tab,base=ctx.origin.state
    const label=all?'Project':tab==='Hair'?ctx.sub:tab
    return ctx.task('Resetting '+label+'…',async()=>{
      const current=ctx.snapshot()
      const state=all?clone(base):restoreTab(clone(current),base,tab,ctx.sub,ctx.body.head)
      if(JSON.stringify(current)===JSON.stringify(state))return ctx.notify(label+' already matches the '+ctx.resetLabel)
      if(!await ctx.replace(state,{id:ctx.saveId,fit:false,keep:true,restore:true,resetFace:all||tab==='Face'}))return
      ctx.notify(label+' restored to '+ctx.resetLabel+' · Undo to bring back edits')
    })
  }
}
ctx.footLift=footLift(ctx)
ctx.eyes=eyePlayback(()=>ctx.stage.renderer.domElement,sample=>{
  if(!ctx.stage||ctx.loading&&sample||ctx.motion?.active||ctx.model?.head?.inspectTeeth)return
  if(ctx.stage.figure.animateEyes(sample,ctx.s.head)){
    ctx.stage.renderer.shadowMap.needsUpdate=true
    ctx.stage.render()
  }
})
ctx.clothing=clothingWorkspace(ctx)
ctx.dynamics=dynamics(ctx)
ctx.motion=motionPlayback(ctx)
bindRuntime(ctx)
function refreshAccessories(){
  if(ctx.tab==='Clothing'&&ctx.sub==='Library')ctx.panel(true)
}
window.addEventListener('humanoit-accessories-changed',refreshAccessories)
window.addEventListener('humanoit-library-installed',()=>{
  if(ctx.tab==='Face'||ctx.tab==='Hair'||ctx.tab==='Feet')ctx.panel(true)
  else refreshAccessories()
})
bindDialogs(ctx)
ctx.files=projectWorkspace(ctx)
ctx.assistant=editorSession(ctx)
export async function start(choice,previousEntry=history.state){
  if(choice?.safeGraphics)safeGraphics=true
  // The wizard is a view in this history entry, independent of the selected
  // project. Launcher choices and explicit editor links own their startup.
  const restoreWizard=!choice&&!query.size&&history.state?.wizardOpen
  const recover=!choice&&!requestedFile&&!query.has('preset')&&!query.has('engine')&&!query.has('source')&&history.state?.assistantRecovery
  const loading=$('#loading')
  const progress=$('progress',loading)
  const hint=$('[role="status"]',loading)
  function advance(value,message){
    progress.value=value
    if(hint.textContent!==message)hint.textContent=message
  }
  try{
    ctx.saved=await listProjects().catch(()=>[])
    const workspace=choice||(requestedFile?{file:requestedFile}:previousWorkspace())
    // A tab may restore only the project identity it carried itself. The
    // browser-wide saved selection is a library highlight, not startup state.
    const record=tabSavedProject(workspace,ctx.saved)
    const prev=record?.state
    let origin
    const key=params.get('source')==='creator'?'neutral':params.get('preset')||choice?.preset||preview?.key
    const asked=params.get('engine')||choice?.engine||preview?.engine||(!key&&(workspace?.engine||prev?.engine))
    const engine=knownEngine({engine:asked})??'epic'
    // Engine progress ends before the project, materials and viewport are ready.
    const data=await engineFor(engine,f=>advance(Math.round(5+70*f),f>.59?'Preparing face and rig…':'Reading body model…'))
    advance(80,'Opening project…')
    const restoreWorkspace=!key&&!params.has('engine')
    let draft=restoreWorkspace&&workspace?.draft?workspace:null
    let warning,presetWarning
    if(draft){
      try{savedEngine(draft)}
      catch(e){warning=e.message;draft=null}
    }
    // Older draft selections only stored the preset and engine.
    const fresh=choice?.fresh||(draft&&draft.fresh!==false)
    let state=await openPreset(key||draft?.preset,engine,data.library,{onWarning:message=>{presetWarning=message}})
    const skin=params.get('skin')??preview?.skin
    if(key&&Object.hasOwn(skinLibrary,skin))state.look.skinLibrary=skin
    params.delete('skin')
    if(fresh)state.name=draft?.name||'Untitled'
    // A study is a new, editable starter scene. File and saved-project
    // links retain their own identity, gesture, optics and lighting.
    const study=engine==='epic'&&key==='asian'&&!choice&&!requestedFile&&
      (params.has('preset')?params.get('study'):preview?.study)==='crossed-hands'
    // A try-on URL only dresses a fresh Starter preview. Never apply
    // a query-string garment to a restored draft, project or imported file.
    const garment=params.has('preset')?params.get('garment'):preview?.garment
    const footStudy=engine==='epic'&&state.preset==='neutral'&&!choice&&!requestedFile&&
      (params.has('preset')?params.get('study'):preview?.study??draft?.study)==='footsie'
    if(footStudy){
      try{await (await import('./footsie-profile.js')).footsieStudy(state)}
      catch{warning=directLibrary?'Could not download Footsie 2. Reopen the study to retry.':'Download both Footsie 2 packages in Settings → Integrations → Packages.'}
    }
    const portraitStudy=engine==='epic'&&(key||draft?.preset)==='neutral'&&!choice&&!requestedFile&&
      (params.has('preset')?params.get('study'):preview?.study??draft?.study)==='face-fidelity'
    if(portraitStudy)faceFidelityStudy(state,data.root)
    const tryOn=!portraitStudy&&!footStudy&&!study&&!choice&&!requestedFile&&engine==='epic'&&
      starter.bodies.some(body=>body.id===key)&&starter.garments.some(g=>g.id===garment&&!g.sewn)
    if(tryOn)addGarmentPreset(state,garment)
    params.delete('garment')
    if(study)crossedHands(state)
    params.delete('study')
    if(workspace?.id&&!record)warning='This browser save is no longer available.'
    if(choice?.external){
      try{
        if(choice.external.size>projectInputLimit(choice.external.name))throw Error('The file exceeds its supported size.')
        state=await readProject(new Uint8Array(await choice.external.arrayBuffer()),data.library)
      }catch(e){warning=e.message}
    }
    if(restoreWorkspace&&workspace?.file){
      const target=workspaceFileTarget(workspace,ctx.files.folderId,{allowCurrentFolder:!!requestedFile||!!choice,source:ctx.files.projectsAccess?.source})
      if(!target)warning='Could not reopen '+workspace.file+'. Its original Projects folder is no longer selected. Choose that folder and open the project from the project menu.'
      else try{
        const opened=await readWorkspaceProject(target.file,data.library,target.folderId)
        state=opened.state;origin=opened.origin;origin.updated??=workspace.updated
      }catch(e){warning='Could not reopen '+workspace.file+'. '+e.message}
    }
    if(!key&&!params.has('engine')&&prev){
      try{
        state=normalizeProject(prev,data.library)
        origin=resetPoint(state,record)
      }catch(e){warning='Could not reopen the saved project. '+e.message}
    }
    const fitMode=params.get('fit')||(params.get('source')==='creator'?'creator':!params.has('preset')&&preview?.fitMode)
    if(engine==='epic'&&key&&['creator','stable'].includes(fitMode)&&!isRigged(state)){
      state.ranges.creatorFit=fitMode==='creator'
    }
    params.delete('fit')
    if(params.get('source')==='creator'){
      state.pose='a'
      state.camera=creatorCamera(data.root.native?.camera??undefined)
      state.look.quality=qualitySet()
    }
    if(profileNames.includes(params.get('quality')))state.look.quality=qualitySet(params.get('quality'))
    params.delete('quality')
    params.delete('sequences')
    if(params.has('slots')){
      ctx.materialPage=true;ctx.materialKey=params.get('slots')
      params.delete('slots')
    }
    if(params.get('eyeSurfaces')==='creator'&&params.has('preset')&&engine==='epic'){
      const {addEyeSurfaces}=await import('./material-panel.js')
      addEyeSurfaces(state)
      ctx.materialPage=true;ctx.materialKey??='EyeShell'
    }
    params.delete('eyeSurfaces')
    const pose=params.get('pose')
    if(pose&&Object.hasOwn(data.root.poses,pose)){
      if(study&&pose!==state.pose)delete state.viewpoint
      state.pose=pose
    }
    if(params.get('sculpt')==='off')state.custom=false
    if(engine==='epic'&&params.has('eyes')&&eyePresets[Number(params.get('eyes'))-1]){
      state.look.creatorEyes=checkedPair(eyePresets[Number(params.get('eyes'))-1])
      state.look.eyeSource='creator';state.look.shade='studio';params.delete('eyes')
    }
    params.delete('expression');params.delete('wm')
    ctx.s=state
    advance(85,'Preparing viewport…')
    // Keep the loader mounted outside the shell while it replaces the preview.
    document.body.append(loading)
    ctx.newHuman=()=>import('../wizard/Wizard.jsx').then(({showWizard})=>showWizard(ctx))
      .catch(error=>ctx.notify(moduleFailure(error)??error.message,true))
    ctx.dom=shell(ctx)
    ctx.dom.root.inert=true
    // Legacy Studio links open the library without fitting a demo cut.
    ctx.openHairGenerator=engine==='epic'&&params.get('tab')==='Hair'&&params.get('tool')==='Generate'
    const oldHair=engine==='epic'&&(params.get('tab')==='Style'&&params.get('tool')==='Hair'||params.get('hair')==='studio')
    const oldEyes=engine==='epic'&&params.get('tab')==='Style'&&params.get('tool')==='Eyes'
    const oldClothing=params.get('tab')==='Style'&&params.get('tool')==='Clothing'
    const page=oldHair?{tab:'Hair'}:oldEyes?{tab:'Eyes',sub:'Iris'}:
      oldClothing?{tab:'Clothing'}:{tab:params.get('tab')||(study?'Hands':footStudy?'Feet':null),sub:params.get('tool')}
    if(portraitStudy&&!page.tab)Object.assign(page,{tab:'Hair',sub:'Brows & lashes'})
    let recovered,copy,notice
    if(recover&&!warning){
      try{
        const row=await ctx.files.recovery.read(origin,state)
        const edits=normalizeProject(row.state,data.library)
        if(row.conflict){
          copy=edits
          notice='The saved project changed. Choose Download recovered copy in the project menu to keep your earlier edits.'
        }else{
          const base=origin??resetPoint(normalizeProject(row.base,data.library))
          await ctx.setup(edits,{origin:base,fresh,...page})
          recovered=row.key
          notice='Restored your unsaved changes. Save to keep them in the project file.'
        }
      }catch(e){
        if(e instanceof UnsupportedEngine)warning=e.message
        else notice='Could not restore the unsaved changes for this project version. Check the last save before continuing.'
      }
    }
    try{if(!recovered)await ctx.setup(state,{origin,fresh,...page})}
    catch(e){
      console.error(e)
      warning='Project unavailable. Open a saved project or import a bundled copy.'
      await ctx.setup(stateFor(undefined,'epic'))
    }
    if(footStudy&&!warning)ctx.origin.study='footsie'
    if(portraitStudy&&!warning)ctx.origin.study='face-fidelity'
    advance(95,'Finishing setup…')
    if(params.has('view'))ctx.view.orient(params.get('view'),false)
    const compare=params.get('compare')
    if(compare&&ctx.presetChoices().some(a=>a[0]===compare))await ctx.compare(compare)
    if(params.has('ranges')&&ctx.s.engine==='epic'){
      ctx.showRanges=true;ctx.showEnds=true;ctx.panel()
      if(params.get('ranges')==='report')rangeDialog(ctx)
    }
    if(params.get('focus')==='ring'&&ctx.tab==='Dynamics'&&ctx.sub==='Ring'){
      ctx.focus('legs',false);ctx.view.orient('front',false);ctx.view.rotate(0,16);ctx.dynamics.focusRing()
    }else if(params.has('focus'))ctx.focus(params.get('focus'),false)
    else if(portraitStudy&&!recovered)ctx.focus('head',false)
    else if(ctx.tab==='Eyes'&&ctx.crop!=='eyes')ctx.focus('eyes',false)
    if(params.get('balance')==='guides'){
      ctx.balance?.open()
      params.delete('balance')
    }
    if(ctx.gluteTab==='shape'){
      const glutes=document.querySelector('[data-region=glutes]')
      if(glutes){
        glutes.closest('details').open=true
        glutes.closest('details').scrollIntoView({block:'start'})
      }
    }
    if(ctx.s.engine==='epic'){
      ctx.eyes.set(params.get('motion'))
      if(params.has('clip')){
        const clip=params.get('clip')
        if(!isLab(ctx.tab)&&!(ctx.tab==='Feet'&&clip==='Footsie'))ctx.switchTab(clip==='Dance'?'Animation':'Pose',true,clip==='Dance'?'Library':'Motion')
        await ctx.motion.start(clip,params.has('time')?0:1,Number(params.get('time'))||0)
        params.delete('clip');params.delete('time')
      }else if(footStudy&&!warning&&!params.has('motion')){
        await ctx.motion.start('Footsie',0,0)
      }else if(params.get('dynamic')==='1')await ctx.motion.startRoutine(0,{automatic:true})
      else if(!safeGraphics&&!warning&&!params.has('dynamic')&&!params.has('motion')&&!params.has('compare'))ctx.motion.restoreRoutine()
      params.delete('dynamic')
    }
    const custom=params.get('import')==='custom',example=['camera','head'].includes(params.get('example'))?params.get('example'):params.get('example')==='1'
    if(custom){params.delete('import');params.delete('example')}
    const linked=!warning&&key===ctx.s.preset&&(params.has('preset')||preview)
    for(const key of ['preset','source','engine','tab','tool','pose','compare','view','ranges','focus','hair','cut','sculpt','chest','hips'])params.delete(key)
    const linkedPreset={key,engine,fitMode,skin:state.look.skinLibrary}
    if(tryOn)linkedPreset.garment=garment
    if(study)linkedPreset.study='crossed-hands'
    if(footStudy)linkedPreset.study='footsie'
    if(portraitStudy)linkedPreset.study='face-fidelity'
    const entry=linked?{presetPreview:linkedPreset}:restoreWorkspace&&workspace&&!choice?{workspace}:null
    const failedTabRestore=!!(warning&&!choice&&!requestedFile&&restoreWorkspace&&workspace?.file)
    const recoveryKey=recovered||copy?recover:failedTabRestore?history.state?.assistantRecovery:undefined
    const nextEntry=recoveryKey?{...entry,assistantRecovery:recoveryKey}:entry
    history.replaceState(warning&&!failedTabRestore?previousEntry:nextEntry,'',location.pathname+(params.size?'?'+params:'')+location.hash)
    if(nextEntry?.workspace)rememberTabWorkspace(nextEntry.workspace)
    else if(!failedTabRestore&&!warning)rememberTabWorkspace(null)
    const converting=ctx.origin.migration
    if(!recovered&&!warning&&converting)await ctx.files.finishMigration()
    if(!warning&&converting&&!converting.file)notice='Save As to keep the converted copy. The original is unchanged.'
    ctx.files.mark(recovered?ctx.origin.state:ctx.s)
    if(recovered)ctx.files.recovery.resume(recovered)
    if(copy)ctx.files.recovery.keepCopy(recover,{...copy,name:copy.name+' recovered'})
    if(!warning&&(choice||requestedFile||converting))ctx.files.remember()
    ctx.events()
    if(warning&&(choice||requestedFile||workspace?.draft||workspace?.file)&&!custom)ctx.files.show(true)
    if(warning)ctx.notify(warning,true)
    else if(notice)ctx.notify(notice,!recovered)
    else if(presetWarning)ctx.notify(presetWarning,true)
    if(import.meta.env.MODE!=='web'&&(import.meta.env.DEV||params.has('qa')))window.humanoit=window.ultrahuman=window.forma=ctx
    ctx.dom.root.inert=false
    loading.remove()
    document.documentElement.dataset.ready='true'
    if(!warning)ctx.assistant.restore()
    if(restoreWizard&&!warning)ctx.newHuman()
    if(custom)ctx.customMesh(null,example).catch(e=>ctx.notify(e.message,true))
  }catch(err){
    console.error(err)
    loading.replaceChildren(h('h2','','The studio could not open'),span('',err.message),button('Retry',()=>location.reload(),'RefreshCw','primary'))
  }
}
