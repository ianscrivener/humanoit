// Clips made from a typed prompt. A provider on this computer returns an
// ordinary skeletal GLB, so the clip is imported like any other file.
import {readMotion} from './external.js'
import {companionEnabled,ensureCompanion,localFetch} from '../platform/companion.js'

const route='/motion-prompt/'
// The local editor's own server passes prompts on. Every other page goes
// through Companion, so a prompt never reaches the site that served it.
let own
const send=(path,options,interactive)=>own?fetch(route+path,options):localFetch('motion',route+path,options,{interactive})

// A provider answers {"ready":true,"error":null}. Anything else is a fault in
// it, or another program on its port.
async function read(response){
  const {ready,error}=await response.json().catch(()=>null)??{}
  const message=typeof error==='string'&&error?error:null
  if(response.status===503)return {state:'off'}
  // One that makes a clip at a time cannot answer meanwhile.
  if(response.status===504)return {state:'loading'}
  if(!response.ok)return message?{state:'failed',error:message}:{state:'invalid'}
  if(typeof ready!=='boolean'||error!=null&&typeof error!=='string')return {state:'invalid'}
  return ready?{state:'ready'}:message?{state:'failed',error:message}:{state:'loading'}
}

// Never opens a dialog or a new connection.
export async function promptStatus(){
  try{
    own??=/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)
    if(own){
      const response=await fetch(route+'status')
      // A static copy of the editor answers with a 404 or a page.
      own=response.status!==404&&/json/.test(response.headers.get('content-type'))
      if(own)return await read(response)
    }
    if(await ensureCompanion('motion',{interactive:false}))return await read(await send('status',{},false))
  }catch{
    if(own)return {state:'lost'}
  }
  // An open connection dialog holds up a Companion that needs no update. The
  // panel asks again while it waits.
  return {state:!companionEnabled('connection')?'connect':companionEnabled('motion')?'loading':'update'}
}

export async function makeMotion(prompt,seconds){
  const response=await send('motions',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({prompt,seconds})},true)
  if(!response.ok){
    const {error}=await response.json().catch(()=>null)??{}
    throw Object.assign(Error(typeof error==='string'&&error||'The motion provider answered with an error ('+response.status+').'),{status:response.status})
  }
  const bytes=await response.arrayBuffer().catch(()=>{throw Error('The motion provider stopped before it finished.')})
  if(new TextDecoder().decode(bytes.slice(0,4))!=='glTF')throw Error('The motion provider did not return a GLB.')
  return readMotion(bytes,'Prompt.glb')
}
