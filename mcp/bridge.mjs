import {timingSafeEqual} from 'node:crypto'
import {WebSocketServer} from 'ws'
import {commands,endpoint,maxInput,maxOutput,port,hello,proof,reply,sign,state,editorSuspend} from '../src/automation/protocol.js'

export function editorOrigin(value){
  const url=new URL(value)
  if(url.origin!==value||!(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))
    throw Error('Use the exact HTTPS or loopback editor origin without a trailing slash.')
  return url.origin
}

// Closing a process suspends its link. Only an explicit editor disconnect
// revokes it. A command sent before the connection broke is never replayed.
export function createBridge(origin,defaultPort=port,discovery){
  // Discovery has a separate correlation ID so it never queues or replays
  // commands during reconnect. Its reply is authenticated like any other.
  let liveTools
  editorOrigin(origin)
  let listener,peer,pending,pairing,profile,suspended=false,sessionOnly=false,unavailable
  // retry: a later call can listen again from the saved record. revoked: a
  // key the editor ended, if its record could not be removed.
  let retry=false,revoked
  function close(reason='The editor disconnected. Pair again.'){
    const server=listener
    suspended=retry=false
    listener=peer=null
    liveTools=undefined
    discovery?.reset()
    for(const socket of server?.clients??[])socket.terminate()
    server?.close()
    pending?.finish(Error(reason))
    pairing?.finish(Error(reason))
  }
  function restore(store){
    profile=store
    const saved=store.load()
    if(saved&&!listener)return pair(saved.key,undefined,saved.port,true)
    if(!saved)unavailable='No saved MCP pairing for this configuration. Use the exact server path, editor URL and --profile from the editor. If they match and MCP is enabled, choose Renew pairing and copy in AI assistant settings. Use humanoit_pair only with fresh instructions.'
  }
  // Read the record again. Another process can have rotated its key.
  function recover(){
    const saved=profile?.load()
    if(!saved||saved.key===revoked)return
    pair(saved.key,undefined,saved.port,true)
    const server=listener
    return new Promise(resolve=>{
      server.once('listening',resolve)
      server.once('error',resolve)
      server.once('close',resolve)
    })
  }
  function pair(code,signal,listenPort=defaultPort,resume=false){
    if(signal?.aborted)return Promise.reject(Error('Pairing cancelled.'))
    if(suspended&&!peer)close('A new pairing replaced the suspended editor.')
    if(listener)throw Error('A session is already connected or waiting for this MCP client.')
    unavailable=undefined
    retry=false
    return new Promise((resolve,reject)=>{
      const server=listener=new WebSocketServer({
        host:'127.0.0.1',port:listenPort,path:endpoint,maxPayload:maxOutput,perMessageDeflate:false,
        verifyClient:({req})=>req.headers.origin===origin&&req.headers.host==='127.0.0.1:'+listenPort&&
          req.url===endpoint&&!server.clients.size&&!peer
      })
      suspended=resume
      const cancel=()=>close('Pairing cancelled.')
      const timer=resume?null:setTimeout(()=>close('Pairing timed out. Enable MCP in the editor and check the origin and local network permission.'),20000)
      pairing={finish(error){
        clearTimeout(timer)
        signal?.removeEventListener('abort',cancel)
        pairing=null
        if(error)reject(error)
        else resolve()
      }}
      if(resume)pairing.finish()
      let previousNonce
      server.once('close',()=>{code=null})
      server.on('error',error=>{
        if(server!==listener)return
        unavailable=error.code==='EADDRINUSE'?
          'MCP port '+listenPort+' is already in use. Use the existing assistant process or close the duplicate before restarting with the same configuration. Keep the saved pairing.':
          'Cannot start the local bridge. Check the loopback port.'
        close(unavailable)
        retry=resume&&error.code==='EADDRINUSE'
      })
      server.on('connection',socket=>{
        let expected,next,nonce,catalogId,checking=false
        // An old tab without the current proof cannot revoke the paired
        // editor, replace its secret, or occupy the listener indefinitely.
        const deadline=suspended?setTimeout(()=>socket.terminate(),10000):null
        socket.on('error',()=>socket.terminate())
        socket.on('close',status=>{
          clearTimeout(deadline)
          if(server!==listener)return
          if(socket!==peer){
            if(!suspended)close()
            return
          }
          // The browser can issue a going-away frame before pagehide,
          // or close with no status during navigation. Disable sends 1000.
          if(status===1000){
            profile?.revoke(code)
            revoked=profile?.load()?.key
            unavailable='The editor ended this pairing. Stop and wait for the user to pair again.'
            close(unavailable)
            retry=true
            return
          }
          if(![editorSuspend,1001,1005,1006].includes(status))return close()
          peer=null
          liveTools=undefined
          discovery?.reset()
          suspended=true
          if(pending?.sent)pending.finish(Error('Editor disconnected during the command. Poll current saved state before continuing.'))
        })
        socket.on('message',async(bytes,binary)=>{
          if(server!==listener||socket.readyState!==socket.OPEN)return
          try{
            if(binary||checking||(!peer&&bytes.length>4096))throw Error()
            const packet=JSON.parse(bytes.toString())
            if(peer){
              const response=reply.parse(packet)
              if(response.id===catalogId){
                catalogId=null
                liveTools=discovery.accept(response.result)
                return
              }
              if(pending?.id!==response.id)throw Error()
              if(response.progress)pending.progress(response.progress)
              else if(response.error)pending.finish(Error(response.error))
              else{
                // A version mismatch on one tool must not discard a verified
                // session. Reject the result, still enforcing the envelope and ID.
                const parsed=pending.schema.safeParse(response.result)
                if(parsed.success)pending.finish(null,parsed.data)
                else pending.finish(Error('Invalid editor result for this tool. Check editor and server versions. Inspect and poll before continuing. Do not replay the command.'))
              }
            }else if(!expected){
              checking=true
              nonce=hello.parse(packet).nonce
              if(nonce===previousNonce)throw Error()
              const signature=await sign(code,nonce,'bridge')
              expected=await sign(code,nonce,'editor')
              next=await sign(code,nonce,'wizard-reload')
              checking=false
              if(server===listener&&socket.readyState===socket.OPEN)socket.send(JSON.stringify({signature}))
            }else{
              const {signature}=proof.parse(packet)
              if(!timingSafeEqual(Buffer.from(expected),Buffer.from(signature)))throw Error()
              code=next
              sessionOnly=profile?.save(listenPort,code)===false
              previousNonce=nonce
              next=expected=null
              peer=socket
              clearTimeout(deadline)
              suspended=false
              if(discovery){
                discovery.begin()
                catalogId=crypto.randomUUID()
                socket.send(JSON.stringify({id:catalogId,name:'humanoit_editor_catalog',api:2,args:{}}))
              }
              pairing?.finish()
              pending?.send()
            }
          }catch{
            if(server!==listener)return
            if(suspended)socket.terminate()
            else close('Invalid pairing or editor response. Enable MCP again.')
          }
        })
      })
      signal?.addEventListener('abort',cancel,{once:true})
      if(signal?.aborted)cancel()
    })
  }
  function call(name,args,signal,onProgress){
    const ready=retry&&!listener?recover():undefined
    if(ready)return ready.then(()=>{
      if(!listener)throw Error(unavailable)
      return call(name,args,signal,onProgress)
    })
    // A call may arrive after the close frame but before ws reports its
    // status. Never queue edits or replay anything already sent.
    const waiting=suspended||(peer&&peer.readyState!==peer.OPEN)
    const read=name==='humanoit_inspect'||name==='humanoit_wizard_poll'
    if(waiting&&!read)throw Error('Editor is disconnected. Reopen it and poll current saved state before continuing.')
    if(!peer&&!suspended)throw Error(unavailable||(pairing?'Pairing is still in progress.':'Enable MCP in Humanoit and call humanoit_pair first.'))
    if(pending)throw Error('Wait for the previous editor command.')
    if(liveTools?!liveTools.has(name):!Object.hasOwn(commands,name))throw Error('Unknown editor command.')
    // Keep both schema checks for identical tools. A newer schema is data,
    // never executable code. The tab checks it before and after dispatch.
    const tool=liveTools?.get(name)??commands[name],id=crypto.randomUUID()
    const packet=JSON.stringify({id,name,args:tool.inputSchema.parse(args),api:2})
    if(Buffer.byteLength(packet)>maxInput)throw Error('Too many arguments. Request a smaller batch.')
    return new Promise((resolve,reject)=>{
      // Abort in-flight work without tearing down the authenticated listener.
      // The editor reconnects and inspects its state before another write.
      const interrupt=reason=>{
        if(pending.sent)peer?.terminate()
        pending.finish(Error(reason))
      }
      const cancel=()=>{
        const reason='Command cancelled. Inspect the editor before retrying.'
        if(!pending.sent)return pending.finish(Error(reason))
        if(!read)return interrupt(reason)
        // Drain a sent read before accepting another command. Its eventual
        // reply remains bound to this request, even after caller cancellation.
        onProgress=null
        reject(Error(reason))
      }
      const timeout=()=>interrupt('Command timed out. Inspect the editor before retrying.')
      let timer
      const limit=setTimeout(timeout,15*60_000)
      pending={id,schema:tool.outputSchema??state,send(){
        this.sent=true
        clearTimeout(timer)
        timer=setTimeout(timeout,tool.handler?120000:12000)
        const socket=peer
        socket.send(packet,error=>{if(error&&pending?.id===id)socket.terminate()})
      },progress(message){
        timer.refresh()
        onProgress?.(message)
      },finish(error,value){
        clearTimeout(timer)
        clearTimeout(limit)
        signal?.removeEventListener('abort',cancel)
        pending=null
        if(error)reject(error)
        else resolve(value)
      }}
      signal?.addEventListener('abort',cancel,{once:true})
      if(signal?.aborted)return cancel()
      if(!waiting)pending.send()
      else{
        timer=setTimeout(()=>pending.finish(Error('Timed out waiting for the editor. Reopen it and poll again.')),60000)
        onProgress?.('Waiting for the editor to reconnect…')
      }
    })
  }
  return {pair,call,close,restore,get sessionOnly(){return sessionOnly}}
}
