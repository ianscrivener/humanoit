// Imports a .mhpkg file as a new project and says what was not carried over.
// The package is read in a Worker, the project is put together on the page. The
// clothing is added to the open character, and can be skipped.
import {attr,div,h,info,note,button} from './ui.js'
import {packageSizeRefusal} from '../metahuman/package.js'
import {mapSlots} from '../metahuman/read.js'

const unreadable='Could not read this package. Close other projects and try again.'
const changed='The open project changed. Import the file again.'

const runtime={
  createWorker:()=>new Worker(new URL('../metahuman/worker.js',import.meta.url),{type:'module',name:'MetaHuman import'}),
  body:async()=>(await (await import('./runtime.js')).engineFor('epic')).root,
  build:async(...args)=>(await import('../metahuman/project.js')).buildMetaHumanProject(...args),
  save:async(...args)=>(await import('./storage.js')).saveAsset(...args),
  prepareMigration:async(...args)=>(await import('../character/project-migration.js')).prepareMigration(...args),
  migrate:async(...args)=>(await import('../character/migrate-paint.js')).migrateTextureMaps(...args),
  addClothing:async(...args)=>(await import('./metahuman-clothing.js')).addMetaHumanClothing(...args)
}

function readInWorker(request,{signal,onProgress,createWorker}){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const worker=createWorker()
    const end=(settle,value)=>{
      signal.removeEventListener('abort',abort)
      worker.terminate()
      settle(value)
    }
    const abort=()=>end(reject,signal.reason)
    signal.addEventListener('abort',abort)
    worker.onmessage=({data})=>{
      if(data.progress!==undefined)onProgress?.(data.progress)
      else if(data.error!==undefined)end(reject,Object.assign(Error(data.error),{code:data.code}))
      else end(resolve,data)
    }
    worker.onerror=worker.onmessageerror=event=>{
      event?.preventDefault?.()
      end(reject,Error(unreadable))
    }
    worker.postMessage(request)
  })
}

// The maps could not be moved to this body. The import continues without them.
function dropMaps({state,report},reason){
  for(const slot of Object.values(mapSlots))delete state.attachments[slot]
  state.look.textureOverrides=false
  delete state.look.mapFaceDetail
  delete state.look.textureDirectX
  // A replaced row of a map would still say that the other version is used.
  for(const row of report.rows)if(Object.hasOwn(mapSlots,row.part)&&row.use!=='not-applied'){
    row.use='not-applied'
    row.reason=reason
    delete row.deviation
  }
}

// Returns {state, report} of a new project and leaves the open one alone.
export async function prepareMetaHumanProject(file,{signal=new AbortController().signal,onProgress,onLayout,deps}={}){
  const refused=packageSizeRefusal(file.size)
  if(refused)throw Error(refused)
  const tools={...runtime,...deps}
  const read=await readInWorker({file},{signal,onProgress,createWorker:tools.createWorker})
  signal.throwIfAborted()
  // A package which cannot be assembled stops before the character is needed.
  const body=read.result.cannotAssemble?undefined:await tools.body()
  signal.throwIfAborted()
  const save=async(...args)=>{
    signal.throwIfAborted()
    return tools.save(...args)
  }
  // A native body has its own map layout, so the maps are moved before the
  // project opens. The originals, which have no format, stay in memory and
  // never reach the store.
  const held=new Map()
  const hold=async(bytes,name,meta)=>{
    if(meta.format)return save(bytes,name,meta)
    const id='held:'+held.size
    held.set(id,bytes)
    return {id,name,...meta}
  }
  let built
  try{built=await tools.build(read,{body,save:body?.nativeOnly?hold:save})}
  catch(e){
    signal.throwIfAborted()
    throw e
  }
  signal.throwIfAborted()
  if(body?.nativeOnly&&Object.values(mapSlots).some(slot=>built.state.attachments[slot])){
    onLayout?.()
    let failed='The map layout was not loaded.'
    try{
      await tools.prepareMigration(built.state,{},true)
      signal.throwIfAborted()
      failed='The map could not be converted.'
      // The face covers fewer texels of the new chart, so a small map would lose
      // fine folds.
      await tools.migrate(body,built.state,id=>held.get(id),save,{fill:true,least:4096})
    }catch{
      // A declined layout is an AbortError too, so only the own signal tells a
      // cancelled import apart.
      signal.throwIfAborted()
      dropMaps(built,failed)
    }
    signal.throwIfAborted()
  }
  return {...built,garments:read.result.garmentItems??[]}
}

// The name of an item as people read it: 'WI_SportOutfit_Top' is
// 'Sport outfit · top'.
export function clothingName(source){
  const words=source.slice(source.lastIndexOf('.')+1).replace(/^WI_/,'').split('_')
    .map(word=>word.replace(/([a-z0-9])(?=[A-Z])/g,'$1 ')).join(' · ').toLowerCase()
  return words.charAt(0).toUpperCase()+words.slice(1)
}

// The rows of the clothing take the place of those which the reading of the
// character gave about it. used: entries of the package which were read since.
function withClothing(report,items,{rows,used}){
  const read=new Set(used)
  const gone=row=>items.some(({slot,item})=>row.part===slot&&row.source===item.slice(0,300))||
    row.source==='package'&&read.has(row.part)||row.part==='packaged clothing'
  return {...report,rows:[...report.rows.filter(row=>!gone(row)),...rows]}
}

// Parts of the report which have a plainer name.
const partNames={'face state':'Face','body state':'Body',Basecolor:'Face color map',Normal:'Face normal map',
  Body_Basecolor:'Body color map',Body_Normal:'Body normal map'}
const headings={applied:'Carried over',replaced:'Replaced or recalculated','not-applied':'Not carried over'}

// The names come from the file and are inserted as text only.
function showSummary(modal,report){
  const {main,close}=modal('MetaHuman imported')
  main.style.overflowWrap='anywhere'
  main.append(note('Mouth and skin materials, hair, brows and lashes are not part of this import.'))
  for(const [use,heading] of Object.entries(headings)){
    // Parts with the same explanation share one line.
    const groups=new Map()
    for(const row of report.rows){
      if(row.use!==use||row.read==='absent')continue
      const why=[row.reason,row.deviation].filter(Boolean).join(' ')
      if(!groups.has(why))groups.set(why,new Set())
      groups.get(why).add(partNames[row.part]??row.part)
    }
    if(groups.size)main.append(h('h4','',heading),
      ...Array.from(groups,([why,parts])=>h('p','',[...parts].join(', ')+(why?': '+why:''))))
  }
  main.append(div('modal-bottom',button('Close',close,'','secondary')))
}

function showFailure(modal,error){
  const {main,close}=modal('Import failed')
  main.style.overflowWrap='anywhere'
  main.append(note(error.message),div('modal-bottom',button('Close',close,'','secondary')))
}

// Returns true when the character is open as a new project. options are those
// of prepareMetaHumanProject.
export async function importMetaHuman(ctx,modal,file,options={}){
  const refused=packageSizeRefusal(file.size)
  if(refused){
    ctx.notify(refused,true)
    return false
  }
  if(ctx.loading)return false
  if(ctx.importingMetaHuman){
    // After Cancel a move of the maps still runs to its end.
    if(ctx.importingMetaHuman.signal.aborted)ctx.notify('The previous import is still stopping. Try again in a moment.')
    return false
  }
  if(ctx.hairPreview){
    ctx.notify('Apply or leave the hairstyle preview before importing a character.')
    return false
  }
  const start=ctx.s,control=new AbortController()
  // Closing the window cancels the reading, or skips the clothing. The opening
  // and the adding of the clothing cannot be stopped.
  let stop=control
  const abort=()=>stop?.abort()
  const {main,dialog,close}=modal('Import MetaHuman',{onDismiss:abort})
  // A click beside the window does not cancel the import.
  dialog.setAttribute('aria-busy','true')
  dialog.addEventListener('cancel',e=>{
    if(stop)abort()
    else e.preventDefault()
  })
  dialog.addEventListener('close',abort)
  const status=attr(info('Reading the package…'),{role:'status','aria-live':'polite'})
  const cancel=button('Cancel',close,'','secondary')
  main.append(info(file.name),status,div('modal-bottom',cancel))
  const sameProject=()=>{if(ctx.s!==start)throw Error(changed)}
  const x=dialog.querySelector('.modal-top button')
  const stopWith=controller=>{
    stop=controller
    cancel.disabled=!controller
    if(x)x.disabled=!controller
  }
  ctx.importingMetaHuman=control
  try{
    let {state,report,garments}=await prepareMetaHumanProject(file,{...options,signal:control.signal,
      onProgress:n=>{if(n)status.textContent='Preparing map '+n+'…'},
      onLayout:()=>{status.textContent='The map layout is needed. Companion may ask for it under the title “Open older project”.'}})
    control.signal.throwIfAborted()
    sameProject()
    if(ctx.loading)throw Error('Another task is running. Import the file again.')
    stopWith(null)
    status.textContent='Opening the character…'
    // The task reports its own errors, so they are kept for the window here.
    let failure
    const opened=await ctx.task('Opening the character…',async()=>{
      try{
        sameProject()
        return await ctx.replace(state,{newProject:true,tab:'Body',sub:'Params'})
      }catch(e){failure=e}
    })
    if(failure)throw failure
    if(opened&&garments.length){
      const skip=new AbortController(),tools={...runtime,...options.deps}
      stopWith(skip)
      cancel.textContent='Skip clothing'
      // A second Worker reads the same file again. The character stays open
      // whatever happens to its clothing.
      const read=onProgress=>readInWorker({file,garments},{signal:skip.signal,onProgress,createWorker:tools.createWorker})
      let made
      try{
        made=await tools.addClothing(ctx,garments,{read,signal:skip.signal,deps:options.deps?.clothing,start:ctx.s,
          onProgress:text=>{status.textContent=text},onApply:()=>stopWith(null)})
      }catch(e){
        console.error(e)
        made={used:[],rows:garments.map(({item})=>({part:clothingName(item),read:'unread',use:'not-applied',
          reason:('The garment could not be worn: '+e.message).slice(0,300)}))}
      }
      report=withClothing(report,garments,made)
      stop=null
    }
    close()
    // The user declined to leave the open project.
    if(!opened)return false
    ctx.drawer(null)
    showSummary(modal,report)
    return true
  }catch(e){
    // The dialog is gone after Cancel.
    if(control.signal.aborted)return false
    stop=null
    close()
    showFailure(modal,e)
    return false
  }finally{ctx.importingMetaHuman=false}
}
