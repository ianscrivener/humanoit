// Loopback-only preview files are separate from private project migration
// records. The latter are verified before entering the session cache.
import {createLibraryReader} from '../platform/library-cache.js'
import {importPins,importPrefix} from './legacy-pins.js'
const prefix='/character/local/'
const read=createLibraryReader({prefix})
export const loopback=import.meta.env?.HUMANOIT_PROFILE_ONLY&&['127.0.0.1','localhost','[::1]'].includes(globalThis.location?.hostname)
async function index(){
  if(!loopback)return {}
  const response=await fetch(prefix+'manifest.json',{cache:'no-store',redirect:'error',mode:'same-origin'})
  if(response.status===404)return {}
  if(!response.ok)throw Error('Could not read the local compatibility inventory.')
  const pins=await response.json()
  for(const {sha256,bytes} of Object.values(pins))
    if(!/^[a-f0-9]{64}$/.test(sha256)||!Number.isSafeInteger(bytes)||bytes<=0||bytes>64000000)
      throw Error('Invalid local conversion record.')
  return pins
}
// Keep the historical charts out of startup, current templates and the
// persistent browser cache. Only an older import requests this inventory.
const readImport=createLibraryReader({prefix:importPrefix,open:()=>null})
let loaded,imports
async function importIndex(){
  if(!loopback)return {}
  const response=await fetch(importPrefix+'manifest.json',{cache:'no-store',redirect:'error',mode:'same-origin'})
  if(response.status===404)return {}
  if(!response.ok)throw Error('Could not read the private import records.')
  const pins=await response.json()
  for(const [name,pin] of Object.entries(pins)){
    if(!Object.hasOwn(importPins,name)||pin?.bytes!==importPins[name][0]||pin?.sha256!==importPins[name][1])
      throw Error('Invalid private import record.')
  }
  return pins
}
export function inventory({legacy=false}={}){
  loaded??=index()
  if(!legacy)return loaded
  return imports??=Promise.all([loaded,importIndex()]).then(([current,old])=>({...current,...old}))
    .catch(error=>{imports=null;throw error})
}
export async function localBytes(name){
  const pin=(await inventory())[name]
  if(!pin)throw Error('Missing local conversion for '+name+'. Run the project migration first.')
  return new Uint8Array(await read(pin,''))
}
const records=new Map()
export function registerRecord(key,value){
  records.set(key,Promise.resolve(value))
}
export async function decodeRecord(bytes){
  const {unzipSync,strFromU8}=await import('fflate')
  const files=unzipSync(bytes)
  const types={Float32Array,Float64Array,Uint32Array,Uint16Array,Int32Array,Uint8Array,Int16Array}
  return JSON.parse(strFromU8(files.index),(_,x)=>{
    if(!x?.span||!Object.hasOwn(types,x.type))return x
    const span=files[x.span]
    return new types[x.type](span.buffer,span.byteOffset,span.length/types[x.type].BYTES_PER_ELEMENT)
  })
}
async function recordBytes(name){
  if(Object.hasOwn(importPins,name)&&!Object.hasOwn(await inventory(),name)){
    const pin=(await inventory({legacy:true}))[name]
    if(pin)return new Uint8Array(await readImport(pin,''))
  }
  return localBytes(name)
}
export function converted(name){
  if(!records.has(name))records.set(name,recordBytes(name).then(decodeRecord).catch(e=>{records.delete(name);throw e}))
  return records.get(name)
}
export function localPath(pin){return prefix+pin.sha256}

let current={}
export function hasConversion(name){return Object.hasOwn(current,name)}
export function conversionPin(name){return current[name]}
export function migratedURL(key){
  const pin=current[key]
  return pin?localPath(pin):null
}
export async function prepareLocalFiles(){
  current=await inventory()
  return current
}

// Workers that calculate stocking contact must install their first event
// handler synchronously. Load only the small contact mask in that context.
export function workerContact(){
  if(!loopback||typeof DedicatedWorkerGlobalScope==='undefined')return
  const request=new XMLHttpRequest()
  request.open('GET',prefix+'contact',false)
  request.send()
  if(request.status===200)return request.responseText
}
