import {savedEngine} from './studio-presets.js'

// A tab reopens its own edits independently of the wizard graph. Only an
// opaque key goes in history. Never store MCP settings or credentials here.
let database
async function access(mode,run){
  const db=await (database??=new Promise((resolve,reject)=>{
    const open=indexedDB.open('humanoit.recovery',1)
    open.onupgradeneeded=()=>open.result.createObjectStore('edits').createIndex('updated','updated')
    open.onsuccess=()=>resolve(open.result)
    open.onerror=()=>{database=null;reject(open.error)}
  }))
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('edits',mode)
    const request=run(tx.objectStore('edits'))
    tx.oncomplete=()=>resolve(request.result)
    tx.onabort=()=>reject(tx.error)
  })
}

function identity(origin,state){
  const source=origin?.file?['file',origin.folderId,origin.file]:
    origin?.id?['browser',origin.id]:['draft',state.engine,state.preset]
  return JSON.stringify([location.pathname,...source])
}
const revision=origin=>origin?.file?origin.version:origin?.id?origin.updated:undefined

export function assistantRecovery(ctx,workspace,dirty,fingerprint,same=Object.is){
  const records=new WeakMap()
  const conflicts=new WeakMap()
  let sweep=true
  function discard(origin){
    const record=records.get(origin)
    if(!record)return
    records.delete(origin)
    if(history.state?.assistantRecovery===record.key){
      const {assistantRecovery,...entry}=history.state
      try{history.replaceState(entry,'')}catch{}
    }
    if(record.ownedKey)access('readwrite',store=>store.delete(record.ownedKey)).catch(()=>{})
  }
  function changed(force=false,signature){
    const {origin,assistant}=ctx
    let record=records.get(origin)
    // Follow corrections and Undo on a protected document even if the
    // assistant disconnects. Never snapshot a slider drag or preview.
    if(!force&&!record&&!(assistant?.linked&&assistant.control))return
    signature??=fingerprint?.(ctx.s)
    if(!force&&!dirty(signature))return discard(origin)
    if(!record){
      record={}
      records.set(origin,record)
    }
    // A duplicated tab inherits history.state but shares IndexedDB with its
    // source. A resumed key is read-only. Keep it until our own write commits.
    const key=record.ownedKey??=crypto.randomUUID()
    record.key??=key
    record.signature=signature
    record.revision=revision(origin)
    record.ready=write().then(()=>true,()=>{
      if(records.get(origin)===record&&ctx.origin===origin)
        ctx.notify('Could not back up the latest changes in this browser. Save the project before refreshing.',true)
    })
    async function write(){
      // Freeze the committed edit before another command or gesture can
      // change it. IndexedDB orders transactions on the same object store.
      const state=ctx.frozen?ctx.frozen(true):ctx.snapshot(true)
      const row={updated:Date.now(),source:identity(origin,state),revision:revision(origin),state}
      if(!origin.file&&!origin.id)row.base=structuredClone(origin.state)
      await access('readwrite',store=>{
        if(sweep){
          // Closing a browser tab can leave an unreachable record behind.
          sweep=false
          const old=store.index('updated').openKeyCursor(IDBKeyRange.upperBound(Date.now()-14*86400000))
          old.onsuccess=()=>{
            const cursor=old.result
            if(!cursor)return
            if(cursor.primaryKey!==key&&cursor.primaryKey!==record.key)store.delete(cursor.primaryKey)
            cursor.continue()
          }
        }
        return store.put(row,key)
      })
      if(records.get(origin)!==record)return
      if(ctx.origin!==origin){record.key=key;return}
      if(history.state?.assistantRecovery!==key||!origin.file&&!origin.id&&history.state.workspace?.preset!==state.preset){
        const entry={...history.state,workspace:workspace(),assistantRecovery:key}
        if(entry.presetPreview&&entry.presetPreview.key!==state.preset)delete entry.presetPreview
        history.replaceState(entry,'')
      }
      record.key=key
    }
  }
  async function read(origin,state){
    const key=history.state?.assistantRecovery
    if(!key)return
    const row=await access('readonly',store=>store.get(key))
    if(row){
      savedEngine(row.state)
      if(row.base)savedEngine(row.base)
    }
    if(!row||row.source!==identity(origin,state))throw Error('Recovery does not match this project.')
    return {...row,key,conflict:row.revision!==revision(origin)}
  }
  // Existing edit commands also await flush, which intentionally only warns
  // on failure. A queued save may only acknowledge a committed transaction.
  async function ensure(signature){
    const {origin}=ctx
    let record=records.get(origin)
    if(!record?.ready||!same(record.signature,signature)||record.revision!==revision(origin)){
      changed(true,signature)
      record=records.get(origin)
    }
    const {ready}=record
    if(!await ready||records.get(origin)!==record||record.ready!==ready||
      ctx.origin!==origin||record.revision!==revision(origin)||history.state?.assistantRecovery!==record.key){
      if(record.ready===ready)record.ready=null
      throw Error('Could not verify browser recovery.')
    }
  }
  return {changed,discard,read,ensure,
    get key(){return records.get(ctx.origin)?.key??conflicts.get(ctx.origin)?.key},
    get copy(){return conflicts.get(ctx.origin)?.state},
    keepCopy(key,state){conflicts.set(ctx.origin,{key,state})},
    resume(key){records.set(ctx.origin,{key})},
    flush:()=>records.get(ctx.origin)?.ready
  }
}
