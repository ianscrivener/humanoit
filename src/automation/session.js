import {mcpPorts} from '../../companion/ports.mjs'
import {commands,editorSuspend,endpoint,maxInput,maxOutput,permission,port,proof,request,requestEnvelope,sign,signingKey,wizardNeedsFiles} from './protocol.js'
import {UnsupportedEngine} from '../app/studio-presets.js'
import {clearPendingFit,CommandError,runEditorCommand} from './editor.js'
import {forgetKey,preference,preferences,remember,rememberKey,restoreKey} from './session-store.js'
import {web} from '../platform/host.js'
import {currentCompanion,ensureCompanion} from '../platform/companion.js'

const duration=5*60_000
const devServer=typeof __HUMANOIT_DEV_MCP__==='undefined'?null:__HUMANOIT_DEV_MCP__
export function editorSession(ctx){
  const changes=new EventTarget()
  let active=null,message='Off',restoring=false,closing=false
  function update(value){
    message=value
    changes.dispatchEvent(new Event('change'))
  }
  function connected(){
    update('Connected · '+(active.access==='control'?'Editor control':'Inspect only')+
      (active.saved?'':' · Browser storage unavailable, pairing lasts for this tab'))
  }
  function openingProject(signal){
    return !!signal&&!signal.aborted&&active?.job?.name==='humanoit_open_project'&&active.job.abort.signal===signal
  }
  function setPermission(scope,allowed){
    // These checkboxes are preferences even before the first Enable click.
    // A saved preference alone never opens a connection.
    const current=active?null:preferences(ctx)
    if(current?.enabled)return update(message)
    const target=active??{
      link:current?.link??crypto.randomUUID(),run:current?.run,port:current?.port??port,projects:!!current?.projects,
      access:current?.control?'control':'inspect',capture:!!current?.capture,files:!!current?.files
    }
    if(scope==='control'){
      target.access=allowed?'control':'inspect'
      if(!allowed)target.files=target.capture=false
    }else if(scope==='projects')target.projects=allowed
    else if(target.access==='control'&&['files','capture'].includes(scope))target[scope]=allowed
    else return
    if(!active)return update(remember(ctx,target,false)?'Off':'Browser storage unavailable. Preferences could not be saved.')
    active.folder=ctx.files.folderId
    active.remembered=remember(ctx,active,true)
    if(!active.remembered)active.saved=false
    if(!allowed&&scope!=='projects'){
      // A wizard provider job may outlive its scheduling command.
      if(scope!=='files'){
        active.wizard.abort()
        active.wizard=new AbortController()
      }
      active.scans.abort()
      active.scans=new AbortController()
      if(scope==='control'||scope===active.job?.grant||scope==='capture'&&
        ['humanoit_head_overview','humanoit_verify_head','humanoit_fit_head','humanoit_head_mask','humanoit_fit_dense_head'].includes(active.job?.name))
        active.job?.abort.abort()
      if(scope!=='capture'){
        ctx.files?.cancelAutosave?.()
        clearPendingFit(ctx)
      }
    }
    if(active.paired)connected()
    else update(message)
  }
  function stop(reason,code=1000,keepJobs=false){
    const old=active
    ctx.files?.cancelAutosave?.()
    active=null
    old?.job?.abort.abort()
    if(!keepJobs){
      old?.wizard.abort()
      old?.scans.abort()
    }
    clearPendingFit(ctx)
    old?.release?.()
    clearTimeout(old?.handshake)
    clearTimeout(old?.expiry)
    clearTimeout(old?.retry)
    if(old?.socket&&old.socket.readyState<WebSocket.CLOSING)old.socket.close(code)
    update(reason)
  }
  function leaveProject(){
    // A project change ends authority over its scene. Only Disable MCP
    // should also turn off the user's startup preference. If the user keeps
    // the connection across projects, restore() resumes it in the new one.
    if(active)stop('Project changed',editorSuspend)
  }
  function disable(reason='Off'){
    if(active){
      remember(ctx,active,false)
      forgetKey(active.link)
    }
    stop(reason)
  }
  function rememberProject(){
    // Also record a Save As made while the assistant is away. A handshake
    // in progress stores its own newer key.
    if(active?.key&&!active.rotating&&active.origin===ctx.origin)
      return rememberKey(ctx,active,active.key,active.previous)
  }
  async function dispatch(session,socket,{id,name,args,api}){
    const send=fields=>{
      if(session!==active||socket.readyState!==WebSocket.OPEN)return
      const packet=JSON.stringify({id,...fields})
      if(packet.length>maxOutput||packet.length>maxOutput/3&&new TextEncoder().encode(packet).length>maxOutput)
        socket.send(JSON.stringify({id,error:'Result too large. Request a smaller capture or page.'}))
      else socket.send(packet)
    }
    if(session.job)return send({error:'Wait for the current editor command.'})
    const poll=name==='humanoit_wizard_poll'
    if(!poll&&name!=='humanoit_inspect'){
      if(commands[name].handler==='wizard'&&session.pollRequired)
        return send({error:'Editor reopened. Poll the current wizard again before continuing. Check the project and interrupted jobs.'})
      if(session.recheck)return send({error:'Editor reopened. Inspect it before continuing. Check the project and interrupted jobs.'})
    }
    if((session.recheck||session.pollRequired)&&poll)args={wizardId:args?.wizardId}
    const abort=new AbortController()
    const projectAccess=poll||wizardNeedsFiles(name,args)
    const signal=commands[name].handler==='wizard'?
      AbortSignal.any([abort.signal,(projectAccess?session.scans:session.wizard).signal]):abort.signal
    session.job={name,grant:permission(name,args),abort}
    let timer,stage='Working…'
    const progress=label=>{
      if(signal.aborted||session.job?.abort!==abort)return
      if(label)stage=String(label).slice(0,180)
      send({progress:stage})
    }
    try{
      if(commands[name].handler){
        if(!api)throw new CommandError('Update Companion to use this tool.')
        timer=setInterval(progress,5000)
      }
      const result=await runEditorCommand(ctx,session.access,name,args,{files:session.files,capture:session.capture,signal,progress,transfer:session.wizard.signal})
      await ctx.files.recovery?.flush()
      signal.throwIfAborted()
      if(name==='humanoit_inspect'||poll)session.recheck=false
      if(poll)session.pollRequired=false
      if(openingProject(signal)){
        clearPendingFit(ctx)
        session.origin=ctx.origin
        await rememberProject()
      }
      // Preserve the original snapshot shape for older Companion builds.
      if(!api){
        delete result.busyReason
        delete result.files
        delete result.capture
      }
      send({result})
    }catch(e){
      const error=signal.aborted?'Access revoked. Inspect the editor before retrying.':
        e instanceof UnsupportedEngine&&!(typeof e.engine==='string'&&/^[\w.-]+$/.test(e.engine))?'Unsupported engine. Use the editor that created this file.':
        e instanceof CommandError||e instanceof UnsupportedEngine?e.message.slice(0,180):'Could not run this editor command.'
      send({error})
    }finally{
      clearInterval(timer)
      if(session.job?.abort===abort)session.job=null
      if(session===active&&ctx.origin!==session.origin)leaveProject()
    }
  }
  function retry(session){
    if(active!==session)return
    session.retrying=true
    update(!session.key?'Bridge unreachable · Retrying every 2.5 seconds':
      session.profile?'Waiting for assistant · Reconnecting automatically':'Waiting for the original assistant · Renew if its pairing is missing')
    clearTimeout(session.retry)
    session.retry=setTimeout(()=>connect(session),2500)
  }
  function connect(session){
    if(session!==active)return
    if(!session.key&&Date.now()>=session.until)return expire(session)
    let socket
    try{socket=session.socket=new WebSocket('ws://127.0.0.1:'+session.port+endpoint)}
    catch{return update('Local connections are blocked in this browser.')}
    const nonce=crypto.randomUUID()
    const current=()=>active===session&&session.socket===socket
    let checking=false
    session.handshake=setTimeout(()=>{
      if(current()&&!session.paired&&socket.readyState<WebSocket.CLOSING)socket.close(editorSuspend)
    },10000)
    socket.onopen=()=>{if(current())socket.send(JSON.stringify({nonce}))}
    socket.onclose=()=>{
      if(!current())return
      clearTimeout(session.handshake)
      session.socket=null
      session.rotating=false
      if(session.paired){
        session.paired=false
        session.recheck=session.pollRequired=true
        session.job?.abort.abort()
        session.job=null
        clearPendingFit(ctx)
      }
      // An outage is not a revocation. Leave previously authorized browser
      // jobs alone, and never replay what was in flight on this socket.
      retry(session)
    }
    socket.onmessage=async({data})=>{
      if(!current())return
      try{
        if(ctx.origin!==session.origin)return leaveProject()
        if(typeof data!=='string'||data.length>(session.paired?maxInput:4096))throw Error()
        const packet=JSON.parse(data)
        if(!session.paired){
          if(checking||(!session.key&&Date.now()>=session.until))throw Error()
          checking=session.rotating=true
          const packetProof=proof.parse(packet)
          let secret=session.key||session.pending||session.code
          if(await sign(secret,nonce,'bridge')!==packetProof.signature){
            // The page may have closed between storing the next proof
            // and the bridge receiving our previous reply.
            secret=session.previous
            if(!secret||await sign(secret,nonce,'bridge')!==packetProof.signature)throw Error()
          }
          const [signature,next]=await Promise.all([
            sign(secret,nonce,'editor'),sign(secret,nonce,'wizard-reload').then(signingKey)
          ])
          if(!current()||socket.readyState!==WebSocket.OPEN)return
          // Commit the rotating, non-exportable proof before authorizing
          // any work. Closing immediately after pairing must be recoverable.
          session.saved=await rememberKey(ctx,session,next,session.key&&secret)
          if(!current()||socket.readyState!==WebSocket.OPEN)return
          if((!session.key&&Date.now()>=session.until)||ctx.origin!==session.origin)throw Error()
          socket.send(JSON.stringify({signature}))
          session.paired=true
          session.rotating=session.retrying=false
          session.previous=session.key&&secret
          session.key=next
          session.pending=session.code=null
          clearTimeout(session.handshake)
          clearTimeout(session.expiry)
          connected()
          return
        }
        // Discovery is read-only and independent of a long-running tool or
        // a pending reconnect inspection. Older bridges never request it.
        if(packet.name==='humanoit_editor_catalog'){
          const {id}=requestEnvelope.parse(packet)
          try{
            const {liveCatalog}=await import('./live-catalog.js')
            const response=JSON.stringify({id,result:liveCatalog()})
            if(new TextEncoder().encode(response).length>maxOutput)throw Error()
            if(current()&&session.paired)socket.send(response)
          }catch{
            if(current()&&session.paired)socket.send(JSON.stringify({id,error:'Editor catalog unavailable.'}))
          }
          return
        }
        const command=request.safeParse(packet)
        if(!command.success){
          // A newer server may advertise a tool this tab has not loaded.
          // Reject only that request, without turning off MCP or its grants.
          const {id}=requestEnvelope.parse(packet)
          socket.send(JSON.stringify({id,error:'This editor version does not support that command. Check the server and editor versions. Keep the current pairing.'}))
          return
        }
        if(session.previous){
          // The first authenticated request confirms the bridge rotated.
          session.previous=null
          rememberProject()
        }
        await dispatch(session,socket,command.data)
      }catch{
        if(!current())return
        if(session.paired)return disable('Unexpected editor protocol. Pair again.')
        // A different process listening on this port has no access. The
        // user can pair afresh without losing their permission choices.
        socket.close(1000)
        update('Could not verify this assistant. Copy fresh pairing instructions.')
      }
    }
  }
  function expire(session){
    if(session!==active||session.paired||session.key)return
    clearTimeout(session.retry)
    const {socket}=session
    session.socket=session.retry=session.code=session.pending=null
    forgetKey(session.link)
    session.retrying=false
    if(socket&&socket.readyState<WebSocket.CLOSING)socket.close(1000)
    update('Code expired · Copy instructions for a new code')
  }
  function start(settings,launcher,ticket,jobs){
    const {link,run,port,projects,control,capture,files}=settings
    const session=active={
      link,run,port,projects,launcher,folder:ctx.files.folderId,access:control?'control':'inspect',files:control&&files,capture:control&&capture,
      wizard:jobs?.wizard??new AbortController(),scans:jobs?.scans??new AbortController(),origin:ctx.origin,
      key:ticket?.until?null:ticket?.key,previous:ticket?.previous,recheck:!!(ticket||jobs),pollRequired:!!(ticket||jobs),
      profile:ticket?ticket.profile===true:true
    }
    session.remembered=remember(ctx,session,true)
    if(ticket?.until){
      session.pending=ticket.key
      session.until=ticket.until
      session.expiry=setTimeout(()=>expire(session),ticket.until-Date.now())
      update('Waiting for the local MCP bridge')
      connect(session)
    }else if(ticket){
      update('Reconnecting to the paired assistant…')
      connect(session)
    }else update('Ready to pair · Copy instructions below')
    return session
  }
  // Only one tab should retry a trusted connection. Otherwise a second
  // editor window could take over while the original is reloading.
  function own(session){
    return new Promise(resolve=>{session.release=resolve})
  }
  function enable(control,launcher,{files=false,capture=false}={},jobs){
    if(active)return
    const prev=preferences(ctx)
    if(prev)forgetKey(prev.link)
    // The link names this browser in the assistant's saved configuration and
    // is not a secret, so keep it. Each run still needs a new one-time code.
    const session=start({link:prev?.link??crypto.randomUUID(),run:crypto.randomUUID(),
      port:mcpPorts.includes(launcher?.port)?launcher.port:port,projects:prev?.projects,control,capture,files},launcher,undefined,jobs)
    navigator.locks?.request('humanoit.mcp.'+session.link,()=>session===active?own(session):undefined)
  }
  async function restore(){
    if(active||closing||restoring)return
    const settings=preferences(ctx)
    if(!settings?.enabled)return
    const origin=ctx.origin
    restoring=true
    try{
      let launcher
      if(web){
        if(!await ensureCompanion('connection',{interactive:false})){
          update('Reconnect Companion to resume MCP')
          return
        }
        await ensureCompanion('mcp',{interactive:false})
        launcher=currentCompanion().services.mcp
      }
      const ticket=await restoreKey(ctx,settings)
      if(web&&!launcher?.available&&!ticket)return update('Connect Companion to resume MCP')
      function resume(lock){
        if(active||closing||origin!==ctx.origin)return
        const latest=preferences(ctx)
        if(!latest?.enabled||latest.link!==settings.link||latest.run!==settings.run)return
        if(!lock)return update('MCP is active in another editor tab')
        if(!ticket&&launcher?.available)latest.port=launcher.port
        const session=start(latest,launcher,ticket)
        return own(session)
      }
      if(navigator.locks)navigator.locks.request('humanoit.mcp.'+settings.link,{ifAvailable:true},resume)
      else resume(true)
    }catch{update('Could not restore MCP. Enable it to pair again.')}
    finally{restoring=false}
  }
  window.addEventListener('storage',event=>{
    if(event.key!==preference&&event.key!==null)return
    const latest=preferences(ctx)
    if(active&&(!latest?.enabled||latest.run!==active.run))stop('MCP settings changed in another tab')
  })
  window.addEventListener('humanoit-companion-disconnected',()=>{
    if(web&&active)stop('Companion disconnected',editorSuspend)
  })
  window.addEventListener('humanoit-companion-changed',()=>{
    if(web&&ctx.origin&&currentCompanion()?.connected)restore()
  })
  window.addEventListener('humanoit-projects-changed',()=>{
    // Reauthorizing the same Projects folder also emits this event.
    if(active?.files&&active.folder!==ctx.files.folderId)setPermission('files',false)
    else update(message)
  })
  window.addEventListener('pagehide',()=>{
    closing=true
    stop('Off',editorSuspend)
  })
  window.addEventListener('pageshow',event=>{
    if(event.persisted){closing=false;restore()}
  })
  function replacePairing(){
    if(!active)return
    const {launcher,access,files,capture}=active
    const chosen=launcher?.available?launcher:{...launcher,port:active.port}
    // Renewing a missing local record must not cancel authorized jobs
    // that are still running in this tab. Disable still revokes them.
    const jobs=active.key&&!active.paired?{wizard:active.wizard,scans:active.scans}:null
    if(jobs)stop('Renewing pairing…',editorSuspend,true)
    else disable()
    enable(access==='control',chosen,{files,capture},jobs)
  }
  function launchLine(){
    const {launcher,profile,link}=active
    const server=launcher?.command?launcher:devServer
    const args=profile?['--profile='+link]:[]
    // A registered server starts with the MCP client, so later sessions connect
    // without a new paste.
    return (server?'Use the Humanoit MCP stdio server for this editor with this exact configuration '+
      JSON.stringify({command:server.command,args:[...server.args,location.origin,...args]}):
      'From my trusted Humanoit checkout, use the local MCP stdio server (node mcp/server.mjs '+
      [location.origin,...args].join(' ')+', resolve the script to its absolute path)')+
      '. If your MCP client has a humanoit server with the same command'+
      (profile?', editor URL and --profile':' and editor URL')+', use it. If not, register this one permanently '+
      'in your MCP client configuration. Do not start it as a temporary process'
  }
  return {
    enable,disable,replacePairing,restore,leaveProject,rememberProject,setPermission,openingProject,changes,
    // An explicit preview approval can start the opted-in scan. Use the
    // same revocable signal as a scan launched through the paired client.
    get scanSignal(){
      if(active?.paired&&active.access==='control'&&active.capture&&active.files)return active.scans.signal
    },
    get linked(){return !!active?.key},
    get legacyPairing(){return !!active?.key&&!active.profile},
    get files(){return active?!!active.files:!!preferences(ctx)?.files},
    get capture(){return active?!!active.capture:!!preferences(ctx)?.capture},
    get projects(){return active?!!active.projects:!!preferences(ctx)?.projects},
    get port(){return active?.port},
    get retrying(){return !!active?.retrying&&!active.paired},
    get status(){return message},
    get enabled(){return !!active},
    get control(){return active?active.access==='control':!!preferences(ctx)?.control},
    get paired(){return !!active?.paired},
    async pairingLine(){
      if(!active)return ''
      if(active.key)return launchLine()+
        (active.profile?'':'. Keep the original client name')+
        '. Call humanoit_inspect and allow automatic reconnection. If the server reports no saved pairing with this configuration, ask me to click “Renew pairing and copy” in AI assistant settings once. Only call humanoit_pair with fresh instructions. Keep the current wizard and never replay a command.'
      if(active.pending||active.code&&Date.now()>=active.until)expire(active)
      if(!active.code){
        const session=active
        const code=session.code=crypto.randomUUID()
        session.until=Date.now()+duration
        session.expiry=setTimeout(()=>expire(session),duration)
        // A reload while waiting for the first connection should still
        // accept the copied code for the remainder of its original lifetime.
        session.storing=signingKey(code).then(key=>{
          if(session===active&&session.code===code&&!session.paired)
            return rememberKey(ctx,session,key,undefined,session.until)
        }).catch(()=>{})
        session.retry=setTimeout(()=>connect(session),2000)
        update('Waiting for the local MCP bridge')
      }
      // A user can reload as soon as the clipboard reports success.
      const session=active
      await session.storing
      if(active!==session||!session.code)throw Error('Pairing changed. Copy the current instructions again.')
      return launchLine()+
        '. Then read humanoit://guide, call humanoit_pair with code '+active.code+
        (active.launcher||active.port!==port?' and port '+active.port:'')+
        ', then call humanoit_inspect. Continue any task I supplied immediately, including a wizard build. '+
        'If I only requested a connection, confirm it without editing. Never save the pairing code.'
    }
  }
}
