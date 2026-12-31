import {garmentInfo} from '../studio/garment-meshes.js'
import {prepareLibrary} from './library-prepare.js'
import {garmentTests} from './garment-tests.js'
import {confirmResetTests} from './reset-dialog.js'
import {templates,supportsTool,damageRegions,surfaceFamily,isPullover} from './definitions.js'
import {committedBody} from '../app/committed-body.js'
import {supportedGarments} from './support.js'
import {hasClothing} from './visibility.js'
import {garmentProperties} from './properties.js'
import {fittedBandKeys} from './contact.js'
import {fittedOutfit} from '../hair-studio/outfit.js'
import {createLayerLight} from './layer-light.js'
import {restQueue,samePose} from './rest-fit.js'
import {bakeProjectDrape} from './project-bake.js'
import {canAutoFit} from './cloth-host.js'
import {currentCompanion} from '../platform/companion.js'
import {settlePattern} from './nedo.js'
import {solveDrape,packDrape} from './drape.js'
import {createLayer,underLayer} from './layers.js'
import {garmentPreview} from './tailored.js'
import {Vector3} from 'three'
import {createDraft} from './draft.js'
import {checkPortable} from './garment-wearer.js'
import {storedMapIds} from './stored-maps.js'
import {addGarment,createWardrobe,editRegion,packWardrobe,selectedGarment,syncRegions} from './wardrobe.js'
import {readGarmentFile} from './garment-file.js'
import {checkWardrobeSize} from './wardrobe-size.js'
import {attr,button,div,download,h,icon,pressed,readFile,slug,span} from '../app/ui.js'
import {bindGarmentGestures} from './gestures.js'
import './workspace.css'

const peak=a=>{
  let value=0
  if(a)for(const x of a)if(x>value)value=x
  return value
}
const maxFile=32e6

// Runtime objects never enter snapshots or undo records. Every stage update
// (including the timeline, lab and reset) goes through this same layer.
export function clothingWorkspace(ctx){
  const records=new Map()
  const library=prepareLibrary(ctx)
  const lightLayers=createLayerLight()
  function shadeOutfit(preview){
    const parts=instances().map(({instance:{group},item})=>({
      type:item.type,mesh:group.children[0],shift:group.position
    }))
    if(preview)for(const mesh of preview.group.children){
      if(!mesh.visible)continue
      const item=preview.items.find(i=>i.id===mesh.userData.previewGarmentId)
      if(item)parts.push({type:item.type,mesh,shift:mesh.position})
    }
    lightLayers(parts,preview)
  }
  const hairFit=fittedOutfit(ctx,records)
  const selected=()=>selectedGarment(ctx.s.wardrobe)
  const editing=()=>ctx.s.engine==='epic'&&ctx.tab==='Clothing'
  let stage,draft,toolbar,tools,gestures,mode='select',split=false,overlay='none',currentId
  let highlight=null,motionTime=null,markers
  const projected=new Vector3()
  let running=false,paused=false,request=0,last=0,step=0,touched=false
  let slideEdit=null,hairDirty=false,localGrip=false
  const pulled=new Set()
  const slidePreview=()=>!!slideEdit&&ctx.pending===slideEdit&&editing()&&!ctx.motion.active&&ctx.model.stance==null
  const shown=()=>ctx.s.look.clothing!==false&&ctx.s.engine==='epic'
  let bake,previewGroup,garmentDrag,publication
  let gripTime=0
  const animatedMeshes=new Map()
  const movingTest=()=>!!ctx.motion.clothing&&!!previewGroup&&!publication
  // The previous preview group is detached by onFrame, after body contact.
  // Decide the next contact source from the clock, never from that old group.
  const motionActive=()=>!!(ctx.motion.active||ctx.motion.dynamic||ctx.motion.baking)
  const playback=()=>motionActive()||!!previewGroup
  // The shell is already inert while a task runs. Toolbar state must reflect
  // the pose after that task, including the synchronous redraw during undo.
  const editablePose=()=>editing()&&shown()&&!bake&&!ctx.dom.references.active&&
    (!playback()||movingTest()&&animatedMeshes.has(selected()?.id))
  const canInteract=()=>editablePose()&&!ctx.loading&&!publication
  const tests=garmentTests(ctx,{records,selected,canInteract,dragging:()=>gestures?.dragging,
    redraw:()=>stage.update(ctx.dynamics.update(ctx.model),ctx.s.look)})
  const resting=restQueue({
    instances:()=>instances().filter(({item})=>canAutoFit(item)),
    allowed:()=>shown()&&!ctx.motion.active&&!ctx.motion.dynamic&&!bake&&!previewGroup,
    // Hold completed drapes during a foot lift. Refresh would otherwise
    // refit the outfit to the inspection pose and replace its preview.
    busy:()=>publication||ctx.pending||ctx.loading||ctx.footLift?.active||gestures?.dragging,
    async solve(item,snapshot,signal){
      const {positions,stats}=await solveStill(item,snapshot,signal,{interactive:false})
      const result=packDrape(snapshot,positions)
      if(item.pattern)result.backend=stats.backend
      if(stats.optimizer)result.optimizer=stats.optimizer
      return result
    },
    redraw(item,result){
      refresh()
      ctx.cacheClothPreview(item.id,result)
    },
    status:()=>ctx.repaint(),
    failed(error,item){console.warn('NeDO preview · '+item.name,error)}
  })
  async function solveStill(item,snapshot,signal,{rebuild=false,interactive=true,report}={}){
    // Show the job that owns the solver, independent of the inspector selection.
    const label=span('','Queued'),percent=span()
    const bar=attr(h('progress'),{max:100,'aria-label':'Baking '+item.name})
    const hud=div('dynamic-progress cloth-progress',div('split',label,percent),div('cloth-name',item.name),bar)
    ctx.dom.host.parentElement.append(hud)
    const remove=()=>hud.remove()
    signal.addEventListener('abort',remove,{once:true})
    function progress(value){
      bar.value=Math.min(99,Math.round(value*100))
      label.textContent=value>=1?'Finishing cloth':'Baking cloth'
      percent.textContent=bar.value+'%'
      report?.(bar.value)
    }
    try{
      if(!interactive&&item.pattern&&!canAutoFit(item)){
        await currentCompanion()?.checkNative(signal,['garment'])
        signal.throwIfAborted()
        if(!canAutoFit(item))throw Error('Connect Humanoit Companion and check the garment solver.')
      }
      return await (item.pattern?
        settlePattern(snapshot.input,signal,snapshot.base,progress,rebuild,interactive):
        solveDrape(snapshot.input,signal,progress,rebuild,interactive))
    }finally{
      signal.removeEventListener('abort',remove)
      remove()
    }
  }
  function cancelBake(){
    bake?.controller.abort()
    bake=null
  }
  async function bakeDrape(item=selected(),request){
    const instance=records.get(item?.id)?.instance
    if(bake||!shown()||!item?.visible||!instance?.bakeInput)return {status:'error'}
    if(ctx.motion.active||ctx.motion.dynamic){
      ctx.notify('Stop animation before baking the current pose.',true)
      return {status:'error'}
    }
    gestures?.cancel()
    resting.stop()
    const job=bake={id:item.id,controller:new AbortController()}
    const abort=()=>{if(bake===job)ui.cancelBake()}
    request?.signal.addEventListener('abort',abort,{once:true})
    try{
      if(request?.signal.aborted)return {status:'cancelled'}
      const result=await bakeProjectDrape(ctx,item,instance,{
        signal:job.controller.signal,solve:solveStill,interactive:!request,progress:request?.progress,
        valid:()=>bake===job&&shown()&&records.get(item.id)?.instance===instance&&(!request||request.valid())
      })
      if(result.status==='stale'){
        ctx.notify('The garment or pose changed. Bake again to fit the current pose.',true)
        return result
      }
      const {stats}=result
      ctx.notify(item.name+' · NeDO · '+(stats.device||'CPU')+' · '+(stats.cached?'Cached':stats.seconds+' s')+' · '+stats.meanMovementMm.toFixed(1)+' mm average movement')
      return result
    }catch(e){
      if(job.controller.signal.aborted||e.name==='AbortError')return {status:'cancelled'}
      ctx.notify(e.message||'Could not bake this garment.',true)
      return {status:'error',reason:e.message}
    }finally{
      request?.signal.removeEventListener('abort',abort)
      if(bake===job){
        bake=null
        resting.schedule()
        if(editing())ctx.panel(true)
      }
    }
  }
  function clear(){
    library.clear()
    garmentDrag?.();garmentDrag=null
    hairFit.clear();hairDirty=false
    resting.stop()
    cancelBake()
    gestures?.cancel()
    cancelAnimationFrame(request)
    motionTime=null
    detachPreview()
    markers?.replaceChildren()
    request=last=step=0
    slideEdit=null;localGrip=false
    pulled.clear()
    paused=running=touched=false
    for(const {instance} of records.values()){instance.group.removeFromParent();instance.dispose()}
    records.clear()
    ui.draftSelection=null
  }
  function instances(){
    return Array.from(records.values()).filter(r=>r.instance.group.visible&&r.item.visible)
  }
  function awake(){
    if(ctx.bodyPreview||ctx.footLift?.active||publication||playback())return false
    if(!shown()||ctx.motion.active||!records.size||!instances().length)return false
    if(pulled.size||running||gestures?.dragging&&mode!=='slide'||touched||editing()&&ctx.dynamics.recovering())return true
    return !paused&&instances().some(r=>r.instance.active)
  }
  function schedule(){
    if(!request&&awake())request=requestAnimationFrame(tick)
  }
  // Both the viewport and the inspector edit the same fit coordinate. Keep
  // history synchronous, but let the cloth clock consume only the latest move.
  function ribbonHeight(id,value,phase){
    const write=s=>{
      const item=s.wardrobe?.items.find(i=>i.id===id)
      if(item)editRegion(item,'band','fit','height',value)
    }
    const live=editing()&&shown()&&!ctx.motion.active&&records.get(id)?.instance.group.visible
    ctx.edit(write,phase,{scene:!live})
    slideEdit=live&&phase==='drag'?ctx.pending:null
    if(!live)return
    if(slideEdit){
      touched=true
      schedule()
    }else{
      // Flush even when the last pointermove and release share a frame.
      stage.update(ctx.dynamics.update(ctx.model),ctx.s.look)
    }
  }
  // The layer stack resolves from the body outwards. A pull with no
  // pressure feedback cannot affect sleeping layers underneath it. Keep
  // their colliders, and resume the full stack for pose/pressure changes,
  // edits, clock playback and cloth that is already moving further in.
  function movingDepth(live){
    if(running||touched||!editing()||ctx.pending||ctx.model.stance!=null||
      ctx.dynamics.recovering()||slidePreview())return -1
    const items=ctx.s.wardrobe.items
    let depth=-1
    for(const {instance,item} of live){
      if(!instance.active&&!instance.pulling&&!pulled.has(instance))continue
      if(instance.contact||instance.elasticEdges||instance.contactAtHole)return -1
      depth=Math.max(depth,items.indexOf(item))
    }
    return depth
  }
  // Pulling cloth updates the mesh without touching the body. Refit just
  // once on release/sleep, including pinned collar edits with no pressure
  // feedback. During the drag keep the previous groom responsive.
  function flushHair(){
    if(!hairDirty||gestures?.dragging||ctx.motion.active)return false
    hairDirty=false
    const studio=stage.figure.studio
    if(!studio?.root.visible||!studio.view||ctx.s.look.groom?.pending)return false
    studio.refresh()
    return true
  }
  function tick(now){
    request=0
    if(ctx.loading||document.hidden){last=0;schedule();return}
    if(!awake()){last=0;flushHair();buttons();return}
    const dt=last?Math.max(0,Math.min((now-last)*.001,1/30)):1/60
    last=now
    try{
      // Pressure reads the last solved lift. Repeat on release until the
      // tissue recovers. Pure cloth updates don't need another body solve.
      const live=instances(),depth=movingDepth(live)
      const activeFit=live.some(({item,instance})=>instance.pulling||instance.active&&item.regions.whole.contact.enabled)
      // During a knit gesture only the fitted layers and local tissue change.
      // Keep sleeping drapes and their collision structures intact through recoil.
      localGrip=editing()&&!running&&!ctx.pending&&!!damageRegions(selected()).length&&
        !live.some(({item,instance})=>!damageRegions(item).length&&(instance.active||pulled.has(instance)))
      // Repairing the last opening removes the only load on bandless tights.
      // Redraw from the base body once even when the solver is already idle.
      const pressure=depth<0&&editing()&&(ctx.dynamics.hasGarments()||stage.model.garmentPressure?.length)&&
        (activeFit||touched||pulled.size||ctx.dynamics.recovering())
      pulled.clear()
      touched=depth<0&&activeFit&&!paused
      if(pressure){
        step=dt
        stage.update(ctx.dynamics.update(ctx.model),ctx.s.look,false,localGrip||slidePreview())
      }else{
        update(stage.model,stage.look,dt,depth)
        hairDirty=true
        stage.renderer.shadowMap.needsUpdate=true
        if(request||!flushHair())stage.render()
      }
    }catch(e){
      paused=true;running=touched=false
      cancelAnimationFrame(request);request=0
      ctx.error(e);buttons()
    }finally{step=0;localGrip=false}
    if(!request){last=0;buttons()}
  }
  // Only stateless, reconstructible stretch fits can be evicted. Solved
  // cloth, tests, pins and transient publication records stay untouched.
  function trimHidden(items){
    let remaining=24*1024*1024
    const cold=[]
    for(const item of items){
      const r=records.get(item.id)
      if(!r)continue
      if(item.visible){r.seen=performance.now();continue}
      const layer=r.instance
      if(!templates[item.type]?.stretchFit||layer.rest||item.drape||layer.active||
         layer.pinIndices?.().length||item.id===selected()?.id||!layer.cloth)continue
      cold.push(r)
    }
    for(const {instance,item} of cold.sort((a,b)=>b.seen-a.seen)){
      const g=instance.group.children[0]?.geometry
      if(!g)continue
      const bytes=Object.values(g.attributes).reduce((n,a)=>n+a.array.byteLength,g.index?.array.byteLength??0)
      if(bytes<=remaining){remaining-=bytes;continue}
      instance.group.removeFromParent()
      instance.dispose()
      records.delete(item.id)
    }
  }
  function update(frame,look,dt,depth=-1){
    const items=supportedGarments(ctx)
    if(!items?.length&&!records.size)return
    for(const [id,r] of records){
      if(!items?.some(i=>i.id===id&&i.type===r.item.type)){
        r.instance.group.removeFromParent();r.instance.dispose()
        if(!publication)tests.clearTests(id)
        records.delete(id)
      }
    }
    if(!items?.length){running=paused=false;return}
    if(look.clothing===false){
      for(const {instance} of records.values()){
        if(instance.group.visible)instance.stopInteraction?.()
        instance.group.visible=false
      }
      return look
    }
    const layers=[],body=ctx.runtime.root
    const animated=!!frame.preview
    const preview=dt>0&&(slidePreview()||localGrip)
    const weightOnly=frame.weightOnly&&!items.some(item=>item.visible&&item.pattern)
    // A band can change the thigh collider without changing any rig
    // rotations. Track authored pressure inputs, not transient recovery.
    const bands=fittedBandKeys(ctx.s.wardrobe)
    for(let i=items.length-1;i>=0;i--){
      const item=items[i]
      let r=records.get(item.id)
      // Only a tested layer replaces its cached draw. Leave every other
      // garment on the exact motion bake, including its original drape.
      if(animated&&!animatedMeshes.has(item.id)&&surfaceFamily(item)!=='jewelry'){
        if(r)r.instance.group.visible=false
        continue
      }
      if(!item.visible){
        if(r?.instance.group.visible){r.instance.stopInteraction?.();r.instance.group.visible=false}
        continue
      }
      if(depth>=0&&i>depth&&r?.instance.group.visible){
        if(r.instance.cloth)layers.push(r.instance.cloth)
        continue
      }
      if(!r){
        const refresh=geometryChanged=>{
          if(records.get(item.id)!==r)return
          if(geometryChanged){
            stage.renderer.shadowMap.needsUpdate=true
            shadeOutfit(stage.model?.preview)
          }
          stage.render()
        }
        const instance=createLayer(body,item,frame,layers.length,()=>ctx.model,refresh,library.read,!publication)
        const cached=ctx.saved.find(row=>row.id===ctx.saveId)?.cloth?.find(entry=>entry.id===item.id)
        const previous=publication?.get(item.id)?.instance.rest?.snapshot().preview
        if(previous||cached?.preview)instance.rest?.apply(previous??cached.preview)
        r={item,instance}
        stage.figure.group.add(instance.group)
        records.set(item.id,r)
      }
      r.item=item
      const {instance}=r
      if(instance.useTest&&damageRegions(item).length)
        instance.useTest(!publication&&(!playback()||animated)?tests.session(item):null)
      // In a static weight test the upper body translates with the root.
      // Keep the fitted top in that frame, without reprojecting its entire
      // mesh. Pinned garments and pattern collisions need the full solve.
      if(isPullover(item.type)||item.type==='jacket'){
        if(weightOnly&&r.loadShift&&instance.group.visible&&!instance.active&&!instance.pinIndices().length){
          instance.group.position.subVectors(frame.dynamics.shift,r.loadShift)
          layers.push(instance.cloth)
          continue
        }
        instance.group.position.set(0,0,0)
        r.loadShift=frame.loadPreview?frame.dynamics.shift:null
      }
      // A moving thigh patch invalidates whole-body collision snapshots.
      // Keep the fitted layers live and reuse the last drape until release.
      if(preview&&instance.group.visible&&instance.cloth&&item.type!=='ribbon'&&item.type!=='stocking'){
        layers.push(instance.cloth)
        continue
      }
      instance.group.visible=true
      instance.group.userData.ultrahumanGarment=garmentInfo(item)
      instance.update(frame,item,dt,!publication&&editing()&&overlay!=='none'?overlay:'',layers,
        !publication&&item.pattern&&item.id===highlight?.id?highlight.region:null,
        item.type==='skirt'||item.type==='dress'?bands:null)
      if(animatedMeshes.has(item.id))instance.group.children[0].renderOrder=animatedMeshes.get(item.id).renderOrder
      if(instance.cloth)layers.push(instance.cloth)
    }
    if(animated)return underLayer(look,items)
    if(!publication&&!ctx.motion.active&&!running&&!bake&&!dt&&!gestures?.dragging)trimHidden(items)
    shadeOutfit()
    schedule()
    if(!publication&&look.hair==='studio'&&!look.bodyEditing&&(!dt||!request))hairFit.remember(frame)
    return underLayer(look,items)
  }
  // A foot lift keeps ctx.model in the authored pose. Knit anchors must
  // sample the positions and normals of the displayed pose instead.
  function previewSurface(surface,pose=ctx.model){
    const loose=[]
    const shells=surface.pose&&!garmentDrag?new Map():null
    for(const {instance} of instances()){
      if(instance.previewSurface)instance.previewSurface(surface)
      else{
        loose.push(instance.group)
        if(shells&&instance.shell)shells.set(instance.shell.geometry,instance.shell)
      }
    }
    if(loose.length){
      garmentDrag??=garmentPreview(ctx.body,ctx.model,surface.base,loose,shells)
      garmentDrag(surface,pose)
    }
  }
  function detachPreview(){
    for(const mesh of animatedMeshes.values())mesh.visible=true
    animatedMeshes.clear()
    gripTime=0
    previewGroup?.removeFromParent();previewGroup=null
  }
  function updateGrip(frame,look){
    const now=performance.now(),dt=gripTime?Math.min(.05,(now-gripTime)*.001):0
    gripTime=now
    pulled.clear();touched=false
    update(frame,look,dt)
  }
  function animateGrip(){
    if(!movingTest()||!shown()||!stage.model?.preview)return
    if(!pulled.size&&!touched&&!instances().some(r=>r.instance.active))return
    updateGrip(stage.model,ctx.s.look)
    stage.renderer.shadowMap.needsUpdate=true
    stage.render()
  }
  function onFrame(frame,look){
    // An empty stack renders exactly like switching clothing off. Keep
    // this derived visibility out of project data and undo history.
    if(look.clothing!==false&&!hasClothing(ctx.s))look={...look,clothing:false}
    if(look.bodyEditing)return underLayer(look,supportedGarments(ctx))
    // During publication the original garments are detached. Their
    // preview bindings still belong to the pose we are about to restore.
    if(!publication){garmentDrag?.();garmentDrag=null}
    const preview=frame.preview
    if(!publication&&gestures?.dragging&&((preview||ctx.motion.active)&&!movingTest()||
      previewGroup!==preview?.group||!selected()?.visible||look.clothing===false))gestures.cancel()
    if(previewGroup!==preview?.group){
      detachPreview()
      previewGroup=preview?.group
      if(previewGroup){
        for(const {instance} of records.values())instance.group.visible=false
        if(movingTest())for(const mesh of previewGroup.children){
          const id=mesh.userData.previewGarmentId
          if(!damageRegions(preview.items.find(i=>i.id===id)).length)continue
          animatedMeshes.set(id,mesh)
          mesh.visible=false
        }
        stage.figure.group.add(previewGroup)
      }
    }
    if(preview){
      resting.stop()
      previewGroup.visible=look.clothing!==false
      if(movingTest())updateGrip(frame,look)
      else if(ctx.s.wardrobe?.items.some(i=>surfaceFamily(i)==='jewelry')||
        Array.from(records.values()).some(r=>surfaceFamily(r.item)==='jewelry'))update(frame,look,0)
      if(previewGroup.visible)shadeOutfit(preview)
      return underLayer(look,preview.items)
    }
    const time=ctx.motion.active?ctx.motion.time:null
    const delta=time==null||motionTime==null?0:Math.abs(time-motionTime)
    motionTime=time
    const result=update(frame,look,time==null?step:Math.min(1/30,delta))
    // Temporary load tests move the joints. Never settle a project drape
    // against that transient pose, including the first frame on entry.
    if(publication)return result??look
    if(frame.loadPreview)resting.stop()
    else if(!step)resting.schedule()
    return result??look
  }
  // Save, outfit thumbnails and export must see one committed body + outfit.
  // Detach live instances for the transaction. Keeping them intact preserves
  // the test, solver buffers, pins and draft contact on both success and failure.
  function committed(fn,forceStill=false){
    if(publication)return fn()
    const testing=tests.hasDraft()||instances().some(({instance:g})=>g.pinCount||g.pulling||g.active||g.refitting||g.pinIndices?.().length)
    if(!stage||!forceStill&&!testing&&overlay==='none'&&!ctx.dynamics.recovering())return fn()
    const old=stage.model,look=stage.look,saved=new Map(records)
    publication=saved
    cancelAnimationFrame(request);request=last=0
    for(const {instance} of saved.values())instance.group.removeFromParent()
    records.clear()
    hairFit.clear()
    function restore(){
      if(publication!==saved)return
      publication=null
      for(const {instance} of records.values()){
        instance.group.removeFromParent()
        instance.dispose()
      }
      records.clear()
      for(const [id,r] of saved){
        records.set(id,r)
        stage.figure.group.add(r.instance.group)
      }
      hairFit.clear()
      if(old)stage.update(old,look)
      buttons()
      schedule()
    }
    let result
    try{
      stage.update(committedBody(ctx),ctx.s.look)
      result=fn()
    }catch(error){restore();throw error}
    if(result?.then)return Promise.resolve(result).finally(restore)
    restore()
    return result
  }
  function refresh(){
    if(!stage?.model)return
    if(previewGroup){
      touched=true;animateGrip()
      return
    }
    update(stage.model,ctx.s.look,0)
    stage.figure.studio?.refresh()
    stage.renderer.shadowMap.needsUpdate=true
    stage.render()
  }
  function setMode(next){
    gestures?.cancel()
    mode=next
    buttons()
  }
  function buttons(){
    if(!tools)return
    const item=selected(),has=!!item
    for(const key of ['select','pull','pin','slide','tear','repair']){
      const b=tools[key]
      pressed(b,key===mode)
      b.hidden=has?!supportsTool(item,key):['slide','tear','repair'].includes(key)
      b.disabled=!has||!editablePose()||!item.visible&&key!=='select'
    }
    tools.run.hidden=tools.reset.hidden=surfaceFamily(item)==='jewelry'&&!ctx.motion.clothing&&!running
    tools.pattern.hidden=!item?.pattern
    pressed(tools.pattern,split)
    tools.reset.disabled=!has||!editablePose()||!instances().length
    const testing=ctx.motion.clothing,animate=testing||!!damageRegions(item).length
    tools.run.disabled=!testing&&!bake&&(tools.reset.disabled||animate&&(!item.visible||ctx.comparing))
    if(markers)markers.hidden=!editing()||toolbar.hidden
    const playing=animate?testing:item?.pattern?!!bake:running||!paused&&instances().some(r=>r.instance.active)
    const label=animate?(playing?'Stop':'Play'):item?.pattern?(bake?'Cancel bake':'Bake drape'):playing?'Pause':'Simulate'
    if(tools.run.textContent!==label){
      tools.run.replaceChildren(icon(playing?animate?'Square':'Pause':'Play'),span('',label))
      tools.run.setAttribute('aria-label',label)
    }
    tools.run.title=animate?(playing?'Stop animation and return to the fitting pose':'Play the Body Dynamic routine and test the fabric'):
      item?.pattern?'Settle this pattern with NeDO':'Run or pause the drape simulation'
    pressed(tools.run,playing)
    ctx.dom.host.dataset.garmentTool=editing()?mode:''
  }
  function togglePattern(){
    split=!split&&!!selected()?.pattern
    if(split)setMode('select')
    ctx.panel(true)
  }
  function resetTest(){
    if(!canInteract())return
    const item=selected(),instance=records.get(item?.id)?.instance
    if(!instance)return
    gestures?.cancel()
    instance.reset()
    pulled.delete(instance)
    touched=true
    if(movingTest())animateGrip()
    else stage.update(ctx.dynamics.update(ctx.model),ctx.s.look)
    buttons()
    ctx.notify('Test reset · '+item.name)
  }
  async function resetAll(){
    if(!canInteract()||gestures?.dragging)return
    if(tests.hasDraft()&&!(await confirmResetTests(ctx)))return
    if(!canInteract()||gestures?.dragging)return
    gestures?.cancel()
    running=paused=false
    tests.clearTests()
    for(const {instance} of records.values())instance.reset()
    touched=true
    if(movingTest())animateGrip()
    else ctx.stage.update(ctx.dynamics.update(ctx.model),ctx.s.look)
    ctx.refresh()
    buttons()
  }
  // DOM markers stay out of exported meshes, snapshots and the picking ray.
  function drawPins(){
    let count=0
    if(editing()&&!markers.hidden){
      for(const {instance,item} of instances()){
        const positions=instance.positions??instance.group.children[0]?.geometry?.attributes.position?.array
        if(!positions)continue
        for(const index of instance.pinIndices?.()??[]){
          if(index<0||3*index>=positions.length)continue
          projected.fromArray(positions,index*3).applyMatrix4(instance.group.matrixWorld).project(stage.camera)
          if(Math.abs(projected.z)>1)continue
          let dot=markers.children[count++]
          if(!dot){dot=span('cloth-pin');markers.append(dot)}
          dot.style.left=(projected.x+1)*50+'%'
          dot.style.top=(1-projected.y)*50+'%'
          dot.classList.toggle('selected',item.id===currentId)
        }
      }
    }
    while(markers.childElementCount>count)markers.lastChild.remove()
  }
  function mount(){
    const host=ctx.dom.host.parentElement
    const control=(label,ico,fn,title)=>attr(button(label,fn,ico,'',title||label),{'aria-label':label})
    tools={
      select:control('Select','MousePointer2',()=>setMode('select'),'Select a garment region in 3D'),
      pull:control('Pull','Hand',()=>setMode('pull'),'Drag fabric to test stretch and release'),
      pin:control('Pin','Pin',()=>setMode('pin'),'Click fabric to toggle a pin, or hold Shift when releasing a pull.'),
      slide:control('Slide','Move',()=>setMode('slide'),'Drag the ribbon along the leg'),
      tear:control('Tear','Scissors',()=>setMode('tear'),'Place or enlarge an opening in the knit'),
      repair:control('Repair','Brush',()=>setMode('repair'),'Remove an opening or run from the test'),
      pattern:control('Pattern','Columns2',togglePattern,'Open or close the 2D pattern'),
      run:control('Simulate','Play',()=>{
        if(ctx.motion.clothing)return ctx.motion.stop()
        if(damageRegions(selected()).length){
          gestures?.cancel()
          resting.stop()
          running=paused=false
          ctx.motion.startRoutine(0,{garmentTest:true})
          buttons();ctx.refresh()
          return
        }
        if(selected()?.pattern)return bake?ui.cancelBake():bakeDrape()
        paused=running||!paused&&instances().some(r=>r.instance.active)
        running=!paused
        schedule();buttons()
      },'Run or pause the drape simulation'),
      reset:control('Reset all tests','RotateCcw',resetAll,'Reset temporary pins, damage tests and draping across the outfit')
    }
    toolbar=attr(div('clothing-tools',Object.values(tools)),{role:'toolbar','aria-label':'Garment tools'})
    host.append(toolbar)
    new ResizeObserver(()=>{
      toolbar.classList.toggle('compact',ctx.dom.host.clientWidth<650)
    }).observe(ctx.dom.host)
    draft=createDraft({
      host,onClose:togglePattern,
      onWidth(px){
        host.style.setProperty('--draft-width',px+'px')
        host.classList.toggle('draft-open',px>0)
      },
      onChange(pattern,phase,copy){
        ctx.edit(s=>{
          const item=selectedGarment(s.wardrobe)
          const source=copy&&Object.hasOwn(item.regions,copy.from)&&item.regions[copy.from]
          item.pattern=pattern;syncRegions(item)
          if(source&&Object.hasOwn(item.regions,copy.to)){
            item.regions[copy.to]={...structuredClone(source),name:item.regions[copy.to].name}
          }
        },'commit',{panel:true})
      },
      onSelect(pick){
        const item=selected()
        if(!item)return
        ui.draftSelection=pick
        if(Object.hasOwn(item.regions,pick.panel))item.region=pick.panel
        ui.section='Fit'
        ctx.panel(true)
      }
    })
    window.addEventListener('keydown',e=>{
      if(!editing()||e.key!=='Escape'||e.target.closest?.('input,textarea,select,dialog,.draft-pane'))return
      if(gestures?.dragging||mode!=='select'){e.preventDefault();setMode('select')}
      else if(split)togglePattern()
    })
  }
  function sync(){
    if(!toolbar)return
    const item=selected()
    // Removing the last layer also removes the only Stop button.
    if(ctx.motion.clothing&&editing()&&!item)return ctx.motion.stop()
    const visible=editing()&&!!item&&!ctx.dom.references.active
    const changed=currentId!==item?.id
    if(changed){
      gestures?.cancel()
      if(surfaceFamily(item)==='jewelry'&&overlay!=='none'){overlay='none';refresh()}
      if(overlay==='damage'&&!supportsTool(item,'tear'))overlay='none'
      currentId=item?.id
      ui.draftSelection=null
      ui.section=item?.region==='band'?'Contact':'Fit'
      mode='select'
    }
    if(!visible||!item?.pattern)split=false
    if(!visible){
      if(gestures?.dragging)gestures.cancel()
      if(overlay!=='none'){overlay='none';refresh()}
      mode='select'
      if(running){running=false;paused=false}
    }
    if(!supportsTool(item,mode)||!item?.visible||playback()&&!ctx.motion.clothing)mode='select'
    // A saved project can reach the grip tools without visiting the library.
    if(visible&&item.visible&&item.type==='stocking'&&(changed||toolbar.hidden))library.warmStockings(ctx.s.wardrobe.items)
    toolbar.hidden=!visible
    const next=split?{id:item.id,region:item.region}:null
    if(highlight?.id!==next?.id||highlight?.region!==next?.region){
      highlight=next
      refresh()
    }
    draft.update(split?{...item,selection:ui.draftSelection}:null)
    buttons()
  }
  function attach(){
    if(!toolbar){
      mount()
      window.addEventListener('humanoit-companion-changed',()=>resting.schedule())
    }
    if(stage===ctx.stage)return
    stage?.onRender.delete(drawPins)
    stage?.onUpdate.delete(onFrame)
    gestures?.dispose()
    stage=ctx.stage
    if(stage.figure.studio)stage.figure.studio.wornLayers=hairFit.read
    markers??=attr(div('cloth-pins'),{'aria-hidden':true})
    ctx.dom.host.append(markers)
    stage.onRender.add(drawPins)
    stage.onUpdate.add(onFrame)
    gestures=bindGarmentGestures(ctx,{
      instances,ribbonHeight,selectedId:()=>selected()?.id,setMode,canInteract,get mode(){return mode},
      occluders:()=>previewGroup?.children.filter(mesh=>mesh.visible),
      wake(instance){
        if(!movingTest())hairDirty=true
        if(instance)pulled.add(instance)
        else touched=true
        paused=false;schedule();resting.schedule()
      },
      select:(id,region)=>ui.select(id,region)
    })
  }
  function saveGarment(){
    const item=selected()
    if(!item)return
    try{
      checkPortable([item])
      if(storedMapIds([item]).length)
        throw Error('This garment uses maps stored in this project and cannot be saved as a file. Save the project instead.')
      const data=packWardrobe({items:[item],selected:item.id})
      const blob=new Blob([JSON.stringify(data)],{type:'application/json'})
      if(blob.size>maxFile)throw Error('Reduce the garment image size before saving.')
      download(blob,slug(item.name)+'.garment.json')
    }catch(e){ctx.error(e)}
  }
  async function importGarment(append=false){
    const project=ctx.s,target=selected()
    const file=await readFile(append?'.zmod':'.json,.zmod')
    if(!file)return
    try{
      if(file.size>maxFile)throw Error('Choose a garment file under 32 MB.')
      const block=/\.zmod$/i.test(file.name)
      if(append&&!block)throw Error('Choose a .zmod block to add to this pattern.')
      let item,importer,applied,omitted=0
      if(block){
        importer=await import('./wardrobe-zmod.js')
        item=importer.readZmod(await file.arrayBuffer(),stats=>{omitted=stats.omittedJoins})
      }else{
        item=await readGarmentFile(JSON.parse(await file.text()))
      }
      if(ctx.s!==project||!editing()||append&&selected()!==target)return
      ctx.edit(s=>{
        const w=s.wardrobe??=createWardrobe()
        if(append){
          importer.appendBlock(target,item)
          target.visible=true
          applied=target
        }else applied=addGarment(w,item.type,{...item,id:crypto.randomUUID(),visible:true})
        checkWardrobeSize(w)
        ui.showOutfit()
        s.look.clothing=true;s.look.shade='studio'
        if(item.type==='stocking')s.look.stockings=0
        if(['skirt','dress'].includes(item.type))s.look.skirt=false
      },'commit',{panel:true})
      if(block&&applied&&selected()===applied){
        if(!split)togglePattern()
        ctx.notify('2D outlines imported. Review arrangement and pins. Internal lines and trims omitted.'+(omitted?' Check '+omitted+' skipped joins.':''))
      }
    }catch(e){ctx.error(e)}
  }
  const ui={attach,clear,sync,prepareCard:library.connect,instances,previewSurface,ribbonHeight,committed,animateGrip,
    bakeDrape:()=>bakeDrape(),bakeGarment:bakeDrape,
    hasDraft:tests.hasDraft,confirmReplace:tests.confirmReplace,clearTests:tests.clearTests,
    damageStatus:tests.damageStatus,bakeDamage:tests.bakeDamage,restoreIntact:tests.restoreIntact,
    contactLayer(id){
      const layer=records.get(id)?.instance
      // The decoded body already carries the committed contact solve.
      // Queries during playback must never switch off the live test.
      if(!layer||publication||movingTest())return
      if(!layer.contactCurrent)return layer
      const item=ctx.s.wardrobe?.items.find(i=>i.id===id)
      if(!item||!layer.contactCurrent(item))return
      // Motion requests committed contact before the first draw. On return,
      // restore the active draft before reading coverage for the posed body.
      if(damageRegions(item).length)layer.useTest(motionActive()?null:tests.session(item))
      return layer
    },
    previewSnapshot(){return hairFit.snapshots(ctx.model)},
    get baking(){return bake?.id},
    cancelBake(){
      const rest=records.get(bake?.id)?.instance.rest
      if(rest?.needed)rest.skip()
      cancelBake();resting.schedule();ctx.panel(true)
    },
    restStatus(id){
      const instance=records.get(id)?.instance,rest=instance?.rest
      if(rest&&instance.pinIndices().length)return 'Pinned'
      if(rest?.needed&&!canAutoFit(records.get(id).item))return 'Companion'
      if(rest?.failure)return 'Fit unavailable'
      if(rest?.needed&&!ctx.motion.active&&!ctx.motion.dynamic)return resting.id===id?'Settling…':'Waiting'
      if(rest?.preview&&!rest.needed)return 'Settled'
    },
    restError(id){return records.get(id)?.instance.rest?.failure?.message},
    clearRest(id){records.get(id)?.instance.rest?.skip()},
    baked(id,{currentPose=false}={}){
      const {instance,item}=records.get(id)??{}
      return instance?.baked&&(!currentPose||samePose(instance.rest?.snapshot().pose,item.drape.rotations))
    },
    section:'Fit',draftSelection:null,
    get pattern(){return split},togglePattern,resetTest,saveGarment,importGarment,
    get overlay(){return overlay},set overlay(value){overlay=value;refresh()},
    showOutfit(){
      ctx.sub=ctx.tabs.Clothing='Outfit'
      ui.section='Fit'
      ui.draftSelection=null
      const item=selected()
      if(item)ctx.inspector.select(garmentProperties(ctx,item.id,item.region),{reveal:false})
    },
    select(id,region){
      const w=ctx.s.wardrobe,item=w?.items.find(i=>i.id===id)
      if(!item)return
      if(ctx.sub==='Library')ctx.sub=ctx.tabs.Clothing='Outfit'
      w.selected=id
      item.region=Object.hasOwn(item.regions,region)?region:'whole'
      ctx.inspector.select(garmentProperties(ctx,id,item.region))
      ui.draftSelection=item.pattern&&item.region!=='whole'?{panel:item.region,region:item.region}:null
      ctx.panel(true)
    },
    elasticEdges(id){return records.get(id)?.instance.elasticEdges?.()??null},
    tearFields(id){return records.get(id)?.instance.tearFields?.()??[]},
    contactAtHole(id,tear,anchor){return records.get(id)?.instance.contactAtHole?.(tear,anchor)??0},
    contact(id,side,point){return records.get(id)?.instance.contact?.(side,point)??1},
    diagnostics(id){
      const g=records.get(id)?.instance
      if(!g?.group.visible)return null
      return g.diagnostics?.()??{strain:peak(g.strain),damage:peak(g.damage)}
    }
  }
  return ui
}
