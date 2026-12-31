import {translate} from './i18n/engine.js'
import {directLibrary,readLibraryObject} from '../platform/library-cache.js'
import {attr,button,choose,div,h,icon,info,pressed,span,titleRow,toggle,tool} from './ui.js'
import {stateFor} from './runtime.js'
import {captureFace,useFace,sameFace,presetCards,selectedFace,setFaceIdentity} from './face-recipe.js'
import {faceCards} from '../head/catalog.js'
import {activePipeline} from '../studio/preview-pipelines.js'
import {checkedFace,checkedRecipe,listFaces,saveFace,removeFace,readProject,projectTypes} from './storage.js'
import {facePackages,localFacePackages,faceRecipe,installed,readLibraryFile} from '../content/character-library.js'
import {createPortraitSampler} from './auto-align/portrait-sampler.js'
import {cameraDefaults} from './reference-data.js'
import {hasRegions} from '../head/regions.js'
import {prepareEyeSurfaces} from '../portrait/eye-accessories.js'
import {prepareLookEyes} from '../portrait/eye-atlas.js'
import {prepareMakeup} from '../portrait/makeup-material.js'
import './face-library.css'

// Use an independent neutral portrait. The viewport might be showing the
// back of the head, a motion frame, a reference overlay or a wireframe.
async function portrait(ctx,recipe){
  const size=224,s=ctx.snapshot()
  useFace(s,recipe,true)
  s.head.expression={};s.head.rawExpression={}
  if(s.head.teeth)delete s.head.teeth.jawOpen
  s.pose='a';s.angles={};s.translations={};s.poseOffsets=null
  const l=s.look
  Object.assign(l,{shade:'studio',hair:'none',showHair:false,clothing:false})
  delete l.groom
  const height=l.animeFace&&activePipeline(l).id==='anime' ? .314 : .234
  s.attachments={faceReferenceFront:{height,x:0,y:.005,rotation:0,camera:{...cameraDefaults,pivot:0}}}
  if(hasRegions(s.head))await ctx.body.head.enableCreator()
  await Promise.all([prepareEyeSurfaces(l),prepareLookEyes(l),prepareMakeup(l.creatorMakeup)])
  const sampler=await createPortraitSampler(ctx,s,{photo:{width:size,height:size,ratio:1}})
  try{
    const {data}=await sampler.render()
    const canvas=Object.assign(h('canvas'),{width:size,height:size})
    const g=canvas.getContext('2d')
    g.putImageData(new ImageData(data,size,size),0,0)
    g.globalCompositeOperation='destination-over'
    g.fillStyle='#3b3938';g.fillRect(0,0,size,size)
    return canvas.toDataURL('image/jpeg',.9)
  }finally{sampler.dispose()}
}

// Starter and downloadable faces use finished portraits from the web build.
// Only saving a personal or project face should render the character.
const faceThumb=id=>'./thumbs/faces/'+id+'.webp'
const recipes=new Map()
export function resolveFace(item){
  if(!recipes.has(item.revision))recipes.set(item.revision,packageFace(item).catch(error=>{
    recipes.delete(item.revision)
    throw error
  }))
  return recipes.get(item.revision)
}
async function packageFace(item){
  const bytes=await readLibraryFile(item.keys[0])
  const {thumb,...data}=faceRecipe(item,bytes)
  const recipe=checkedRecipe({...data,recommendedFill:item.recommendedFill})
  return {name:item.title,packageId:item.id,thumb:thumb??faceThumb(item.id),...recipe}
}

export function faceLibrary(ctx){
  const list=div('saved-face-grid')
  const rows=ctx.s.faceLibrary||[]
  // Use the same starter appearance that supplies the Neutral portrait.
  const defaults=stateFor('asian','epic')
  const builtins=Object.entries(faceCards).map(([id,face])=>{
    const s={...defaults,look:{...defaults.look}}
    setFaceIdentity(s,id)
    return {...captureFace(s),name:face.label,thumb:faceThumb(id)}
  })
  const light=toggle('Include saved lighting',!!ctx.faceLight,v=>{ctx.faceLight=v;ctx.refresh()})
  function projectEdit(items){
    if(items.length>64)throw Error('This project already has 64 faces. Save a face to My library or remove an unused one.')
    ctx.edit(s=>{s.faceLibrary=items},'commit',{panel:true,scene:false})
  }
  async function put(row,inProject){
    if(inProject){
      const next=rows.filter(x=>x.id!==row.id)
      projectEdit([row,...next])
    }else{
      await saveFace(row)
      if(list.isConnected)ctx.panel(true)
    }
    ctx.notify(inProject?'Added '+row.name+' · Save the project to keep it.':'Saved '+row.name+' to My library.')
  }
  function nameFace(source,initial,existing,local=false){
    const destination=choose('Save to',[['library','My library','Library'],['project','This project','Folder']],
      local?'project':'library',id=>{
        local=id==='project'
        for(const btn of destination.children)pressed(btn,btn.dataset.id===id)
      })
    const {main,close}=ctx.modal(existing?'Rename face':'Save face')
    const input=attr(h('input','hair-name'),{'aria-label':'Face name',maxlength:64})
    input.value=initial.slice(0,64)
    const save=button(existing?'Rename':'Save face',async()=>{
      const name=input.value.trim()
      if(!name)return input.focus()
      close()
      try{
        if(existing)return await put({...existing,name},local)
        const recipe=captureFace(source)
        const thumb=await ctx.task('Rendering face portrait…',()=>portrait(ctx,recipe))
        if(!thumb||!list.isConnected)return
        await put(checkedFace({id:crypto.randomUUID(),name,thumb,...recipe}),local)
      }catch(e){ctx.error(e)}
    },'Save','primary')
    input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();save.click()}}
    main.append(input,existing?info(local?'This project only.':'All projects in this browser.'):destination,
      div('modal-bottom',button('Cancel',close,'','secondary'),save))
    input.select()
  }
  function apply(row){
    const state=ctx.s
    if(!row.download&&sameFace(state,row,ctx.faceLight)&&(!row.recommendedFill||activePipeline(state.look).id===row.recommendedFill))return
    return ctx.task('Applying '+row.name+'…',async()=>{
      if(row.download){
        const ready=await resolveFace(row.download)
        if(state!==ctx.s||!list.isConnected)return
        Object.assign(row,ready)
        delete row.download
      }
      const s=ctx.snapshot()
      useFace(s,row,ctx.faceLight)
      await ctx.replace(s,{fit:false,keep:true})
    })
  }
  function update(row,local,scope){
    const {main,close}=ctx.modal('Update face preset')
    const save=button('Update preset',async()=>{
      close()
      try{
        const recipe=captureFace(ctx.s)
        const thumb=await ctx.task('Rendering face portrait…',()=>portrait(ctx,recipe))
        if(thumb&&list.isConnected)await put(checkedFace({...row,thumb,...recipe}),local)
      }catch(e){ctx.error(e)}
    },'Save','primary')
    main.append(info('Replace “'+row.name+'” in '+scope+' with the current face?'),
      div('modal-bottom',button('Cancel',close,'','secondary'),save))
  }
  function actions(row,local,paired){
    const scope=local?'this project':'My library'
    const suffix=paired?' · '+scope:''
    return [
      ...(!paired?[[local?'Copy to My library':'Copy to this project','Copy',async()=>{
        try{await put({...row,id:crypto.randomUUID()},!local)}catch(e){ctx.error(e)}
      }]]:[]),
      ['Update from current face'+suffix,'Save',()=>update(row,local,scope)],
      ['Rename face'+suffix,'FileText',()=>nameFace(null,row.name,row,local)],
      ['Remove face'+suffix,'Trash2',async()=>{
        if(!window.confirm(translate('Remove “'+row.name+'” from '+scope+'? The active face and saved copies will stay unchanged.')))return
        try{
          if(local)projectEdit(rows.filter(x=>x.id!==row.id))
          else{await removeFace(row.id);if(list.isConnected)ctx.panel(true)}
        }catch(e){ctx.error(e)}
      }]
    ]
  }
  let cards=[]
  function tile({row,project,personal}){
    const pick=attr(button('',()=>apply(row),'','saved-face-pick',row.name),{'aria-label':'Use face · '+row.name})
    if(row.thumb)pick.append(attr(h('img'),{alt:'',src:row.thumb,draggable:false}))
    else if(row.download)pick.append(span('library-face-icon',icon('ScanFace',30)))
    pick.append(span('',row.name))
    if(!project&&!personal)return div('saved-face',pick)
    const menu=tool('Ellipsis','Face options · '+row.name,()=>ctx.showMenu(menu,[
      ...(personal?actions(personal,false,!!project):[]),
      ...(personal&&project?[null]:[]),
      ...(project?actions(project,true,!!personal):[])
    ]),'saved-face-more')
    return div('saved-face',pick,menu)
  }
  const refresh=()=>{
    if(ctx.pending)return
    const selected=selectedFace(ctx.s,cards,ctx.faceLight)
    for(const [i,button] of list.querySelectorAll('.saved-face-pick').entries())pressed(button,i===selected)
  }
  let personal=[]
  const packages=[],offers=div('stack')
  function fill(){
    cards=presetCards([...builtins,...packages],rows,personal)
    list.replaceChildren(...cards.map(tile))
    light.hidden=!rows.length&&!personal.length&&!packages.length
    refresh()
  }
  fill()
  listFaces().then(items=>{if(list.isConnected){personal=items;fill()}}).catch(e=>ctx.error(e))
  for(const item of [...facePackages,...localFacePackages])(async()=>{
    if(directLibrary&&item.distributable&&!recipes.has(item.revision)){
      const row={name:item.title,download:item,thumb:item.preview?null:faceThumb(item.id)}
      packages.push(row)
      fill()
      if(item.preview){
        const bytes=await readLibraryObject(item.preview,'').catch(()=>null)
        if(bytes&&list.isConnected&&row.download){
          row.thumb='data:image/jpeg;base64,'+btoa(String.fromCharCode(...new Uint8Array(bytes)))
          fill()
        }
      }
      return
    }
    if(!await installed(item)){
      recipes.delete(item.revision)
      if(item.distributable&&list.isConnected)offers.append(button(item.title+' · Packages',()=>ctx.preferences('packages'),'Download','secondary fill'))
      return
    }
    if(!list.isConnected)return
    const row=await resolveFace(item)
    if(!list.isConnected)return
    packages.push(row)
    fill()
  })().catch(e=>{if(list.isConnected)ctx.error(e)})
  ctx.watch(refresh)
  const file=attr(h('input'),{type:'file',accept:projectTypes,'aria-label':'Face source project'})
  file.hidden=true
  file.onchange=async()=>{
    const chosen=file.files?.[0]
    file.value=''
    if(!chosen)return
    const source=await ctx.task('Reading face…',async()=>{
      const s=await readProject(new Uint8Array(await chosen.arrayBuffer()),ctx.library,{faceOnly:true})
      captureFace(s)
      return s
    })
    if(source&&list.isConnected)nameFace(source,chosen.name.replace(/\.(humanoit|ultrahuman|forma)$/i,''))
  }
  const tools=div('saved-face-actions',
    button('Import face',()=>file.click(),'FileUp','link','Copy the active face from another Humanoit project'),
    button('Save current',()=>nameFace(ctx.s,ctx.s.name),'Plus','secondary','Save the current face to this collection'))
  return div('pad stack saved-faces',titleRow('Face presets',tools),list,offers,light,file)
}
