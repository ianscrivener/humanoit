// Normal compression is superseded by a newer edit. At the maximum delay
// freeze one requested snapshot and let new requests start the next batch.
export function projectAutosave(ctx,store,recovery,fingerprint,pack,commit,same=Object.is){
  let pending,sealed,timer,running=false
  const last=new WeakMap(),failures=new WeakMap()
  function cancel(){
    clearTimeout(timer)
    pending?.abort.abort()
    sealed?.abort.abort()
    pending=sealed=null
  }
  function completed(origin){
    cancel()
    failures.delete(origin)
    last.set(origin,Date.now())
  }
  function valid({origin,file,version,folderId,signal}){
    return ctx.origin===origin&&origin.file===file&&origin.version===version&&origin.folderId===folderId&&
      store()?.id===folderId&&store()?.connected!==false&&!signal.aborted&&
      ctx.assistant?.linked&&ctx.assistant.control&&ctx.assistant.files
  }
  function busy(){
    return !ctx.assistant.paired||document.activeElement?.matches?.('.project-name')||
      ctx.loading||ctx.hairPreview||ctx.comparing||ctx.pending||ctx.clothing?.baking||
      ctx.clothing?.hasDraft()||document.querySelector('dialog[open]:not(.hw-root)')
  }
  async function queueSave(signal){
    const {origin}=ctx,{file,version,folderId}=origin
    const abort=new AbortController()
    const ticket={origin,file,version,folderId,abort,signal:AbortSignal.any([signal,abort.signal])}
    if(!file?.endsWith('.humanoit')||!version||!valid(ticket)||busy())throw Error('Invalid working file.')
    if(failures.has(origin))throw failures.get(origin)
    ticket.signature=fingerprint(ctx.s)
    await recovery.ensure(ticket.signature)
    if(!valid(ticket)||busy())throw Error('Working file changed.')
    const now=Date.now()
    ticket.first=pending!==sealed&&pending?.origin===origin?pending.first:now
    ticket.due=Math.min(ticket.first+20000,Math.max(now+3000,(last.get(origin)??-Infinity)+10000))
    if(pending!==sealed)pending?.abort.abort()
    pending=ticket
    schedule()
    return 'queued'
  }
  function schedule(){
    clearTimeout(timer)
    if(pending&&!running)timer=setTimeout(run,Math.max(0,pending.due-Date.now()))
  }
  async function run(){
    const ticket=pending
    if(!ticket)return
    running=true
    try{
      if(!valid(ticket))return cancel()
      if(busy()){ticket.due=Date.now()+500;return}
      if(!same(ticket.signature,fingerprint(ctx.s)))return cancel()
      if(Date.now()>=ticket.first+20000)sealed=ticket
      const snapshot=ctx.snapshot(true)
      const bytes=await pack(snapshot)
      if(pending!==ticket&&sealed!==ticket)return
      if(!valid(ticket)||!valid(pending)||pending.origin!==ticket.origin)return cancel()
      if(busy()){pending.due=Date.now()+500;return}
      // A later acknowledged edit has its own recovery record. Never commit
      // across an unrelated change (e.g. Undo with no corresponding request).
      if(!same(pending.signature,fingerprint(ctx.s)))return cancel()
      await commit(ticket,snapshot,bytes)
      if(pending===ticket)completed(ticket.origin)
      else if(sealed===ticket&&pending){
        // The older snapshot advanced the disk version. Preserve the next
        // batch and enforce cooldown from the actual completion time.
        const now=Date.now()
        last.set(ticket.origin,now)
        pending.version=ticket.origin.version
        pending.due=Math.min(pending.first+20000,Math.max(pending.due,now+10000))
      }
    }catch(error){
      if(pending===ticket||sealed===ticket){
        cancel()
        failures.set(ticket.origin,error)
        ctx.notify('Autosave failed. Check the working file and save before refreshing.',true)
      }
    }finally{
      sealed=null
      running=false
      schedule()
    }
  }
  return {queueSave,cancel,completed}
}
