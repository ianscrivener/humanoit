import {startUsage} from './platform/web/usage.js'

// Load the character before evaluating workspace modules that depend on it.
const entries={
  editor:async (choice,previousEntry)=>(await import('./app/editor.js')).start(choice,previousEntry),
  body:()=>import('./main.js'),
  lab:()=>import('./lab.js'),
  face:()=>import('./precision/studio.js')
}
async function start(){
  const entry=document.querySelector('#app[data-entry]').dataset.entry
  if(entry==='editor'){
    const {initLocale}=await import('./app/i18n/editor-locale.js')
    await initLocale()
  }
  const web=import.meta.env.MODE==='web'
  const editorReady=web&&entry==='editor'?startUsage():undefined
  if(web&&entry==='editor'){
    await import('./platform/web/companion.js')
    const {openProjectStore}=await import('./platform/web/project-store.js')
    await openProjectStore()
  }
  let choice,previousEntry
  if(entry==='editor'){
    // Existing preset, project and automation links still open directly.
    const home=location.pathname.endsWith('/')||location.pathname.endsWith('/index.html')
    const url=new URL(location.href)
    const coffee=url.searchParams.get('coffee')
    const returned=coffee==='thanks'||coffee==='cancelled'
    if(returned){
      url.searchParams.delete('coffee')
      url.searchParams.delete('tier')
      url.pathname='/'
      history.replaceState(history.state,'',url)
    }
    if(returned||home&&!location.search){
      const {welcome}=await import('./app/welcome.js')
      choice=await welcome(coffee==='thanks')
    }
    // Reload during engine startup must still point to the selected file.
    // Never serialize an external file or a thumbnail into history.
    const workspace=choice?.file?{file:choice.file,folderId:choice.folderId}:choice?.id?{id:choice.id}:choice?.fresh?{draft:true,fresh:true}:null
    previousEntry=history.state
    history.replaceState(workspace?{workspace}:history.state,'',(web&&!location.pathname.endsWith('/editor')?'./editor.html':'./editor')+location.search+location.hash)
  }
  if(import.meta.env.HUMANOIT_PROFILE_ONLY){
    const {prepareLocalFiles}=await import('./character/compatibility.js')
    await prepareLocalFiles()
  }
  if(web){
    const {openWebWorkspace}=await import('./platform/web/start.js')
    const {setPackageInventory}=await import('./platform/pack-reader.js')
    setPackageInventory([])
    if(!await openWebWorkspace(entry))return
  }else if(!await prepareLocalCharacter())return
  // Start low-priority preloads only once the visitor opens a workspace.
  const preload=document.getElementById('editor-preload')
  if(web&&preload)document.head.append(preload.content)
  await entries[entry](choice,previousEntry)
  if(document.documentElement.dataset.ready==='true')editorReady?.()
}

async function prepareLocalCharacter(){
  try{
    // Verify once per workspace launch, without hashing the whole pack again
    // for every worker that requests tables.
    if(import.meta.env.HUMANOIT_PROFILE_ONLY){
      const {setPackageInventory}=await import('./platform/pack-reader.js')
      setPackageInventory([])
    }else{
      const {characterBase,missingCharacter}=await import('../services/character-catalog.mjs')
      const {packageBase}=await import('../services/package-catalog.mjs')
      const [response,inventory]=await Promise.all([
        fetch(characterBase,{cache:'no-store'}),
        fetch(packageBase,{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null)
      ])
      if(Array.isArray(inventory?.present)){
        const {setPackageInventory}=await import('./platform/pack-reader.js')
        setPackageInventory(inventory.present)
      }
      // A dev server started before setup was added returns its HTML shell
      // for an unknown route. Leave its existing table reader operational.
      const legacy=response.status===404||response.headers.get('content-type')?.includes('text/html')
      if(!legacy&&(!response.ok||missingCharacter((await response.json()).present).length))
        throw Error('Local character files need preparation.')
    }
    await import('./epic/tables.js')
  }catch{
    const panel=document.createElement('section')
    panel.className='pack-message'
    panel.innerHTML=`<img src="./humanoit.png" alt="" width="44" height="44">
      <h1>Local character data required</h1>
      <p>This edition of Humanoit needs a licensed character pack. The pack is stored separately from the editor.</p>
      <p>Choose Set up packages to download missing character files.</p>
      <button type="button">Try again</button> <a href="./licenses/index.html">Licenses and credits</a>`
    const retry=panel.querySelector('button')
    retry.onclick=()=>location.reload()
    const setup=document.createElement('button')
    setup.type='button'
    setup.textContent='Set up packages'
    setup.onclick=async()=>{
      try{
        const {characterSetup}=await import('./app/character-setup.js')
        if((await characterSetup({startup:true}))?.coreReady)location.reload()
      }catch(error){panel.querySelectorAll('p')[1].textContent=error.message}
    }
    retry.before(setup)
    const app=document.querySelector('#app')
    app.replaceChildren(panel)
    return false
  }
  return true
}
// A missing JS chunk can reject the import before the editor's own
// error screen exists. Keep the launcher selection in history for retry.
start().catch(error=>{
  const loading=document.getElementById('loading')
  if(!loading)throw error
  console.error(error)
  const message=document.createElement('span')
  message.setAttribute('role','status')
  message.textContent='The editor could not start. Check your connection. If you run Humanoit locally, check the build for missing files.'
  const retry=document.createElement('button')
  retry.type='button'
  retry.className='primary'
  retry.textContent='Try again'
  retry.onclick=()=>location.reload()
  loading.replaceChildren(message,retry)
  retry.focus()
})
