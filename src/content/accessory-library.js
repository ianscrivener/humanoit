import {contentItems,libraryItems} from '../../services/content-catalog.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {matchesHash} from '../../services/package-catalog.mjs'
import {libraryStatus,requestContentFile} from '../platform/content.js'
import {nativePack} from '../platform/packages.js'
import {web} from '../platform/host.js'
import {digest} from '../platform/web/projects.js'
import {includedAccessories} from '../clothing/definitions.js'
import {accessoryPackage,parseAccessories} from './accessories.js'

const prefix='humanoit.accessories.'
const hiddenKey=prefix+'hidden'
const local=prefix+'local.'
const reserved=new Set(contentItems.map(item=>item.id))
const downloads=libraryItems.filter(item=>item.kind==='accessories'&&!item.bundled)

export function accessoryLibrary(storage,community=[]){
  // Isolate corrupt entries. A bad package must never hide healthy ones or
  // change a project that already contains its own copy of a recipe.
  function list(){
    const entries=[]
    try{
      for(let i=0;i<storage.length;i++){
        const key=storage.key(i)
        if(!key?.startsWith(local))continue
        const id=key.slice(local.length)
        try{
          const pack=parseAccessories(storage.getItem(key))
          if(id!==pack.id||reserved.has(id))throw Error('Reserved or mismatched ID.')
          entries.push({id,pack})
        }catch(error){entries.push({id,error:error.message})}
      }
    }catch{entries.push({error:'Browser storage is unavailable.'})}
    return entries
  }
  function install(input){
    const pack=accessoryPackage(input)
    if(pack.id===includedAccessories.id&&JSON.stringify(pack)===JSON.stringify(includedAccessories)){
      showIncluded(true)
      return pack
    }
    if(reserved.has(pack.id))throw Error('This ID belongs to the editor catalog. Choose a new package ID.')
    if(!storage)throw Error('Enable browser storage to install packages.')
    const previous=list().find(row=>row.id===pack.id)?.pack
    if(previous&&previous.version>=pack.version)throw Error('Already installed. Increase the package version to update it.')
    storage.setItem(local+pack.id,JSON.stringify(pack))
    return pack
  }
  function included(){
    try{return storage.getItem(hiddenKey)!==includedAccessories.id}catch{return true}
  }
  function showIncluded(show){
    if(show)storage.removeItem(hiddenKey)
    else storage.setItem(hiddenKey,includedAccessories.id)
  }
  function active(){
    const installed=list().flatMap(row=>row.pack?[row.pack]:[])
    // A local copy of a community collection wins, including unpublished edits.
    return [...included()?[includedAccessories]:[],
      ...community.filter(pack=>!reserved.has(pack.id)&&!installed.some(own=>own.id===pack.id)),...installed]
  }
  return {list,install,active,included,showIncluded,remove:id=>storage.removeItem(local+id)}
}

export function browserAccessories(community){
  let storage
  try{storage=localStorage}catch{}
  return accessoryLibrary(storage,community)
}

// Downloaded recipes use the same Companion grant, revision and per-file pins
// as material packs. Folder mode reads through the checked service worker.
export async function verifiedAccessories(item,bytes){
  if(item.keys.length!==1||!matchesHash(files[item.keys[0]],bytes.byteLength,await digest(bytes)))
    throw Error('Accessory package failed verification.')
  const pack=parseAccessories(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
  if(pack.id!==item.id||pack.version!==item.version||pack.title!==item.title)
    throw Error('Accessory package does not match the catalog.')
  return pack
}

export async function loadAccessories(item,signal){
  const key=item.keys[0]
  const response=web&&!nativePack()?
    await fetch((import.meta.env.BASE_URL||'./')+key.slice('Addons/'.length),{mode:'same-origin',redirect:'error',cache:'no-store',signal}):
    await requestContentFile(key,signal)
  if(!response.ok)throw Error('Missing accessory package. Check Packages.')
  return verifiedAccessories(item,await response.arrayBuffer())
}

export async function installedAccessories(){
  const results=await Promise.allSettled(downloads.map(async item=>{
    if((!web||nativePack())&&await libraryStatus(item)!=='installed')return
    return loadAccessories(item)
  }))
  return results.flatMap(row=>row.value?[row.value]:[])
}
