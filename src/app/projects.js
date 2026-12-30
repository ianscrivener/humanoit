import {launcher,saveAs,unsavedChanges} from './nixie/project-dialogs.js'
import {bundle,readProject,needsPrivateCopy,listProjects,rememberSavedProject,normalizeProject,saveOutfit,forkProjectHistory} from './storage.js'
import {savedEngine} from './studio-presets.js'
import {engineFor,openPreset} from './runtime.js'
import {resetPoint} from './reset.js'
import {thumbnail} from './photo.js'
import {projectStore,recordVisit} from './project-catalog.js'
import {projectAutosave} from './project-autosave.js'
import {assistantRecovery} from './assistant-recovery.js'
import {freeze,sameValue} from './snapshots.js'
import {readTabWorkspace,rememberTabWorkspace} from './workspace-identity.js'

export function previousWorkspace(){
  return readTabWorkspace(history.state)
}
function select(value,recoveryKey){
  rememberTabWorkspace(value)
  const entry=value?{workspace:value}:null
  if(entry&&!value.closed&&history.state?.wizardOpen)entry.wizardOpen=true
  if(entry&&recoveryKey)entry.assistantRecovery=recoveryKey
  history.replaceState(entry,'')
}

export async function readWorkspaceProject(file,library,folderId=projectStore.id){
  const folder=projectStore.folder
  const {bytes,version,updated}=await projectStore.read(file,folderId)
  const state=await readProject(bytes,library)
  if(needsPrivateCopy(state)){
    // Detach the source file and version before the editor can save anything.
    return {state,origin:{...resetPoint(state),migration:{folderId,folder,file}}}
  }
  return {state,origin:{...resetPoint(state),file,version,updated,folderId,folder}}
}

// Compare at project transitions and committed assistant edits. Solver output
// is derived when targets are pinned. Camera navigation is not a character edit.
const solvedOf=state=>Object.keys(state.targets).length?undefined:state.solved
const sameDocument=(a,b)=>sameValue(a,b,'solved')&&sameValue(solvedOf(a),solvedOf(b))
export function projectWorkspace(ctx){
  const clean=new WeakMap()
  let lastDocument
  const documentSnapshot=state=>(lastDocument=freeze(state,lastDocument))
  const dirty=signature=>!!ctx.origin?.migration||clean.has(ctx.origin)&&!sameDocument(signature??ctx.s,clean.get(ctx.origin))
  const recovery=assistantRecovery(ctx,workspace,dirty,documentSnapshot,sameDocument)
  const autosave=projectAutosave(ctx,()=>projectStore,recovery,documentSnapshot,bundle,commitAuto,sameDocument)
  function mark(base=ctx.s){
    autosave.cancel()
    clean.set(ctx.origin,documentSnapshot(base))
    recovery.discard(ctx.origin)
  }
  function workspace(){
    const {file,version,updated,folderId,fresh=false}=ctx.origin
    const {engine,preset}=ctx.s
    // Only restore the generated title. A rename is an unsaved edit, and an
    // imported file's name must never be applied to a reconstructed preset.
    const name=fresh?ctx.origin.state.name:undefined
    const draft={draft:true,engine,preset,fresh,name}
    if(['footsie','face-fidelity'].includes(ctx.origin.study))draft.study=ctx.origin.study
    return file?{file,version,updated,engine,folderId}:ctx.saveId?{id:ctx.saveId}:draft
  }
  function remember(){
    recordVisit(ctx.origin)
    select(workspace(),recovery.key)
    if(ctx.saveId)rememberSavedProject(ctx.saveId)
    return ctx.assistant?.rememberProject?.()
  }

  async function advance(origin,snapshot,saved,folderId,folder,background=false){
    if(ctx.origin!==origin)throw Error('Project switched during save.')
    // The detached snapshot now belongs exclusively to the shared reset point.
    delete snapshot.viewpoint
    Object.assign(origin,{state:snapshot,id:saved.id,updated:saved.updated,file:saved.file,
      version:saved.version,folder,folderId})
    delete origin.migration
    clean.set(origin,documentSnapshot(snapshot))
    const newer=dirty()
    if(newer)recovery.changed(true)
    else recovery.discard(origin)
    await remember()
    if(newer||dirty()){
      if(background){
        await recovery.ensure(documentSnapshot(ctx.s))
        return
      }
      await recovery.flush()
      throw Error('Newer edits are still unsaved.')
    }
  }
  async function commitAuto({origin,file,version,folderId,signal},snapshot,bytes){
    // Keep the editor interactive through compression. Only the final versioned
    // disk operation needs to exclude tab changes and competing manual saves.
    let error
    const ok=await ctx.task('Autosaving project…',async()=>{
      try{
        const saved=await projectStore.save(file,bytes,version,folderId,signal)
        if(!saved.version||saved.file!==file)throw Error('Unverified autosave.')
        await advance(origin,snapshot,saved,folderId,projectStore.folder,true)
        return true
      }catch(e){error=e}
    })
    if(!ok)throw error||Error('Autosave interrupted.')
  }
  async function write(file,version,name,folderId,signal,checkpoint=false){
    // The inert editor and modal protect the snapshot through the disk write.
    const folder=projectStore.folder,origin=ctx.origin
    let error
    const ok=await ctx.task('Saving project…',async()=>{
      try{
        if(!checkpoint)autosave.cancel()
        if(projectStore.authorize)await projectStore.authorize()
        const snapshot=ctx.snapshot(true)
        const original=snapshot.hairHistoryId,originalName=snapshot.name
        const copying=original&&!version&&(ctx.origin.file||ctx.saveId||ctx.saved.some(row=>row.state.hairHistoryId===original))
        if(copying)snapshot.hairHistoryId=crypto.randomUUID()
        if(name)snapshot.name=name
        const thumb=await ctx.motion.still(()=>thumbnail(ctx))
        const bytes=await bundle(snapshot,thumb)
        signal?.throwIfAborted()
        if(ctx.origin!==origin||folderId!==projectStore.id)throw Error('Project changed during save.')
        const saved=await projectStore.save(file,bytes,version,folderId,signal)
        if(!saved.version||saved.file!==file)throw Error('Could not verify the saved file.')
        let historyError=false
        if(copying){
          if(!checkpoint&&ctx.origin===origin&&ctx.s.hairHistoryId===original)ctx.s.hairHistoryId=snapshot.hairHistoryId
          try{await forkProjectHistory(original,snapshot.hairHistoryId)}
          catch{historyError=true}
        }
        if(checkpoint){
          if(historyError)ctx.notify('Checkpoint saved. Could not copy recent hairstyles and outfits.',true)
          return true
        }
        if(name&&ctx.origin===origin&&ctx.s.name===originalName)ctx.s.name=snapshot.name
        await advance(origin,snapshot,saved,folderId,folder)
        autosave.completed(origin)
        if(ctx.motion.dynamic)ctx.motion.rememberRoutine()
        ctx.repaint();ctx.dom.library()
        ctx.notify(historyError?'Project saved. Could not copy recent hairstyles and outfits.':'Saved '+file,historyError)
        if(snapshot.hairHistoryId&&snapshot.look.clothing!==false&&snapshot.wardrobe?.items.some(i=>i.visible)){
          try{await saveOutfit(snapshot.wardrobe,thumb,snapshot.hairHistoryId)}
          catch{ctx.notify('Project saved. Could not update recent outfits.',true)}
        }
        return true
      }catch(e){error=e}
    })
    if(!ok)throw error||Error('Finish the current operation before saving.')
  }
  // MCP uses the same thumbnail, history and conflict checks as Save As.
  // Never turn a stale or missing target into an implicit overwrite.
  async function saveProject(name,signal){
    if(ctx.loading||ctx.hairPreview)throw Error('Finish the current edit before saving.')
    const {file,version,folderId}=ctx.origin
    if(name)return write(name+'.humanoit',null,name,projectStore.id,signal)
    if(!file?.endsWith('.humanoit')||!version||folderId!==projectStore.id)
      throw Error('Choose a new project name to save a copy.')
    return write(file,version,undefined,folderId,signal)
  }

  function checkpoint(name,signal){
    const {file,version,folderId}=ctx.origin
    if(ctx.loading||ctx.hairPreview||!file?.endsWith('.humanoit')||!version||folderId!==projectStore.id)
      throw Error('Choose a working project first.')
    return write(name+'.humanoit',null,name,folderId,signal,true)
  }

  async function save(asNew=false){
    if(ctx.loading)return false
    if(ctx.hairPreview){
      ctx.notify('Apply or leave the hairstyle preview before saving the project.')
      return false
    }
    const {file,version,folderId}=ctx.origin
    let message='',retry=false
    if(!asNew&&file&&folderId!==projectStore.id){
      message='This project belongs to another folder. Save a new copy here.'
    }else if(!asNew&&file?.endsWith('.humanoit')){
      try{await write(file,version,undefined,folderId);return true}
      catch(e){
        if(e.status!==409&&projectStore.connected!==false){ctx.error(e);return false}
        retry=e.status!==409
        message=e.message
      }
    }
    const name=ctx.origin.migration?ctx.s.name.slice(0,69)+' converted':
      asNew&&file?ctx.s.name.slice(0,75)+' copy':ctx.s.name
    return saveAs(name,value=>{
      const target=value+'.humanoit'
      // A permission retry may update the original file only. Save As and
      // folder changes always create a new file, even for an identical name.
      const expected=retry&&target===file&&folderId===projectStore.id?version:null
      return write(target,expected,value,projectStore.id)
    },message)
  }

  async function finishMigration(){
    const source=ctx.origin.migration
    if(!source?.file)return
    const stem=source.file.replace(/\.[^.]+$/,'').slice(0,58)
    const file=stem+' converted.humanoit'
    try{
      const snapshot=ctx.snapshot(true)
      const bytes=await bundle(snapshot)
      const saved=await projectStore.save(file,bytes,null,source.folderId)
      if(!saved.version||saved.file!==file)throw Error('Could not verify the converted copy.')
      Object.assign(ctx.origin,resetPoint(snapshot,saved),saved,{file,folderId:source.folderId,folder:source.folder})
      delete ctx.origin.migration
      ctx.notify('Opened '+file+'. The original is unchanged.')
    }catch{
      ctx.notify('Converted in memory. Use Save As to keep a new copy. The original is unchanged.',true)
    }
  }

  async function guard(){
    if(ctx.loading)return false
    if(dirty()||ctx.hairPreview){
      const choice=await unsavedChanges(ctx.s.name)
      const proceed=choice==='save'?await save():choice==='discard'
      if(!proceed)return false
    }
    // A successful document save still leaves the artist's live test open.
    return ctx.clothing.confirmReplace()
  }
  // Only one scene is live. Park the document and its own undo stack while
  // another project uses the renderer. Keep origin references shared with
  // checkpoints so a Save still advances their reset point.
  let active={},leaving=false
  const sessions=[active]
  function projects(){
    return sessions.map(session=>{
      const current=session===active
      const origin=current?ctx.origin:session.parked.origin
      return {session,current,name:current?ctx.s.name:session.parked.state.name,
        file:origin?.file,folderId:origin?.folderId,folder:origin?.folder,id:origin?.id,modified:!!session.parked?.modified}
    })
  }
  function park(){
    return {state:ctx.snapshot(true),origin:ctx.origin,modified:dirty(),
      tab:ctx.tab,sub:ctx.sub,tabs:ctx.tabs,undo:ctx.undo,redo:ctx.redo,
      collection:ctx.collection,prevCollection:ctx.prevCollection,query:ctx.query}
  }
  async function mount(next,assistantSignal){
    const {state,origin,id,tab,sub,tabs={},undo=[],redo=[],collection='studio',prevCollection='studio',query=''}=next
    Object.assign(ctx,{tabs,undo,redo,collection,prevCollection,query})
    await ctx.setup(state,{origin,id,tab,sub,fresh:next.fresh,newProject:true,keep:!!next.undo,assistantSignal})
  }
  const activate=state=>switchSession({parked:state})
  async function switchSession(session,closing=false,assistantSignal){
    assistantSignal?.throwIfAborted()
    if(session===active)return true
    const next=session.parked
    savedEngine(next.state)
    if(!closing&&ctx.hairPreview)throw Error('Apply or leave the hairstyle preview before switching projects.')
    if(!closing&&!ctx.clothing.confirmReplace())return false
    autosave.cancel()
    const current=park()
    const restoreTests=ctx.clothing.clearTests()
    try{
      await mount(next,assistantSignal)
    }catch(error){
      restoreTests()
      await mount(current,assistantSignal)
      throw error
    }
    if(closing){
      recovery.discard(current.origin)
      sessions.splice(sessions.indexOf(active),1)
    }else active.parked=current
    if(!sessions.includes(session))sessions.push(session)
    active=session
    active.parked=null
    if(!next.modified){
      await finishMigration()
      mark()
    }
    remember()
    ctx.drawer(null)
    ctx.repaint()
    if(!ctx.motion.dynamic)ctx.motion.restoreRoutine()
    return true
  }
  function switchTo(session,assistantSignal){
    if(session===active)return true
    if(!sessions.includes(session))return false
    return ctx.task('Switching project…',()=>switchSession(session,false,assistantSignal),assistantSignal)
  }
  function open(row,assistantSignal){
    const {fresh,file,id,preset,external,community,folderId=projectStore.id}=row
    const match=projects().find(p=>file&&p.file===file&&p.folderId===folderId||id&&p.id===id)
    if(match)return switchTo(match.session,assistantSignal)
    if(external)return ctx.importAny(external)
    return ctx.task(fresh?'Creating project…':'Opening '+(file||row.name)+'…',async()=>{
      if(file){
        const parked=await readWorkspaceProject(file,(await engineFor('epic')).library,folderId)
        return switchSession({parked},false,assistantSignal)
      }
      if(id){
        ctx.saved=await listProjects()
        const item=ctx.saved.find(saved=>saved.id===id)
        if(!item)throw Error('Browser save unavailable. Refresh the project list.')
        const state=normalizeProject(item.state,(await engineFor(savedEngine(item.state))).library)
        return activate({state,id})
      }
      if(community){
        const {communityCharacter}=await import('./community.js')
        const item=await communityCharacter(community)
        const state=normalizeProject(item.state,(await engineFor('epic')).library)
        return activate({state,tab:'Body',sub:'Params'})
      }
      const engine=Object.hasOwn(row,'engine')?savedEngine(row):ctx.s.engine
      const state=await openPreset(preset,engine,(await engineFor(engine)).library,{onWarning:message=>ctx.notify(message,true)})
      if(fresh){
        const used=new Set(projects().map(p=>p.name))
        state.name='Untitled'
        for(let i=2;used.has(state.name);i++)state.name='Untitled '+i
      }
      return activate({state,fresh,tab:'Body',sub:'Params'})
    },assistantSignal)
  }
  const fresh=()=>open({fresh:true})
  function show(closed=false){
    launcher({closed,open:async row=>{
      // A failed startup leaves no user document behind the recovery picker.
      const placeholder=active
      const opened=await open(row)
      if(opened&&closed&&active!==placeholder)await close(placeholder)
      return opened
    }})
  }
  async function close(session=active){
    if(ctx.loading||!sessions.includes(session))return
    if(session!==active){
      if(!session.parked.modified){
        sessions.splice(sessions.indexOf(session),1)
        ctx.repaint()
        return
      }
      if(!await switchTo(session))return
    }
    if(!await guard())return
    const index=sessions.indexOf(active)
    const neighbor=sessions[index+1]||sessions[index-1]
    if(neighbor)return ctx.task('Closing project…',()=>switchSession(neighbor,true))
    ctx.motion.stop()
    recovery.discard(ctx.origin)
    select({closed:true})
    autosave.cancel()
    leaving=true
    location.replace('./')
  }
  function forget(id){
    for(const session of sessions){
      if(session.parked?.origin.id===id)Object.assign(session.parked.origin,{id:undefined,updated:undefined})
    }
  }
  window.addEventListener('beforeunload',e=>{
    if(leaving)return
    const input=document.activeElement
    const renaming=input?.matches('.project-name')&&input.value.trim()&&input.value.trim()!==ctx.s.name
    if(dirty()||renaming||ctx.hairPreview||ctx.clothing.hasDraft()||sessions.some(s=>s.parked?.modified)){e.preventDefault();e.returnValue=true}
  })
  return {finishMigration,get folderId(){return projectStore.id},get projectsAccess(){
    if(!projectStore)return null
    const {connected,source=connected===undefined?'local':null}=projectStore
    return {source,writable:connected!==false}
  },show,close,save,saveProject,checkpoint,queueSave:autosave.queueSave,cancelAutosave:autosave.cancel,guard,fresh,mark,remember,dirty,recovery,projects,switchTo,open,activate,forget}
}
