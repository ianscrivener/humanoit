import {assetTerms} from './asset-terms.js'
import {showAbout} from './about.js'
import {settingsDialog} from './settings/dialog.js'
import {legacyDraft,assemblyIncludesProject,projectTypes} from './storage.js'
import {applyStyle,readHairFile} from '../hair-studio/library.js'
import {projectInputLimit} from '../platform/project-file.js'
import {hairstyleLimit} from '../platform/hairstyles.js'
import {isRigged,rigSupport,animationOptions} from '../rig/schema.js'
import {textureSupport} from '../studio/face-capabilities.js'
import {$,all,div,h,span,attr,icon,button,tool,select,info,titleRow,download,slug,readFile} from './ui.js'
import {engines,faceSettings} from './models.js'
import {stateFor} from './runtime.js'
import {savedEngine} from './studio-presets.js'
import {sharedKey,draftKey,openFaceDocument,applyFace,faceDocument,faceJSON} from '../precision/document.js'

import {presetChoices} from './preset-parts.js'
import {preference,setPref} from './preferences.js'
import {boneNames} from '../rig/bone-names.js'
const profileOnly=import.meta.env?.HUMANOIT_PROFILE_ONLY
import {hasConversion} from '../character/compatibility.js'
import {nativeTemplates,templateFittingRecord} from '../character/components.js'
let popup
export function dismiss(){
  if(popup){popup.remove();popup=null}
}
function menu(anchor,choices){
  dismiss()
  const box=attr(div('popover'),{role:'menu'})
  const rect=anchor.getBoundingClientRect()
  const el=[]
  for(const item of choices){
    if(!item){box.append(h('hr'));continue}
    const [name,ic,fn,key,cls]=item
    const b=attr(button(name,()=>{dismiss();fn()},ic,'option '+(cls||'')),{role:'menuitem'})
    if(key)b.append(h('kbd','',key))
    el.push(b);box.append(b)
  }
  popup=box;document.body.append(box)
  box.style.left=Math.max(8,Math.min(rect.left,window.innerWidth-box.offsetWidth-8))+'px'
  box.style.top=Math.max(8,Math.min(rect.bottom+6,window.innerHeight-box.offsetHeight-10))+'px'
  box.onkeydown=e=>{
    if(e.key==='Escape'){e.stopPropagation();dismiss();anchor.focus()}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();el[(el.indexOf(document.activeElement)+(e.key==='ArrowUp'?-1:1)+el.length)%el.length].focus()
    }
  }
  el[0]?.focus({preventScroll:true})
}
function modal(title,opts={}){
  dismiss()
  const dialog=attr(h('dialog','window '+(opts.cls||'')),{'aria-label':title})
  const close=()=>{
    opts.onDismiss?.()
    dialog.close()
  }
  const head=div('modal-top',h('h2','',title),tool('X','Close dialog',close))
  const main=div('modal-main')
  dialog.append(head,main)
  document.body.append(dialog)
  dialog.addEventListener('close',()=>dialog.remove())
  dialog.addEventListener('click',e=>{
    if(e.target!==dialog||dialog.getAttribute('aria-busy')==='true')return
    const {x,y,width,height}=dialog.getBoundingClientRect()
    if(e.clientX<x||e.clientX>x+width||e.clientY<y||e.clientY>y+height)close()
  })
  dialog.showModal()
  return {dialog,main,close}
}
function action(name,description,ico,go){
  return hAction()
  function hAction(){
    const el=h('button','action-row',span('action-icon',icon(ico,19)),span('action-text',h('b','',name),span('',description)),icon('ChevronRight',15))
    el.onclick=go
    return el
  }
}
export function bindDialogs(ctx){
  ctx.showMenu=menu
  ctx.modal=modal
  ctx.importAny=async file=>{
    const state=ctx.s
    file??=await readFile(projectTypes+',.json,.dna,.body,.face,.bin,.zip,.glb,.obj,.hair,.mhpkg')
    if(!file)return
    if(/\.hair$/i.test(file.name)){
      if(ctx.loading||state!==ctx.s)return
      if($('dialog.pg-project-launcher[open]'))return ctx.notify('Open a character before importing a hairstyle.',true)
      if(state.engine!=='epic')return ctx.notify('Switch to the MetaHuman body to apply a hairstyle.')
      if(ctx.hairPreview)return ctx.notify('Apply or leave the hairstyle preview before importing a style.')
      if(file.size>hairstyleLimit(false))return ctx.notify('Choose a hairstyle under 130 MB',true)
      // Keep parsing and attachment storage inside the library's undoable task.
      return applyStyle(ctx,{load:()=>readHairFile(file)})
    }
    if(/\.glb$/i.test(file.name)&&file.size>128e6&&ctx.s.engine==='epic')return ctx.customMesh(file)
    if(/\.mhpkg$/i.test(file.name)){
      const {importMetaHuman}=await import('./metahuman-import.js')
      return importMetaHuman(ctx,modal,file)
    }
    if(file.size>projectInputLimit(file.name))return ctx.notify('The file exceeds its supported size.',true)
    if(/\.obj$/i.test(file.name)){
      if(!profileOnly)return ctx.conformMesh(file)
      const record=templateFittingRecord(ctx.runtime.root)
      if((!record||hasConversion(record))&&file.size<=128e6){
        const [{readGeometry},{inferSlot}]=await Promise.all([import('../conform/geometry.js'),import('../conform/apply.js')])
        let slot
        try{slot=await inferSlot(await readGeometry(file),file.name)}catch{/* Freeform mesh. */}
        if(ctx.loading||state!==ctx.s)return
        if(slot)return ctx.conformMesh(file)
      }
      return ctx.customMesh(file)
    }
    if(/\.glb$/i.test(file.name))return ctx.chooseGarment(file)
    return ctx.importDocument(file)
  }
  ctx.customMesh=async (file,example=false,variant='combined')=>{
    let module
    try{module=await import('./custom-dialog.js')}
    catch(error){return ctx.notify('Custom fitting unavailable. Check the character package in Settings → Packages. '+error.message,true)}
    return module.customDialog(ctx,modal,file,example,variant)
  }
  ctx.conformMesh=async file=>{
    const record=templateFittingRecord(ctx.runtime.root)
    if(profileOnly&&record){
      const {inventory}=await import('../character/compatibility.js')
      if(!(await inventory())[record])return ctx.notify('Set up template fitting in Settings → Packages.')
    }
    const {conformDialog}=await import('./conform-dialog.js')
    return conformDialog(ctx,modal,file)
  }
  ctx.menu=anchor=>menu(anchor,[
    ['New project','FilePlus2',()=>ctx.files.fresh()],
    ['Open project','FolderOpen',()=>ctx.files.show(),'⌘O'],
    ['Import file','FileUp',()=>ctx.importAny()],
    ...(ctx.s.engine==='epic'?[['Conform mesh…','Scan',()=>ctx.conformMesh()],['Custom mesh…','ScanLine',()=>ctx.customMesh()]]:[]),
    null,
    ['Rename project…','FileText',()=>ctx.renameProject()],
    ['Save project','Save',()=>ctx.files.save(),'⌘S'],
    ['Save as…','Copy',()=>ctx.files.save(true),'⇧⌘S'],
    ['Download project','FileDown',()=>ctx.downloadProject()],
    ...(ctx.files.recovery.copy?[['Download recovered copy','History',()=>ctx.downloadProject(ctx.files.recovery.copy)]]:[]),
    ['Close project','X',()=>ctx.files.close()],
    ...(legacyDraft()?[['Open old draft as copy','History',()=>ctx.recoverDraft()]]:[]),
    null,
    ['Settings','Settings',()=>ctx.preferences(),'⌘,'],
    ['Change body engine','SwitchCamera',()=>ctx.changeEngine()],
    ['Shortcuts and help','CircleHelp',()=>ctx.help(),'?'],
    ['About Humanoit','Info',showAbout]
  ])
  ctx.presetMenu=(anchor,id)=>menu(anchor,[
    ['Open preset','FolderOpen',()=>ctx.loadCard(id)],
    ...presetChoices(ctx,id),
    ...(ctx.s.preset!==id?[null,['Compare','Columns2',()=>ctx.compare(id)]]:[])
  ])
  ctx.savedMenu=(anchor,item)=>menu(anchor,[
    ['Open','FolderOpen',()=>ctx.loadCard(item.id,item)],
    ...presetChoices(ctx,item.id,item),
    ['Download','Download',()=>ctx.downloadProject(item.state)],
    null,['Delete saved copy','Trash2',()=>{
      const {main,close}=modal('Delete saved copy?')
      main.append(info('Your current draft stays open. The saved copy of “'+item.state.name+'” will be removed from this browser.'),
        div('modal-bottom',button('Cancel',close,'','secondary'),button('Delete copy',()=>{close();ctx.deleteSaved(item)},'Trash2','primary danger')))
    },'','danger']
  ])
  ctx.preferences=page=>settingsDialog(ctx,page)
  ctx.help=()=>{
    const {main}=modal('Using Humanoit Editor')
    const table=div('key-list')
    for(const [action,key] of [['Pan','Drag the preview'],['Orbit','Drag the gizmo or Alt + drag'],['Zoom','Wheel / pinch'],['Axis gizmo','Click an axis to snap'],['Axis views','1 Front · 3 Side · 7 Top'],['Opposite view','Shift + 1 / 3 / 7'],['Switch projection','5'],['Frame body','F'],['Find controls','I · Hover or tap the model · Esc to exit'],['Turntable','Space'],['Maximize viewport','Tab'],['Edit landmark depth','Shift + drag'],['Pin a sculpt point','Alt + click'],['Adjust a value','Drag · Shift for fine control'],['Enter a value','Click the number'],['Reset one slider','Click ↺ or double-click its label'],['Reset a section','Reset Body, Face, etc.'],['Reset all edits','Reset all · Undo to reverse'],['Undo & redo','⌘Z  ·  ⇧⌘Z'],['Save project','⌘S'],['Save as…','⇧⌘S'],['Open project','⌘O'],['Settings','⌘,']])
      table.append(div('line',span('',action),h('kbd','',key)))
    main.append(table,info('Body parameters are targets. Pinning keeps a target active while you edit other dimensions. The fit can differ from its target. Use Settings → Body ranges to extend target limits.'),
      info('Save sets the reset point for all sliders. Until your first save, Reset uses the starting point. Save as creates a separate file in ~/Humanoit/Projects.'),
      info('Turn off Show clothing for a plain one-piece in Studio. Select Clay for a monochrome model. Your outfit stays saved. Use Open project to find workspace files and browser saves.'))
  }
  ctx.changeEngine=()=>{
    const {main,close}=modal('Choose a body engine')
    for(const [key,name] of Object.entries(engines))main.append(action(name,key==='epic'?'MetaHuman body, face, rig and wardrobe':'Momentum parametric body and pose preview',key==='epic'?'UserRound':'PersonStanding',async()=>{
      close()
      if(key!==ctx.s.engine)ctx.task('Preparing model…',()=>ctx.replace(stateFor(undefined,key),{newProject:true,tab:'Body',sub:'Params'}))
    }))
    main.append(info('Changing engines opens a new project. Select this project’s tab to return.'))
  }
  ctx.importPrecision=async json=>{
    savedEngine(json)
    if(ctx.s.engine!=='epic')throw Error('Open a MetaHuman body first.')
    await ctx.body.head.enableCreator()
    const doc=await openFaceDocument(json,ctx.body.head)
    const state=ctx.snapshot()
    applyFace(state,doc);state.head={...faceSettings(),...state.head}
    delete state.attachments.face
    await ctx.replace(state,{tab:'Face',sub:'Precision'})
    ctx.notify('Applied '+doc.name)
  }
  const downloadFace=()=>{
    try{
      const {head,look,name}=ctx.s
      download(faceJSON(faceDocument(head,look,name)),slug(name)+'.face.json','application/json')
    }catch(e){ctx.notify(e.message,true)}
  }
  ctx.faceFiles=()=>{
    const {main,close}=modal('Face files')
    main.append(action('Import face','Open a .face or .face.json file on this character','FileUp',()=>{close();ctx.importAny()}))
    for(const [label,key] of [['Saved face',sharedKey],['Face draft',draftKey]]){
      let doc
      try{doc=JSON.parse(localStorage.getItem(key))}catch{}
      if(doc?.head)main.append(action(label,doc.name,'ScanFace',()=>{close();ctx.task('Applying face…',()=>ctx.importPrecision(doc))}))
    }
    main.append(action('Download face','Editable precision points, shape and color','Download',()=>{
      close();downloadFace()
    }))
    main.append(info('Face edits are saved with the character. Use Import to load a .face.json file.'))
  }
  ctx.chooseGarment=(file,slot='outer')=>{
    const {main,close}=modal('Fit a garment')
    let fit='auto'
    main.append(info(file.name),
      ctx.s.engine==='epic'?div('scan-import-links',
        button('Fit a custom character',()=>{close();ctx.customMesh(file)},'ScanLine','link'),
        button('Conform a template',()=>{close();ctx.conformMesh(file)},'Scan','link')):div(''),
      div('stack',
      titleRow('Layer'),select('Garment layer',{outer:'Outer layer',bottom:'Bottom',head:'Headwear'},slot,v=>slot=v),
      titleRow('Fit'),select('Garment fit',{auto:'Fit to region',anchor:'Aligned with template'},fit,v=>fit=v),
      info('Use an embedded GLB. Already aligned meshes should match the neutral A-pose in metres.')),
      div('modal-bottom',button('Cancel',close,'','secondary'),button('Fit garment',()=>{close();ctx.addGarment(slot,file,fit)},'Shirt','primary')))
  }
  ctx.exportMenu=()=>{
    if(ctx.hairPreview)return ctx.notify('Apply or leave the hairstyle preview before exporting.')
    const {main,close}=modal('Export '+ctx.s.name,{cls:'export-window'})
    const {body,model}=ctx
    const posed=rigSupport(body,model,'glb')
    const game=rigSupport(body,model,'game')
    const posedOnly=posed.status==='available'&&!body.rigSupport&&!body.assemble
    const animationReady=isRigged(ctx.s)||!!body.assemble
    const animation=rigSupport(body,model,animationReady?'animation':'joints',animationOptions(ctx.s))
    const save=(name,description,ico,fn,support)=>{
      if(support&&support.status!=='available'){
        description=support.reason
        fn=null
      }
      const row=action(name,description,ico,fn?()=>{close();fn()}:null)
      row.disabled=!fn
      main.append(row)
    }
    let textures='embedded',hair='',cards=''
    const send=(kind,options)=>()=>ctx.task('Preparing export…',async()=>{
      const {exportAsset}=await import('./export.js')
      await exportAsset(ctx,kind,undefined,{textures:textures!=='none',hair:hair||undefined,cards:cards||undefined,...options})
    })
    const size=button(ctx.resolution+' px',()=>{
      ctx.preferences('textures').addEventListener('settings-saved',updateSize)
    },'Settings','secondary')
    const updateSize=()=>size.lastChild.textContent=ctx.resolution+' px'
    size.setAttribute('aria-label','Texture settings')
    if(posed.status==='available')main.append(div('line atlas',span('','Texture size per tile'),size),
      div('line atlas game-bones',span('','GLB textures'),
        select('GLB textures',{embedded:'Embedded',none:'None · Geometry only'},textures,v=>textures=v)))
    if(game.status==='available')main.append(div('line atlas game-bones',span('','Game bone names'),
      select('Game bone names',Object.fromEntries(Object.entries(boneNames).map(([id,{label}])=>[id,label])),
        preference('boneNames'),id=>setPref('boneNames',id))),
      div('line atlas game-bones',span('','Game hair'),
        select('Game hair',{'':'Default',strands:'Strands',shell:'Closed shell',none:'None'},hair,v=>hair=v)),
      div('line atlas game-bones',span('','Game brows and lashes'),
        select('Game brows and lashes',{'':'Default',solid:'Solid',omit:'Omit'},cards,v=>cards=v)))
    main.append(assetTerms(ctx))
    save('Editable project','Humanoit file with local assets','FileBox',()=>ctx.downloadProject())
    if(body.head)save('Community character','Preset file to propose for the Humanoit library','Upload',async()=>{
      const [{sharePreset},{thumbnail}]=await Promise.all([import('./community-share.js'),import('./photo.js')])
      const data=ctx.snapshot(true)
      sharePreset(ctx,'characters',{name:data.name.slice(0,64),data,thumb:await ctx.motion.still(()=>thumbnail(ctx))})
    })
    save('Rigged model','GLB with current pose and visible wardrobe','PersonStanding',send('glb'),posed)
    if(!posedOnly){
      save('Game-ready GLB','Neutral A-pose · 52 bones · 51 facial shapes','Waypoints',send('game'),game)
      save('VRM avatar','T-pose · 52 bones · Facial expressions','PersonStanding',()=>{
        const {main,close}=modal('VRM avatar')
        let version='1.0'
        const author=attr(h('input','pg-field-input'),{type:'text','aria-label':'Author',maxlength:80,required:true})
        const submit=button('Download VRM',()=>{
          close()
          send('vrm',{version,author:author.value.trim()})()
        },'Download','primary')
        submit.disabled=true
        author.oninput=()=>submit.disabled=!author.value.trim()
        author.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)submit.click()}
        main.append(div('stack',
          titleRow('VRM version'),select('VRM version',{'1.0':'VRM 1.0','0.0':'VRM 0.0'},version,id=>version=id),
          titleRow('Author'),author,
          info('Your author name is included in the file. Only the author may use this avatar, for noncommercial purposes. Source asset terms still apply.')),
          div('modal-bottom',button('Cancel',close,'','secondary'),submit))
        author.focus()
      },game)
      if(animationReady)save('Animation rig',body.assemble?'Neutral GLB with the character skeleton':'Neutral GLB with the clips selected in Pose → Rigging','Bone',send('animation'),animation)
      else save('Build animation rig','Join the body and face in Pose → Rigging','Bone',()=>ctx.switchTab('Pose',true,'Rigging'),animation)
    }
    save('Surface model','OBJ mesh with current pose','Box',send('obj'))
    if(ctx.clothing?.instances().length)main.append(info('GLB exports include visible clothing with up to four skin weights per vertex. Live cloth stays in Humanoit.'))
    if(body.native?.archiveGui&&body.head?.archiveFace){
      main.append(titleRow('Creator state'))
      save('Body state','Pins, shape and joint offsets · .body','Ruler',send('bodyState'))
      save('Face state',profileOnly&&!hasConversion('normals')?'Editable face settings and sculpt detail · .face.json':'Regions, sculpt detail and landmarks · .face','ScanFace',send('faceState'))
      main.append(info('Use Import to apply either file to the current character. The other part stays in place.'))
      main.append(titleRow('Assembly'))
      if(profileOnly&&!nativeTemplates&&!hasConversion('layout-combined')){
        save('Template meshes','Legacy template export is unavailable here. Use Surface model for a posed OBJ.','Scan',null)
      }else save('Template meshes','Six neutral OBJ parts with matching UVs','Scan',send('templates'))
      const included=profileOnly&&!hasConversion('normals')?'GLB, body state, editable face JSON and measurements':'GLB, body and face states and measurements'
      save('Local assembly',included+(assemblyIncludesProject(ctx.s)?
        '. Includes the editable project.':'. Save the project separately to keep imported sources.'),
        'Archive',send('assembly'))
    }
    const curves=ctx.stage.figure.portrait?.face&&ctx.s.look.faceFidelity===true&&ctx.s.look.fiberOutput!=='none'
    if(body.uvTiles||curves)main.append(titleRow('Textures'))
    if(body.uvTiles){
      save('Material maps','PNG maps for face and body · UV tiles 1001 and 1002','Layers',send('maps'),textureSupport(body))
      save('Face textures','Base color, normal, roughness, cavity and occlusion','ScanFace',send('faceMaps'),textureSupport(body,true))
    }
    if(curves)save('Facial hair curves','Alembic strands and skin bindings in the current pose · ZIP','Waypoints',send('faceCurves'))
    main.append(titleRow('Reference'))
    if(body.head)save('Editable face','Humanoit face settings and precision points','FileJson2',downloadFace)
    if(body.controls)save('Measurements','CSV with active pins, targets, fits and slider bounds','FileSpreadsheet',send('csv'))
    save('Viewport image','PNG of the current camera view','Camera',()=>ctx.capture())
    save('Character sheet','PNG with front, three-quarter, left and back views at one scale','Columns2',()=>ctx.characterSheet())
    main.append(info('Use the editable project to keep the full rig, imported sources and wardrobe settings.'))
  }
  ctx.events=()=>{
    window.addEventListener('pointerdown',e=>{if(popup&&!popup.contains(e.target))dismiss()},true)
    window.addEventListener('resize',dismiss)
    // Graph controls and dialogs handle their own keys first. Keep them out
    // of the viewport, clothing and other workspace shortcuts on window.
    document.addEventListener('keydown',e=>{
      if(!ctx.closeWizard)return
      e.stopPropagation()
      if((e.ctrlKey||e.metaKey)&&['s','o'].includes(e.key.toLowerCase()))e.preventDefault()
      if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||e.repeat||ctx.loading)return
      if($('dialog[open],.pg-floating-panel:popover-open'))return
      if(popup)dismiss()
      else ctx.closeWizard()
    })
    window.addEventListener('keydown',e=>{
      const cmd=e.ctrlKey||e.metaKey,k=e.key.toLowerCase()
      if(ctx.loading||$('dialog[open],.pg-floating-panel:popover-open')){
        if(cmd&&(k==='s'||k==='o'))e.preventDefault()
        return
      }
      if(cmd&&k===','){e.preventDefault();ctx.preferences();return}
      const editing=e.target.matches('input,textarea,select,[contenteditable]')
      if(cmd&&(k==='s'||k==='o')){
        e.preventDefault()
        if(editing)e.target.blur()
        dismiss()
        if(k==='s')ctx.files.save(e.shiftKey)
        else ctx.files.show()
        return
      }
      if(!popup&&!cmd&&ctx.dom.preview.shortcut(e))return
      if(editing&&!e.target.matches('input[type=range]'))return
      if(cmd&&(k==='z'||k==='y')){e.preventDefault();ctx.travel(e.shiftKey||k==='y'?1:-1);return}
      if(editing||cmd||e.altKey||e.repeat)return
      if(k==='escape'){
        if(popup){dismiss();return}
        if(ctx.motion.active||ctx.motion.loading){ctx.motion.cancelPreview();return}
        if(ctx.adding){ctx.adding=false;ctx.panel(true);return}
        if(ctx.dom.root.classList.contains('maximized'))ctx.maximize()
        else if(ctx.dom.root.matches('.open-gallery,.open-inspector'))ctx.drawer(null)
        else if(ctx.inspector.selection)ctx.inspector.select(null)
      }else if(k==='?')ctx.help()
    })
    window.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()})
    window.addEventListener('drop',e=>{
      if(!e.dataTransfer.files.length)return
      e.preventDefault()
      if(!ctx.closeWizard&&!$('dialog[open]'))ctx.importAny(e.dataTransfer.files[0])
    })
  }
}
