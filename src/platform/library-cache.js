import {contentFiles} from '../../services/content-catalog.mjs'
import files from '../../services/pack-files.json' with {type:'json'}

export const directLibrary=import.meta.env?.HUMANOIT_WEB_LIBRARY===true
const cacheName='humanoit-library-v1'
const transfers=new Map()
let status
function indicate(title){
  if(!title||typeof document==='undefined'||!document.body)return ()=>{}
  const token={}
  function refresh(){
    if(!transfers.size){status?.remove();status=null;return}
    if(!status){
      status=document.createElement('div')
      status.className='library-download'
      status.setAttribute('role','status')
      document.body.append(status)
    }
    const labels=new Set(transfers.values())
    status.textContent='Downloading '+(labels.size===1?labels.values().next().value:labels.size+' library items')+'…'
  }
  const timer=setTimeout(()=>{transfers.set(token,title);refresh()},180)
  return ()=>{clearTimeout(timer);if(transfers.delete(token))refresh()}
}

async function verified(response,pin){
  if(!response?.ok||response.redirected)return
  const length=response.headers.get('content-length')
  if(length!==null&&Number(length)!==pin.bytes)return
  if(!response.body)return
  const reader=response.body.getReader(),buffer=new Uint8Array(pin.bytes)
  let offset=0
  for(;;){
    const {value,done}=await reader.read()
    if(done)break
    if(offset+value.length>pin.bytes){await reader.cancel();return}
    buffer.set(value,offset)
    offset+=value.length
  }
  if(offset!==pin.bytes)return
  const bytes=buffer.buffer
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  if(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')===pin.sha256)return bytes
}

// Cache entries are immutable by digest. Consumers can transfer or modify
// their own buffers without detaching the data shared by another reader.
export function createLibraryReader({open=()=>caches.open(cacheName),request=fetch,notify=indicate,prefix='/library/'}={}){
  const pending=new Map()
  async function load(path,pin,title){
    let cache
    try{
      cache=await open()
      const saved=await cache.match(path)
      if(saved){
        const data=await verified(saved,pin)
        if(data)return data
        await cache.delete(path)
      }
    }catch{/* Browser storage may be disabled. */}
    const finish=notify(title)
    try{
      const response=await request(path,{mode:'same-origin',credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(90000)})
      const data=await verified(response,pin)
      if(!data)throw Error('Library file failed verification.')
      try{await cache?.put(path,new Response(data))}catch{/* Quota exhaustion must not interrupt editing. */}
      return data
    }catch(cause){
      throw Error('Could not download '+(title||'this preview')+'. Check your connection and try again.',{cause})
    }finally{finish()}
  }
  return async function read(pin,title,signal){
    signal?.throwIfAborted()
    if(!pin||!Number.isSafeInteger(pin.bytes)||pin.bytes<=0||!/^[a-f0-9]{64}$/.test(pin.sha256))throw Error('Unknown library file.')
    const path=prefix+pin.sha256
    if(!pending.has(path))pending.set(path,load(path,pin,title).finally(()=>pending.delete(path)))
    const bytes=await pending.get(path)
    signal?.throwIfAborted()
    return bytes.slice(0)
  }
}

export const readLibraryObject=createLibraryReader()
export function directFile(key,signal){
  const item=contentFiles.get(key)?.item
  if(!item?.distributable||item.bundled)throw Error('Unknown library file.')
  return readLibraryObject(files[key],key.endsWith('.jpg')?'':item.title,signal).catch(cause=>{
    if(item.kind==='face'&&!signal?.aborted&&['127.0.0.1','localhost'].includes(globalThis.location?.hostname))
      throw Error(item.title+' is unavailable locally. Run npm run setup:local -- --faces-only in the project folder, then retry.',{cause})
    throw cause
  })
}
