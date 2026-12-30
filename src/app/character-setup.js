import {directLibrary} from '../platform/library-cache.js'
import {web} from '../platform/host.js'
import {libraryItems} from '../../services/content-catalog.mjs'
import {characterBase,characterPackages,characterInstallSize,missingCharacter,requiredKeys,sourceManifest} from '../../services/character-catalog.mjs'
import {managed,modelRoute,packageBase,supportsPackageRoute} from '../../services/package-catalog.mjs'
import {currentCompanion,ensureCompanion,localFetch} from '../platform/companion.js'
import {attr,button,div,h,icon,info,span} from './ui.js'
import {editorFileSize} from './editor-file-size.js'
import {libraryStatus} from '../platform/content.js'
import {CompanionUpdateRequired,packageSize,transferPackage,terms} from './package-install.js'
import './editor.css'
import './packages.css'

const link=(label,href)=>attr(h('a','',label),{href,target:'_blank',rel:'noopener noreferrer'})
const character=Object.values(characterPackages)
const extras=Object.entries(managed).map(([id,item])=>({...item,id,route:modelRoute(id)}))

// The catalog orders the body before anything that needs its mesh. Never ask
// people to construct a valid combination of dependencies themselves.
let active
export function characterSetup(options={}){
  return active??=openSetup(options).finally(()=>{active=null})
}
async function openSetup({referenceOnly=false,startup=false,migration=false,addon}){
  if(!await ensureCompanion('packages',{migration}))return
  const caption=addon?managed[addon].title:'Editor files'
  const extrasOnly=referenceOnly||!!addon
  const dialog=attr(h('dialog','window package-window character-setup'),{'aria-label':caption})
  const lifetime=new AbortController()
  const progress=attr(h('progress'),{max:1,value:0,'aria-label':'Download progress'})
  const title=h('h3','','Checking installed files…')
  const status=attr(info(''),{role:'status'})
  const list=h('ul','character-options')
  const install=button('Download',run,'Download','primary')
  const cancel=button('Close',close,'','secondary')
  const recheck=button('Check again',()=>check(true),'RefreshCw','secondary')
  const notice=div('character-terms')
  let task,ready=false,coreReady=false,installed=false,queue=[],verified=[]
  progress.hidden=install.hidden=recheck.hidden=true
  dialog.append(div('modal-top',h('h2','',icon('Download'),migration?'Open older project':caption)),
    div('modal-main',title,list,notice,progress,status),div('modal-bottom',recheck,cancel,install))
  const done=new Promise(resolve=>{
    dialog.onclose=()=>{lifetime.abort();task?.abort();dialog.remove();resolve({ready,coreReady,installed,verified})}
  })
  dialog.oncancel=e=>{e.preventDefault();close()}
  dialog.onkeydown=e=>e.stopPropagation()
  document.body.append(dialog)
  dialog.showModal()
  await check()
  return done

  function close(){
    if(!task)return dialog.close()
    task.abort()
    cancel.disabled=true
    status.textContent='Cancelling…'
  }
  function render({present,installed:models},missing){
    const groups=migration?[characterPackages.dna]:extrasOnly?[]:character.filter(item=>item.outputs.some(key=>!present.includes(key)))
    verified=models
    const service=currentCompanion()?.services?.packages
    const addons=migration?[]:extras.filter(item=>{
      if(addon)return item.id===addon&&!models.includes(addon)
      return !(referenceOnly&&item.key)&&!models.includes(item.id)&&(!service||supportsPackageRoute(item.route,service))
    })
    addons.push(...missing)
    queue=[...groups,...addons]
    coreReady=migration||extrasOnly||!missingCharacter(present).length
    ready=coreReady&&!queue.length
    if(startup&&coreReady&&!ready)cancel.lastElementChild.textContent='Open editor'
    const tools=!service||service.tools===true
    const {total,needsPython}=editorFileSize(groups,addons)
    title.textContent=ready?'All files verified':total?
      'Up to '+packageSize(total)+' of editor files':'Prepare files on this computer'
    // A DNA archive can feed multiple converters. Count it once.
    let counted=0
    list.replaceChildren(...queue.map((item,index)=>{
      const cumulative=item.sources?characterInstallSize(groups.slice(0,index+1)):counted+item.bytes
      const bytes=cumulative-counted
      counted=cumulative
      return h('li','character-row',span('',item.title),span('hint',bytes?packageSize(bytes):'Local build'))
    }))
    recheck.hidden=true
    notice.replaceChildren()
    if(queue.length){
      if(migration)notice.append(h('p','hint','Companion needs the DNA package to read this older character. The original stays unchanged. Save the converted copy to reopen it without Companion.'))
      if(startup&&coreReady)notice.append(h('p','hint','The editor is ready. You can finish these optional downloads later in Settings → Integrations → Packages.'))
      if(needsPython)notice.append(h('p','hint',tools?
        'Missing Python tools download separately.':'Update Companion for automatic setup of Python.'))
      const publishers=new Map(queue.map(item=>[item.publisher,item]))
      const sources=[...publishers.values()].map(item=>terms({...item,license:item.publisher}))
      notice.append(h('p','hint','By choosing Download, you agree to the terms from ',
        sources.flatMap((source,i)=>i?[' · ',source]:[source]),'.'))
      if(groups.length)notice.append(h('p','hint',link('Package sources',sourceManifest)))
    }
    install.hidden=!queue.length
    install.disabled=false
  }
  async function showUpdate(message){
    title.textContent='Companion update required'
    list.replaceChildren()
    install.hidden=true
    recheck.hidden=false
    recheck.disabled=true
    notice.replaceChildren(info(message+' Your projects and downloads will stay on this computer.'))
    status.textContent='Checking the installer…'
    try{
      const [{commandPanel},{install:installer}]=await Promise.all([
        import('./companion-dialog.js'),currentCompanion().installer()
      ])
      if(lifetime.signal.aborted)return
      if(!installer)throw Error()
      notice.append(info('Press Ctrl+C in the terminal running Companion. Run the update command in '+installer.terminal+', then choose Check again.'),
        commandPanel(installer,{update:true}))
      status.textContent=''
      notice.querySelector('button').focus()
    }catch{
      status.textContent='Could not load the update command. Save your work and reload the editor to try again.'
    }finally{recheck.disabled=false}
  }
  async function check(reconnect=false){
    if(task)return
    coreReady=ready=false
    cancel.lastElementChild.textContent='Close'
    recheck.disabled=install.disabled=true
    try{
      if(reconnect){
        // A restart can invalidate a temporary grant even while cached as connected.
        await currentCompanion()?.checkNative(lifetime.signal,['packages'])
        if(!await ensureCompanion('packages',{signal:lifetime.signal}))throw Error('Reconnect Companion and try again.')
      }
      // An optional model needs the package inventory, not the character rig.
      if(addon&&web&&!supportsPackageRoute(modelRoute(addon),currentCompanion()?.services.packages))
        return await showUpdate('Update Companion to install “'+managed[addon].title+'”.')
      const result=await localFetch('packages',addon?packageBase:characterBase,{cache:'no-store',signal:lifetime.signal},{interactive:false})
      if(!result.ok||!result.headers.get('content-type')?.includes('application/json'))throw Error('Update the local service to prepare editor files.')
      const data=await result.json()
      if(!Array.isArray(data.installed)||!Array.isArray(data.present))throw Error('Update Companion to prepare editor files.')
      const missing=[]
      let warning=''
      if(!migration&&!directLibrary&&!extrasOnly)for(const item of libraryItems){
        if(!item.starter)continue
        try{
          const state=await libraryStatus(item,lifetime.signal)
          if(state==='missing')missing.push(item)
          if(state==='upgrade')warning='Update Companion for optional Humanoit downloads.'
          if(state==='offline')warning='Reconnect Companion to check optional downloads.'
        }catch{warning='Could not check optional content. Try again in Packages.'}
      }
      if(lifetime.signal.aborted)return
      render(data,missing)
      status.textContent=warning
      return true
    }catch(error){
      if(lifetime.signal.aborted)return
      title.textContent='Could not check the local installation'
      status.textContent=error.message
      recheck.hidden=false
    }finally{recheck.disabled=false}
  }
  async function run(){
    if(task||install.disabled||!queue.length)return
    task=new AbortController()
    recheck.disabled=install.disabled=true
    cancel.lastElementChild.textContent='Cancel'
    progress.hidden=false
    progress.value=0
    let message='',update=false
    try{
      for(const [index,item] of queue.entries()){
        task.signal.throwIfAborted()
        const prefix=(index+1)+' / '+queue.length+' · '+item.title
        const row=list.children[index]
        row.classList.add('active')
        row.scrollIntoView({block:'nearest'})
        status.textContent=prefix
        let stage=''
        try{
          await transferPackage(item,item.route,task.signal,(bytes=0,label)=>{
            if(label)stage=label
            progress.value=(index+(item.bytes?Math.min(.95,bytes/item.bytes):0))/queue.length
            status.textContent=prefix+' · '+(bytes>0&&bytes<item.bytes?Math.floor(100*bytes/item.bytes)+'%':stage||'Verifying…')
          })
        }catch(error){
          // Only independent extras may fail without stopping the queue.
          // Recheck the store at the end before offering to open the editor.
          if(migration||task.signal.aborted||item.outputs?.some(key=>requiredKeys.includes(key)))throw error
          message||=item.title+' · '+error.message
          row.classList.remove('active')
          row.lastElementChild.textContent='Failed'
          continue
        }
        installed=true
        row.classList.remove('active')
        row.lastElementChild.textContent='Verified'
        progress.value=(index+1)/queue.length
      }
      status.textContent='Verifying all files…'
    }catch(error){
      update=!task.signal.aborted&&error instanceof CompanionUpdateRequired
      message=task.signal.aborted?'Cancelled. Download again to resume.':error.message
    }finally{
      task=null
      progress.hidden=true
      cancel.disabled=false
      cancel.lastElementChild.textContent='Close'
      if(migration&&installed&&!message){ready=true;dialog.close()}
      else if(update)await showUpdate(message)
      else if(await check()){
        status.textContent=ready?'':message||'Some files still need preparation.'
        if(ready)dialog.close()
      }
    }
  }
}
