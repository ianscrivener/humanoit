import {hasClothing} from '../clothing/visibility.js'
import {presetThumbnail as thumbnail} from './project-catalog.js'
import {viewportProperties} from './viewport-properties.js'
import {editorFrame,sections,tabs} from './frame.js'
import {projectBar} from './nixie/project-bar.js'
import {coffeeButton} from './nixie/coffee.js'
import {isRigged,blocksRigEdit,lockMessage} from '../rig/schema.js'
import {lockedPanel,rigPanel} from './rig-panel.js'
import {eyePanel} from './eye-panel.js'
import {previewToolbar} from './preview-toolbar.js'
import {previewDiagnostics} from './preview-diagnostics.js'
import {navigation} from './nixie/navigation.js'
import {filterFields} from './nixie/panels.js'
import {setPref} from './preferences.js'
import {bindColors} from './nixie/color.js'
import {bindSkinFields} from './nixie/stepper.js'
import {$,all,h,div,span,attr,button,tool,pressed,choose,select,toggle,icon,info,titleRow} from './ui.js'
import {presetsFor,engines,poseChoices} from './models.js'
import {labelOf} from './storage.js'
import {crops} from '../studio/view.js'
import {bodyParams,bodyBlend,customBody,surveyPanel} from './body-panel.js'
import {partsPanel,posePanel,stylePanel} from './parts.js'
import {headPanel} from './face-panel.js'
export function pages(ctx){
  const epic=ctx.s.engine==='epic'
  return {
    Body:epic?['Params','Sculpt','Blend','Measure']:['Params','Blend'],
    Face:['Shape','Precision','Transform','Sculpt','Blend','Features','Expression','Measure'],
    Eyes:['Iris','Optics','Shape','Motion','Presets'],
    Hair:['Hairstyle','Brows & lashes'],
    Hands:['Shape','Pose','Measure'],Feet:['Shape','Pose','Measure'],
    Style:epic?['Skin','Makeup','Materials','Textures','Scene']:['Skin','Scene'],
    Clothing:epic?['Outfit','Accessories','Library']:['Outfit'],
    Dynamics:['Load','Ring','Probe','Material'],Animation:['Library','Voice','Contacts','Bake'],
    Pose:epic?['Preview','Posture','Motion','Skeleton','Rigging']:['Preview','Skeleton']
  }
}
export {thumbnail}
export const libraryOverlay=()=>matchMedia('(max-width:760px) and (orientation:landscape)').matches
export function shell(ctx){
  const {root,nav,header,stage,editor,presets,presetPane,gallery,inspector,shade,layout}=editorFrame(ctx)
  ctx.inspector=inspector
  ctx.pickerCleanups=[]
  const projects=projectBar(ctx)
  const undo=tool('Undo2','Undo (⌘Z)',()=>ctx.travel(-1))
  const redo=tool('Redo2','Redo (⇧⌘Z)',()=>ctx.travel(1))
  const save=tool('Save','Save project (⌘S)',()=>ctx.files.save(),'top-save')
  const help=tool('CircleHelp','Shortcuts and help',()=>ctx.help(),'top-help')
  const exp=button('Export',()=>ctx.exportMenu(),'Download','primary export')
  projects.root.append(div('main-actions',undo,redo,span('vline'),save,help,exp,coffeeButton()))
  header.replaceChildren(projects.root)
  const host=div('canvas-host');host.id='view'
  const drawer=tool('PanelLeft','Toggle character editor',()=>ctx.drawer('gallery'),'puck')
  const collapse=tool('ChevronLeft','Collapse character editor',()=>{
    if(libraryOverlay()){
      ctx.drawer(null)
      drawer.focus()
    }else{
      gallery.classList.add('collapsed')
      setPref('toolsCollapsed',true)
      $('[aria-pressed=true]',nav)?.focus()
    }
  })
  const presetTitle=div('rail-title pg-panel-chrome',h('h2','',icon('Library'),'Presets'),
    div('library-actions',tool('Plus','Save as preset',()=>ctx.save(true),'new-preset')))
  presetPane.prepend(presetTitle)
  // Browsing presets leaves the current preview and tool bindings intact.
  let browsing=false
  function showTool(presets=false){
    browsing=presets
    gallery.classList.remove('collapsed')
    root.classList.remove('no-library','open-inspector')
    setPref('toolsCollapsed',false)
    if(libraryOverlay())root.classList.add('open-gallery')
    syncTool()
  }
  function syncTool(){
    presetPane.hidden=!browsing
    editor.hidden=browsing
    const title=browsing?presetTitle:$('.rail-title',editor)
    if(title)$('.library-actions',title).append(collapse)
    for(const btn of nav.children)pressed(btn,btn.dataset.id===(browsing?'Presets':ctx.tab))
  }
  const props=tool('PanelRight','Toggle inspector',()=>ctx.drawer('inspector'),'puck right-open')
  const rack=div('stage-left floating',drawer)
  const cloth=toggle('Show clothing',false,on=>ctx.edit(s=>{s.look.clothing=on},'commit',{panel:ctx.tab==='Clothing'}),'show-clothes')
  const clothBox=$('input',cloth)
  clothBox.setAttribute('aria-label','Show clothing')
  const hair=toggle('Show hair',false,on=>ctx.edit(s=>{s.look.showHair=on}),'show-hair')
  const hairBox=$('input',hair)
  hairBox.setAttribute('aria-label','Show hair')
  const fullscreen=tool('Maximize','Maximize viewport (Tab)',()=>ctx.maximize(),'puck')
  const camera=tool('Camera','Capture PNG',()=>ctx.capture(),'puck snap')
  const settings=tool('Settings','Viewport settings',()=>inspector.select(viewportProperties(ctx),{reveal:true}),'puck settings')
  const diagnostics=previewDiagnostics(ctx)
  const top=div('stage-top pg-scene-head',rack,div('stage-right',hair,cloth,ctx.eyes.quick,diagnostics.toggle,settings,camera,fullscreen,props))
  const gizmo=navigation(ctx)
  const comparison=div('compare-box')
  const quick=div('quick-pose')
  const status=div('stage-status')
  const toast=attr(div('toast'),{role:'status','aria-live':'polite'})
  const busy=attr(div('busy'),{role:'status','aria-live':'polite'});busy.hidden=true
  const reflections=attr(div('reflection-status'),{role:'status','aria-live':'polite'});reflections.hidden=true
  const viewport=div('viewport',host,gizmo.root,comparison,quick,status,diagnostics.panel,toast,busy,reflections)
  stage.append(top,viewport)
  const preview=previewToolbar(ctx,stage,viewport,host,rack)
  const {finder,references,bar}=preview
  shade.onclick=()=>ctx.drawer(null)
  root.replaceChildren(header,layout)
  new ResizeObserver(()=>{
    pressed(drawer,gallery.offsetWidth>0)
    pressed(props,inspector.root.offsetWidth>0)
  }).observe(stage)
  function tabsUI(){
    if(nav.dataset.engine===ctx.s.engine){
      syncTool()
      $('[aria-pressed=true]',nav)?.scrollIntoView({block:'nearest'})
      return
    }
    nav.dataset.engine=ctx.s.engine
    sections(nav,ctx.s.engine,tab=>{
      if(tab==='Presets'||tab===ctx.tab&&(browsing||gallery.classList.contains('collapsed')))showTool(tab==='Presets')
      else ctx.switchTab(tab)
    })
    syncTool()
    $('[aria-pressed=true]',nav)?.scrollIntoView({block:'nearest'})
  }
  function panel(keep=false){
    if(ctx.adding&&finder.active)finder.change()
    finder.close()
    ctx.clothing?.sync()
    viewport.querySelector('.sequence-transport')?.remove()
    ctx.clearHairPanel?.();ctx.clearHairPanel=null
    const offset=keep?$('.fields',editor)?.scrollTop||0:0
    if(ctx.skinInspector){
      ctx.skinInspector.clearView()
      ctx.skinInspector=null
    }
    for(const dispose of ctx.pickerCleanups.splice(0))dispose()
    ctx.watchers=[];ctx.blendDrag=null;ctx.pickRegion=null
    const list=pages(ctx)[ctx.tab]
    if(!list.includes(ctx.sub))ctx.sub=list[0]
    const heading=h('h2','',icon(tabs.find(t=>t[0]===ctx.tab)[1],15),ctx.tab)
    const scope=ctx.tab==='Hair'?ctx.sub:ctx.tab
    const reset=button('Reset '+scope,()=>ctx.resetPart(),'RotateCcw','link reset-tab')
    const title=div('rail-title pg-panel-chrome',heading,div('library-actions',reset))
    const destination=span('reset-destination')
    const all=button('Reset all',()=>ctx.resetPart(true),'RotateCcw','link reset-all')
    const savePoint=button('Save',()=>ctx.files.save(),'Save','secondary small save-point','Save the project and set a new reset point (⌘S)')
    const checkpoint=div('checkpoint',destination,all,savePoint)
    let previous,previousId
    ctx.watch(()=>{
      const point=ctx.origin
      if(previous===point.state&&previousId===point.id)return
      previousId=point.id
      previous=point.state
      const time=point.updated?new Date(point.updated):null
      destination.textContent=time?'Reset to last save · '+time.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false}):'Reset to starting point'
      destination.title=time?'Reset returns to '+time.toLocaleString():'Save to set a new reset point. Refresh discards unsaved changes.'
      reset.title='Restore '+scope+' to '+ctx.resetLabel
      all.title='Restore the whole project to '+ctx.resetLabel+' · Undo to reverse'
    })
    const switcher=list.length>1&&choose(ctx.tab+' tools',list,ctx.sub,key=>ctx.switchSub(key),'subtabs'+(list.length>5?' dense':''))
    const fields=div('fields')
    const bodyTools={Params:bodyParams,Blend:bodyBlend,Measure:surveyPanel,Sculpt:customBody}
    const fn={Dynamics:()=>ctx.dynamics.panel(),Animation:()=>ctx.motion.panel(),Body:bodyTools[ctx.sub],Face:headPanel,Eyes:eyePanel,Hair:stylePanel,Hands:partsPanel,Feet:partsPanel,Pose:posePanel,Style:stylePanel,Clothing:ctx.sub==='Accessories'?()=>ctx.workshop.panel():stylePanel}[ctx.tab]
    const rigPage=ctx.tab==='Pose'&&ctx.sub==='Rigging'
    const locked=blocksRigEdit(ctx.s,ctx.tab,ctx.sub)
    reset.hidden=ctx.tab==='Animation'||rigPage||isRigged(ctx.s)&&['Body','Eyes','Face','Hands','Feet'].includes(ctx.tab)
    fields.append(locked?lockedPanel(ctx):rigPage?rigPanel(ctx):fn(ctx))
    bindSkinFields(fields)
    bindColors(fields)
    const search=filterFields(ctx,fields,keep)
    const controls=(switcher||search)&&div('switcher',switcher,search)
    editor.replaceChildren(title,checkpoint,...(controls?[controls]:[]),fields)
    syncTool()
    const footer=div('rail-footer')
    if(ctx.tab==='Body'&&ctx.s.engine==='epic'){
      const pose=select('Pose',poseChoices(ctx.body.poses),ctx.s.pose,k=>ctx.setPose(k),'slim pose-picker')
      footer.append(span('footer-label',icon('PersonStanding',16),'Pose'),pose)
    }else if(ctx.tab==='Eyes'){
      footer.append(button('Frame both eyes',()=>ctx.focus('eyes',true,'both'),'Focus','secondary fill'))
    }else{
      const crop=['Face','Hair'].includes(ctx.tab)?'head':ctx.tab==='Hands'?'hands':ctx.tab==='Feet'?'feet':'full'
      footer.append(button(crop==='full'?'Fit body':'Focus '+crops[crop].toLowerCase(),()=>ctx.focus(crop),'Focus','secondary fill'))
    }
    editor.append(footer)
    fields.scrollTop=offset
    quick.replaceChildren()
    ctx.refresh()
    ctx.guides?.paint()
  }
  function library(){
    const prevScroll=$('.gallery-scroll',presets)?.scrollTop||0
    const native=ctx.s.engine==='epic'
    const tabs=choose('Library',[['browse','Browse'],['saved','Saved']],ctx.collection==='saved'?'saved':'browse',k=>{
      ctx.collection=k==='saved'?'saved':ctx.prevCollection||'studio'
      if(!native&&ctx.collection!=='studio')ctx.collection='studio'
      ctx.query='';library()
    },'library-tabs')
    const choices=div('library-filters',tabs)
    const input=h('input')
    attr(input,{placeholder:'Find a preset',type:'search','aria-label':'Search presets'})
    input.value=ctx.query||''
    const search=div('search',icon('Search',15),input)
    const scroll=div('gallery-scroll'),grid=div('preset-grid')
    const saveList=ctx.collection==='saved'
    choices.append(search)
    if(!saveList&&isRigged(ctx.s))choices.append(button('Manage rig',()=>ctx.switchTab('Pose',true,'Rigging'),'LockKeyhole','link rig-library-link',lockMessage))
    function render(){
      grid.replaceChildren()
      const list=saveList?ctx.saved.map(p=>({id:p.id,label:p.state.name,img:p.thumb,saved:p})):
        presetsFor(ctx.s.engine).map(k=>({id:k,label:labelOf(k)}))
      for(const {id,label,img,saved} of list){
        if(ctx.query&&!label.toLowerCase().includes(ctx.query.toLowerCase())&&!id.toLowerCase().includes(ctx.query.toLowerCase()))continue
        const pic=div('preset-picture',span('tick-mark',icon('Check',12)))
        const preview=saved?img:thumbnail(id,ctx.s.engine)
        if(preview){
          const photo=attr(h('img'),{alt:'',loading:'lazy',draggable:false})
          photo.onerror=()=>photo.remove()
          photo.src=preview
          pic.prepend(photo)
        }
        const btn=pressed(attr(h('button','preset',pic,span('preset-name',label)),{'aria-label':label,title:label}),saveList?ctx.saveId===id:ctx.s.preset===id&&!ctx.s.attachments.body)
        if(!saved&&isRigged(ctx.s)){btn.disabled=true;btn.title=lockMessage}
        btn.dataset.key=id
        btn.onclick=()=>ctx.loadCard(id,saved)
        const shell=div('preset-wrap',btn)
        if(saved||native){
          const options=tool('Ellipsis',saved?'Manage '+label:label+' options',e=>open(e.currentTarget),'saved-tools'+(saved?'':' card-tools'))
          const open=anchor=>saved?ctx.savedMenu(anchor,saved):ctx.presetMenu(anchor,id)
          options.setAttribute('aria-haspopup','menu')
          shell.append(options)
          shell.oncontextmenu=e=>{e.preventDefault();open(options)}
        }
        grid.append(shell)
      }
      if(!grid.childElementCount)grid.append(div('empty',icon('Folder',24),span('',ctx.query?'No matches':'No saved projects'),!ctx.query&&button('Save this project',()=>ctx.save(true),'Plus','secondary small')))
    }
    input.oninput=()=>{ctx.query=input.value;render()}
    render()
    scroll.append(grid)
    const footer=div('library-bottom')
    const options=ctx.presetChoices()
    if(!options.some(x=>x[0]===ctx.compareKey)){
      if(ctx.comparing)options.unshift([ctx.compareKey,labelOf(ctx.compareKey)])
      else ctx.compareKey=options[0]?.[0]
    }
    if(ctx.comparing)footer.append(select('Compare with',options,ctx.compareKey,v=>ctx.compare(v),'slim'))
    if(options.length)footer.append(pressed(button(ctx.comparing?'End comparison':'Compare',()=>ctx.compare(ctx.comparing?null:ctx.compareKey),'Columns2','secondary fill'),ctx.comparing))
    footer.append(button('Import',()=>ctx.importAny(),'Upload','link fill'))
    if(ctx.s.engine==='epic')footer.append(tool('Scan','Conform mesh',()=>ctx.conformMesh(),'conform-link'))
    presets.replaceChildren(choices,scroll,footer)
    scroll.scrollTop=prevScroll
    $('button[aria-pressed=true].preset',grid)?.scrollIntoView({block:'nearest'})
  }
  function update(){
    preview.sync()
    pressed(settings,inspector.selection?.key==='viewport')
    props.classList.toggle('has-selection',!!inspector.selection)
    props.title=inspector.selection?'Properties · '+inspector.selection.title:'Toggle inspector'
    projects.update()
    undo.disabled=!ctx.undo.length&&!ctx.pending
    redo.disabled=!ctx.redo.length
    ctx.eyes.quick.hidden=ctx.s.engine!=='epic'
    const {look}=ctx.s
    hair.hidden=ctx.s.engine!=='epic'||!!ctx.hairPreview
    const covered=look.clothing!==false&&look.head&&look.head!=='none'
    hairBox.disabled=look.hair==='none'||!!covered
    hairBox.checked=!hairBox.disabled&&look.showHair!==false
    hair.title=look.hair==='none'?'Choose a hairstyle in Hair first':covered?'Headwear covers the hair':'Show or hide the selected hairstyle'
    clothBox.disabled=!hasClothing(ctx.s)
    clothBox.checked=!clothBox.disabled&&look.clothing!==false
    cloth.title=clothBox.disabled?'Add or show a garment in Clothing first':'Show or hide the current outfit'
    comparison.replaceChildren()
    if(ctx.comparing)comparison.append(span('floating',ctx.s.name),button(labelOf(ctx.compareKey),()=>ctx.compare(null),'X','floating'))
    status.textContent=isRigged(ctx.s)?'Rigged':ctx.s.engine==='momentum'?'Momentum':ctx.fixed?'Fixed body':(ctx.s.custom||ctx.s.detail.breasts||ctx.s.detail.glutes)&&ctx.tab==='Body'?'Creator + sculpt':''
    status.hidden=ctx.comparing||!status.textContent
    pressed(drawer,gallery.offsetWidth>0)
    pressed(props,inspector.root.offsetWidth>0)
    const pose=$('.pose-picker select',editor)
    if(pose){
      if(ctx.s.pose==='sitting'&&!pose.querySelector('option[value="sitting"]')){
        pose.add(attr(new Option(ctx.body.poses.sitting,'sitting'),{hidden:'',disabled:''}))
      }
      pose.value=ctx.s.pose
    }
  }
  function updateView(){
    gizmo.update()
    preview.update()
    pressed(fullscreen,root.classList.contains('maximized'))
  }
  return {root,preview,diagnostics,finder,references,stage,host,layout,nav,editor,gallery,showTool,bar,header,toast,busy,reflections,tabsUI,panel,library,update,updateView}
}
