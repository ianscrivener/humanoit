import {web} from './host.js'

// Keep the same entry points in the desktop editor, the web page and its
// dedicated bake workers. Only the page owns credentials and can pair.
let client
export function currentCompanion(){return client}
export function installCompanion(connection){client=connection}
const worker=web&&typeof DedicatedWorkerGlobalScope!=='undefined'&&self instanceof DedicatedWorkerGlobalScope
let state={}
const clothKeys=['cloth','garment']
const cancelled=()=>new DOMException('Companion connection cancelled.','AbortError')

export function companionEnabled(key){
  if(!web)return true
  return worker?!!state[key]?.available:!!client?.enabled(key)
}

export function companionBackend(key){
  return (worker?state[key]?.backend:client?.backend(key))??null
}

export function ensureCompanion(key,{signal,interactive=true,migration=false,report}={}){
  if(!web)return Promise.resolve(true)
  if(signal?.aborted)return Promise.resolve(false)
  if(worker)return ask({key,interactive},signal).catch(()=>false)
  return client.ensure(key,{signal,interactive,report,...(migration?{migration:true}:{})})
}

export async function mcpLauncher(signal){
  if(!web)return
  const ready=await ensureCompanion('mcp',{signal}).catch(()=>{
    throw Error('Could not reach Companion. Check that it is running and try again.')
  })
  signal.throwIfAborted()
  const launcher=currentCompanion().services.mcp
  if(!ready||!launcher?.available)throw Error(launcher?.reason||'MCP is off. Connect Companion and try again.')
  return launcher
}

export async function localFetch(key,url,options={}, {interactive=true}={}){
  if(!web)return fetch(url,options)
  const {signal,...init}=options
  signal?.throwIfAborted()
  if(worker)return ask({key,url,init,interactive},signal)
  if(!await ensureCompanion(key,{signal,interactive}))throw cancelled()
  signal?.throwIfAborted()
  return client.request(key,url,options)
}

// The preview worker can only ask its own window for cloth jobs. Transfer
// the progress stream back to the worker without buffering a whole bake.
const tag='humanoit-companion'
if(worker)self.addEventListener('message',event=>{
  if(event.data?.type!==tag)return
  event.stopImmediatePropagation()
  state=event.data.state
},true)

function ask(request,signal){
  return new Promise((resolve,reject)=>{
    const {port1,port2}=new MessageChannel()
    function close(){
      signal?.removeEventListener('abort',abort)
      port1.close()
    }
    function abort(){
      port1.postMessage('cancel')
      close()
      reject(cancelled())
    }
    signal?.addEventListener('abort',abort,{once:true})
    port1.onmessage=({data})=>{
      close()
      state=data.state
      if(data.error)return reject(data.cancelled?cancelled():Error(data.error))
      resolve(request.url?new Response(data.body,data.response):data.ok)
    }
    self.postMessage({type:tag,...request},[port2])
  })
}

export function attachCompanionWorker(target,{interactive=()=>true,signal}={}){
  if(!web||signal?.aborted)return
  const snapshot=()=>Object.fromEntries(clothKeys.map(key=>[key,{
    available:companionEnabled(key),backend:companionBackend(key)
  }]))
  const update=()=>target.postMessage({type:tag,state:snapshot()})
  update()
  window.addEventListener('humanoit-companion-changed',update,{signal})
  target.addEventListener('message',async event=>{
    if(event.data?.type!==tag)return
    event.stopImmediatePropagation()
    const [port]=event.ports
    const {key,url,init}=event.data
    const controller=new AbortController()
    port.onmessage=()=>controller.abort()
    const job=signal?AbortSignal.any([signal,controller.signal]):controller.signal
    const options={interactive:!!event.data.interactive&&interactive(),signal:job}
    try{
      if(!clothKeys.includes(key))throw cancelled()
      if(!url){
        const ok=await ensureCompanion(key,options)
        port.postMessage({ok,state:snapshot()})
      }else{
        const result=await localFetch(key,url,{...init,signal:job},options)
        const {status,body,headers}=result
        port.postMessage({state:snapshot(),body,response:{status,headers:[...headers]}},body?[body]:[])
      }
    }catch(e){
      port.postMessage({state:snapshot(),error:e.message,cancelled:e.name==='AbortError'})
    }finally{port.close()}
  },{capture:true,signal})
}
