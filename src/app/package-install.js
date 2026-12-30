import {directLibrary} from '../platform/library-cache.js'
import {featureBytes} from '../platform/features.js'
import {addPackageFiles} from '../platform/pack-reader.js'
import {libraryRoute} from '../../services/content-catalog.mjs'
import {characterPackages} from '../../services/character-catalog.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {matchesHash,managed,modelRoute} from '../../services/package-catalog.mjs'
import {localFetch,ensureCompanion} from '../platform/companion.js'
import {packageStatus,nativePack} from '../platform/packages.js'
import {digest} from '../platform/web/projects.js'
import {attr,h} from './ui.js'
import {web} from '../platform/host.js'
import './packages.css'

export const packageSize=n=>n>=1e6?(n/1e6).toFixed(1)+' MB':Math.ceil(n/1e3)+' KB'
export function terms(item){
  return item.terms?attr(h('a','',item.license),{href:item.terms,target:'_blank',rel:'noopener noreferrer'}):item.license
}

export class CompanionUpdateRequired extends Error {}

export async function transferPackage(model,route,signal,report){
  const result=await localFetch('packages',route,{
    signal,method:'POST',headers:{'X-Humanoit':model.revision}
  },{interactive:false})
  const type=result.headers.get('content-type')||''
  // Older Companions reject the new head and rig revisions before starting
  // a transfer. Other 400 responses (including invalid bodies) are unrelated.
  if(web&&result.status===400&&type.includes('application/json')&&
    (model===characterPackages.head||model===characterPackages.rig)){
    const data=await result.json().catch(()=>null)
    if(data?.error==='Review the current package terms first.')
      throw new CompanionUpdateRequired('Update Companion to install “'+model.title+'”.')
  }
  if(!result.ok||!type.includes('application/x-ndjson'))
    throw Error(result.status===409?'Already installing. Check again shortly.':'Could not start the download. Check your connection and try again.')
  const reader=result.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer='',verified=false
  while(true){
    const {value,done}=await reader.read()
    if(done)break
    const lines=(buffer+value).split('\n')
    buffer=lines.pop()
    for(const line of lines){
      const event=JSON.parse(line)
      if(event.error)throw Error(event.error)
      report(event.bytes,event.message)
      verified=event.verified===true&&event.bytes===model.bytes
    }
  }
  if(!verified||buffer)throw Error('Installation interrupted. Check again to verify the files.')
  if(!directLibrary&&model.key)addPackageFiles([model.key])
  if(route===libraryRoute){
    addPackageFiles(model.keys)
    window.dispatchEvent(new CustomEvent('humanoit-library-installed',{detail:model.id}))
  }
}

const jobs=new Map()
export function ensureModel(id){
  if(!Object.hasOwn(managed,id))throw Error('Unknown package.')
  if(!jobs.has(id))jobs.set(id,(async()=>{
    // Deliberate feature use may open Companion. Merely viewing Settings
    // never pairs, installs software or contacts a publisher.
    if(!await ensureCompanion('packages'))return false
    const status=await packageStatus()
    if(status.installed.includes(id))return true
    const {characterSetup}=await import('./character-setup.js')
    const result=await characterSetup({referenceOnly:web&&!nativePack()})
    return !!result?.verified.includes(id)
  })().finally(()=>jobs.delete(id)))
  return jobs.get(id)
}

export async function modelBytes(id){
  if(directLibrary)return featureBytes(id)
  if(!await ensureModel(id))throw new DOMException('Package installation cancelled.','AbortError')
  const response=await localFetch('packages',modelRoute(id),{cache:'no-store'},{interactive:false})
  if(!response.ok)throw Error('Package unavailable. Check Settings → Packages.')
  const bytes=await response.arrayBuffer()
  const item=managed[id],expected=item.key?files[item.key]:item
  if(!matchesHash(expected,bytes.byteLength,await digest(bytes)))
    throw Error('The package failed verification. Check Settings → Packages.')
  return new Uint8Array(bytes)
}
