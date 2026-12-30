import {attr,button,choose,div,fmt,h,pressed,select,span,tool} from './ui.js'
import {createFootAnatomy} from '../extremities/foot-anatomy.js'
import {createLowerLegAnatomy} from '../extremities/lower-leg-anatomy.js'
import {footTissueScene,tissueColors,tissueShiftMm} from './foot-tissue-scene.js'
import {bindLegAtlas} from '../extremities/leg-atlas.js'
import {legAtlas} from '../platform/leg-atlas.js'
import {directLibrary} from '../platform/library-cache.js'
import {web} from '../platform/host.js'
import './foot-tissue.css'

const layers={bone:'Bones',muscle:'Muscles',tendon:'Tendons',pad:'Pads'}
const overlays={anatomy:'Anatomy',activation:'Activation',thickness:'Thickness',pressure:'Pressure',ground:'Floor distance',clearance:'Toe clearance'}
const settleDelay=150 // ms without a new pose
const inspectors=new WeakMap()
const percent=x=>fmt(x*100,0)+'%'
const mm=x=>fmt(x,1)+' mm'

function legend(mode,stats,leg){
  if(stats?.pending)return 'Preparing skin response…'
  if(mode==='lift')return stats.gain?'Radial displacement · 0 to 4+ mm · peak '+mm(stats.peak):
    'Turn up Muscle response on this leg to see the skin displacement'
  if(mode==='contact')return 'Calf · depth change vs rest · 0 to '+tissueShiftMm+'+ mm · gray: not modeled'
  if(leg&&mode==='activation')return 'Low to high drive · relative animation signal'
  if(mode==='activation')return 'Low to high drive · pads show relative load'
  if(mode==='thickness')return 'Estimated cover · 25+ to 0 mm'
  if(mode==='clearance')return 'Vertex gaps · '+stats.gaps.map(x=>fmt(x,1)).join(' / ')+' mm · warm under 5 mm'
  if(mode==='pressure'&&stats.pressure)return 'Relative pressure · peak '+percent(stats.peak)
  if(mode==='anatomy')return 'Drag to orbit · scroll to zoom · click a structure'
  const source=mode==='pressure'?'No load field · showing floor distance':'Floor distance'
  return source+' · 5 to 0 mm · lowest '+mm(stats.low)
}

function range(label,value,change){
  const input=attr(h('input'),{type:'range',min:0,max:100,value,'aria-label':label})
  const output=h('output','',value+'%')
  input.oninput=()=>{
    output.textContent=input.value+'%'
    change(input.valueAsNumber)
  }
  return h('label','ft-range',label,input,output)
}

// Use a viewport overlay so the normal Feet editor, undo stack and playback
// controls remain accessible. Close and release all meshes on leaving Feet.
export function openFootTissue(ctx,leg=false){
  const current=inspectors.get(ctx)
  if(current){
    current.close()
    if(current.leg===leg)return
  }
  const {body,stage}=ctx
  const title=leg?'Lower leg anatomy':'Foot anatomy'
  const state={leg,side:ctx.side==='right'?'right':'left',mode:'anatomy',opacity:21,axis:'',cut:50,
    layers:new Set(Object.keys(layers)),selected:null,isolate:false,pivots:false}
  let scene,model,atlas,closed=false,revision=0,raf=0,version=-1,previousSide=ctx.side
  let settling=0,needsFit=false
  const viewport=div('ft-viewport'),note=attr(div('ft-notice'),{role:'status'})
  const side=choose(leg?'Inspect leg':'Inspect foot',[['left','Left'],['right','Right']],state.side,load)
  const closeButton=tool('X','Close '+title.toLowerCase(),close)
  const pivots=pressed(button('Pivots',()=>{
    state.pivots=!state.pivots
    state.isolate=false
    refresh()
  },'Waypoints','secondary',leg?'Show knee and ankle pivots':'Show native ankle, ball and toe pivots'),false)
  const heading=div('ft-row',h('h2','',title),side,pivots,closeButton)
  const layerButtons=div('ft-row ft-layers')
  for(const [kind,label] of Object.entries(layers)){
    const b=pressed(button(label,()=>{
      if(state.layers.has(kind))state.layers.delete(kind)
      else state.layers.add(kind)
      if(!state.layers.has(state.selected?.kind))state.selected=null
      state.isolate=false
      refresh()
    }),true)
    b.dataset.kind=kind
    b.style.setProperty('--ft-swatch','#'+tissueColors[kind].toString(16))
    layerButtons.append(b)
  }
  const picker=select('Structure',[['','Select a structure']],'',i=>pick(i===''?null:model.parts[+i]),'ft-parts')
  const isolate=button('Isolate',()=>{
    state.isolate=!state.isolate
    if(state.isolate&&['pressure','ground','clearance','lift'].includes(state.mode)){
      state.mode='anatomy'
      overlay.querySelector('select').value=state.mode
    }
    refresh()
  },'Focus','secondary')
  const overlay=select('Diagnostic overlay',leg?{anatomy:'Anatomy',activation:'Activation',thickness:'Thickness',lift:'Skin response'}:overlays,state.mode,v=>{
    const plantar=mode=>mode==='pressure'||mode==='ground'
    if(scene&&plantar(v)!==plantar(state.mode))scene.focus(plantar(v)?'sole':'three')
    state.mode=v
    if(['pressure','ground','clearance','lift'].includes(v))state.isolate=false
    refresh()
  })
  const skin=range('Skin',state.opacity,v=>{state.opacity=v;refresh()})
  const cut=range('Cut',state.cut,v=>{state.cut=v;refresh()})
  const axis=select('Section plane',[['','No section'],['x','Section X'],['y','Section Y'],['z','Section Z']],'',v=>{state.axis=v;refresh()})
  const views=leg?{three:'Reset',rear:'Rear',front:'Front',side:'Side',top:'Top'}:{three:'Reset',side:'Side',sole:'Sole',top:'Top',leg:'Leg'}
  const cameras=div('ft-cameras',...Object.entries(views).map(
    ([id,name])=>button(name,()=>{scene.focus(id);refresh()},id==='three'?'RotateCcw':'','link')))
  const scale=span('ft-scale'),description=span(''),readout=span('ft-readout')
  const credit=attr(h('a','','BodyParts3D'),{href:'./licenses/BodyParts3D.txt',target:'_blank',rel:'noopener'})
  const controls=div('ft-controls',div('ft-row',overlay,skin),layerButtons,div('ft-row',axis,cut),div('ft-row',picker,isolate),readout)
  const source=h('p','')
  const footer=div('ft-footer',div('ft-row',scale,description),source)
  viewport.append(cameras,note)
  const panel=attr(h('section','foot-tissue',heading,viewport,controls,footer),{'aria-label':title})
  panel.onkeydown=e=>{
    if(e.key==='Escape'){e.stopPropagation();close()}
  }
  const changed=new MutationObserver(check)
  function check(){
    if(ctx.stage!==stage||ctx.body!==body||ctx.tab!=='Feet'||!panel.isConnected)return close()
    if(previousSide!==ctx.side){
      previousSide=ctx.side
      if(ctx.side!=='both'&&ctx.side!==state.side)load(ctx.side)
    }
  }
  function close(){
    if(closed)return
    closed=true
    changed.disconnect()
    stage.onRender.delete(requestFrame)
    cancelAnimationFrame(raf)
    clearTimeout(settling)
    scene?.dispose()
    panel.remove()
    inspectors.delete(ctx)
  }
  function pick(part){
    state.selected=part
    if(part)state.layers.add(part.kind)
    else state.isolate=false
    refresh()
  }
  // The Skin response map needs no internal meshes unless the readout
  // tracks a selected part. Bring them up to date before revealing either.
  const onlySkin=()=>state.mode==='lift'&&!state.selected
  let skinVersion
  function refresh(){
    if(!model)return
    if(skinVersion!=null&&!onlySkin()){
      cancelAnimationFrame(raf)
      return render()
    }
    const {selected,mode}=state
    for(const b of layerButtons.children)pressed(b,state.layers.has(b.dataset.kind))
    pressed(isolate,state.isolate)
    pressed(pivots,state.pivots&&!state.isolate)
    isolate.disabled=!selected
    const list=picker.querySelector('select')
    const id=selected?String(model.parts.indexOf(selected)):''
    if(list.value!==id)list.value=id
    cut.querySelector('input').disabled=!state.axis
    const surface=!state.isolate&&['pressure','ground','clearance','lift'].includes(mode)
    skin.querySelector('input').disabled=state.isolate||surface
    const stats=scene.paint()
    scale.hidden=mode==='anatomy'
    const preview=mode==='thickness'?'Preview · gray pending fit · ':'Preview · pause to fit · '
    // Keep a partial fit for this pose but don't run it behind an opaque
    // skin map. Resume when a structure or its readout becomes visible.
    if(needsFit&&(mode!=='lift'||selected)){
      if(!settling)settling=setTimeout(settle,settleDelay)
    }else if(settling){
      clearTimeout(settling)
      settling=0
    }
    description.textContent=(settling?preview:'')+legend(mode,stats,leg)
    if(selected){
      const drive=selected.kind==='pad'&&!leg?'Load '+percent(selected.pressure):
        selected.kind==='bone'?'':'Drive '+percent(selected.activation)
      const length=Number.isFinite(selected.excursion)?'Path Δ '+mm(selected.excursion):''
      const sole=selected.support
      const support=sole?'Heel '+percent(sole.heel)+' · Forefoot '+percent(sole.forefoot):''
      const cover=Number.isFinite(selected.thickness)?'Cover '+mm(selected.thickness):''
      const volume=Number.isFinite(selected.volumeRatio)?'Volume '+fmt(selected.volumeRatio*100,1)+'%':''
      const slide=Number.isFinite(selected.slide)?'Slide '+mm(selected.slide):''
      readout.textContent=[drive,length,support,volume,slide,cover,'Floor '+mm(selected.ground)].filter(Boolean).join(' · ')
    }else readout.textContent=model.parts.length+' structures · '+state.side+(leg?' lower leg':' foot')
  }
  function render(){
    raf=0
    if(!model||closed)return
    const frame=stage.model
    if(leg&&!model.current(frame.rest))return load(state.side,true)
    const pos=stage.figure.geometry.attributes.position
    const displayed=pos.array.length===body.anchor.length?pos.array:frame.positions
    if(onlySkin()){
      skinVersion=pos.version
      scene.update(frame,displayed,frame.digits??ctx.s.digits,true)
      return refresh()
    }
    skinVersion=null
    version=pos.version
    scene.update(frame,displayed,frame.digits??ctx.s.digits)
    clearTimeout(settling)
    settling=0
    needsFit=!!model.settle
    refresh()
  }
  // Finish the exact fit once the pose has been still for a moment. Yield
  // between steps so that a new scrub or Play cancels the rest of it.
  function settle(){
    if(!model||closed||version!==stage.figure.geometry.attributes.position.version)return
    try{
      if(ctx.motion?.playing)settling=setTimeout(settle,settleDelay)
      else if(!scene.settle())settling=setTimeout(settle,0)
      else{
        settling=0
        needsFit=false
        refresh()
      }
    }catch(error){
      failed(error)
    }
  }
  function requestFrame(){
    if(!raf&&model&&(skinVersion??version)!==stage.figure.geometry.attributes.position.version)raf=requestAnimationFrame(render)
  }
  async function load(id,refit=false){
    const ticket=++revision
    clearTimeout(settling)
    cancelAnimationFrame(raf)
    settling=raf=0
    needsFit=false
    const selected=refit&&state.selected?.label
    state.side=id;state.selected=null
    if(!selected)state.isolate=false
    for(const b of side.children)pressed(b,b.dataset.id===id)
    if(!refit)scene?.clear()
    model=null
    pivots.disabled=true
    controls.hidden=cameras.hidden=footer.hidden=true
    note.hidden=false
    note.textContent='Fitting anatomy…'
    try{
      // A shape edit refits the atlas from the last load. Only opening, a
      // side change or Retry should request a missing file again.
      if(leg&&!refit)atlas=await legAtlas()
      if(closed||ticket!==revision)return
      const result=leg?(bindLegAtlas(body,id,stage.model.rest,atlas)||createLowerLegAnatomy(body,id,stage.model.rest)):
        await createFootAnatomy(body,id)
      if(closed||ticket!==revision){result.dispose?.();return}
      model=result
      if(leg){
        const menu=overlay.querySelector('select')
        const item=menu.querySelector('option[value="contact"]')
        if(model.parts.some(p=>p.contact)){
          if(!item)menu.append(new Option('Tissue shift','contact'))
        }else{
          item?.remove()
          if(state.mode==='contact')menu.value=state.mode='anatomy'
        }
      }
      if(leg&&!result.atlas){
        source.replaceChildren('Schematic fit · optional atlas unavailable. ',
          button('Retry atlas',()=>load(state.side),'RefreshCw','link'))
        if(web||!directLibrary)source.append(button('Open Packages',()=>ctx.preferences('packages'),'Folder','link'))
      }
      else source.replaceChildren(leg?'Fitted atlas · relative drive, not measured force · ':'Estimated anatomy for animation · ',
        credit,' · © The Database Center for Life Science · CC BY 4.0')
      for(const b of layerButtons.children)b.hidden=!model.parts.some(p=>p.kind===b.dataset.kind)
      scene??=footTissueScene(viewport,body,state,pick,refresh)
      scene.set(model,refit)
      if(selected){
        state.selected=model.parts.find(p=>p.label===selected)
        if(!state.selected)state.isolate=false
      }
      const list=picker.querySelector('select')
      list.replaceChildren(list.options[0])
      for(const [kind,label] of Object.entries(layers)){
        const group=attr(h('optgroup'),{label})
        model.parts.forEach((p,i)=>{if(p.kind===kind)group.append(new Option(p.label,String(i)))})
        if(group.children.length)list.append(group)
      }
      controls.hidden=cameras.hidden=footer.hidden=false
      note.hidden=true
      pivots.disabled=false
      render()
    }catch(error){
      if(closed||ticket!==revision)return
      failed(error)
    }
  }
  function failed(error){
    clearTimeout(settling)
    settling=0
    scene?.clear();model=null
    controls.hidden=cameras.hidden=footer.hidden=true
    note.hidden=false
    pivots.disabled=true
    note.replaceChildren(span('',error.message))
    if(!leg&&!import.meta.env?.HUMANOIT_WEB_LIBRARY)
      note.append(button('Open Packages',()=>ctx.preferences('packages'),'Folder','secondary'))
    note.append(button('Retry',()=>load(state.side),'RefreshCw','secondary'))
  }
  ctx.dom.host.parentElement.append(panel)
  inspectors.set(ctx,{close,leg})
  changed.observe(ctx.dom.editor,{childList:true})
  stage.onRender.add(requestFrame)
  closeButton.focus({preventScroll:true})
  load(state.side)
  return close
}
