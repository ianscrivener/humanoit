// Only user choices and a random record ID live in preferences. The paired
// client's next HMAC key is non-exportable and never sent to the model.
import {mcpPorts} from '../../companion/ports.mjs'

export const preference='humanoit.mcp.preferences'
export function preferences(ctx){
  try{
    const p=JSON.parse(localStorage.getItem(preference))
    if(!p||!mcpPorts.includes(p.port)||typeof p.link!=='string'||!/^[0-9a-f-]{36}$/.test(p.link))return
    const control=p.control===true
    // Older preferences have no run ID.
    return {link:p.link,run:typeof p.run==='string'?p.run:undefined,enabled:p.enabled===true,port:p.port,projects:p.projects===true,control,capture:control&&p.capture===true,
      files:control&&p.files===true&&p.folder===(ctx.files.folderId??null)}
  }catch{}
}
export function remember(ctx,session,enabled){
  const {link,run,port,projects,access,capture,files}=session
  try{
    localStorage.setItem(preference,JSON.stringify({
      link,run,port,projects:projects===true,enabled,control:access==='control',capture,files,folder:ctx.files.folderId??null
    }))
    return true
  }catch{
    // A failed write must not leave more permissive settings behind.
    try{localStorage.removeItem(preference)}catch{}
    return false
  }
}

// Identify the project, not one revision. A save or an outside change must
// not end the pairing. A different project must, unless the user keeps the
// connection across projects.
function documentId(ctx){
  const {origin,s}=ctx
  const project=origin.file?['file',origin.folderId,origin.file]:
    origin.id?['browser',origin.id]:['draft',s.engine,s.preset,origin.state?.name,!!origin.fresh]
  return JSON.stringify([location.pathname,...project])
}

let database
async function access(mode,operation){
  const db=await (database??=new Promise((resolve,reject)=>{
    const request=indexedDB.open('humanoit.mcp',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('links')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  }))
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('links',mode)
    const request=operation(tx.objectStore('links'))
    tx.oncomplete=()=>resolve(request.result)
    tx.onabort=()=>reject(tx.error)
  })
}

export function forgetKey(link){
  return access('readwrite',store=>store.delete(link)).catch(()=>{})
}
export async function rememberKey(ctx,session,key,previous,until){
  // All runs share one record. A replaced tab must not overwrite it.
  if(!session.remembered||preferences(ctx)?.run!==session.run)return
  // Until the bridge has accepted our response, either of the two keys
  // can be current. Never store the original one-time code.
  const ticket={key,...(previous instanceof CryptoKey&&{previous}),document:documentId(ctx),port:session.port,until,profile:session.profile}
  try{
    await access('readwrite',store=>store.put(ticket,session.link))
    return true
  }catch{return false}
}
function isProofKey(key){
  return key instanceof CryptoKey&&!key.extractable&&key.type==='secret'&&key.algorithm.name==='HMAC'&&
    key.algorithm.hash.name==='SHA-256'&&key.usages.includes('sign')
}
export async function restoreKey(ctx,settings){
  try{
    const ticket=await access('readonly',store=>store.get(settings.link))
    if(ticket?.until!==undefined&&(!Number.isSafeInteger(ticket.until)||ticket.until<=Date.now()||ticket.until>Date.now()+300000))return
    if(ticket?.port===settings.port&&(settings.projects||ticket.document===documentId(ctx))&&isProofKey(ticket.key)&&
      (ticket.previous===undefined||isProofKey(ticket.previous)))return ticket
  }catch{}
}
