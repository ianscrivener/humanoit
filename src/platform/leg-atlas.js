import {inflateSync} from 'fflate'
import {conversions,matchesHash,modelRoute,supportsPackageRoute} from '../../services/package-catalog.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {directLibrary} from './library-cache.js'
import {featureBytes} from './features.js'
import {currentCompanion} from './companion.js'
import {hasPackageFile,packFetch} from './pack-reader.js'
import {digest} from './web/projects.js'

const {key}=conversions.lowerLeg
const node=typeof window==='undefined'&&globalThis.process?.versions?.node

// Calf is the opt-in. The direct library has no mounted pack inventory.
// Never pair, install, or probe an unsupported route on a read.
async function read(){
  let response
  if(directLibrary){
    try{return await featureBytes('lowerLeg')}
    catch(error){
      const client=currentCompanion(),route=modelRoute('lowerLeg')
      if(!client?.connected||!await client.ensure('packages',{interactive:false})||
        !supportsPackageRoute(route,client.services.packages))throw error
      response=await client.request('packages',route,{cache:'no-store'})
    }
  }else if(node){
    const path='../../services/package-store.mjs'
    const {readMountedFile}=await import(/* @vite-ignore */ path)
    return new Uint8Array(await readMountedFile(key))
  }else response=await packFetch(key.slice('Addons'.length),{
    mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store'
  })
  if(!response.ok)throw Error('No leg atlas mounted.')
  const bytes=await response.arrayBuffer()
  if(bytes.byteLength!==files[key].bytes||!matchesHash(files[key],bytes.byteLength,await digest(bytes)))
    throw Error('Unexpected lower leg package.')
  return new Uint8Array(bytes)
}

// Keep unposed geometry shareable. Never hand an atlas buffer to the renderer.
export function decodeLegAtlas(bytes){
  const data=inflateSync(bytes),view=new DataView(data.buffer,data.byteOffset,data.byteLength)
  const parts=new Map(),decoder=new TextDecoder()
  if(view.getUint32(0)!==0x4c454731)throw Error('Unknown leg atlas format.')
  let offset=4
  while(offset<data.length){
    const end=data.indexOf(0,offset)
    if(end<=offset||end+9>data.length)throw Error('Bad leg atlas header.')
    const name=decoder.decode(data.subarray(offset,end))
    const n=3*view.getUint32(end+1,true),m=view.getUint32(end+5,true)
    offset=end+9
    if(!n||!m||m%3||offset+2*(n+m)>data.length||parts.has(name))throw Error('Bad leg atlas surface.')
    const points=new Float32Array(n),indices=new Uint16Array(m)
    for(let i=0;i<n;i++,offset+=2)points[i]=view.getInt16(offset,true)/32
    for(let i=0;i<m;i++,offset+=2){
      const index=view.getUint16(offset,true)
      if(index*3>=n)throw Error('Bad leg atlas index.')
      indices[i]=index
    }
    parts.set(name,{points,indices})
  }
  return parts
}

let pending
export function legAtlas(){
  if(!directLibrary&&!hasPackageFile(key))return
  return pending??=read().then(decodeLegAtlas).catch(()=>{pending=undefined})
}
