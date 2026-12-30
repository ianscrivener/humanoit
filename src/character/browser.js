import {createLibraryReader} from '../platform/library-cache.js'
import {browserProfile} from './components.js'
import {setPackVersion} from '../platform/host.js'

const read=createLibraryReader({prefix:browserProfile})
let index
async function manifest(){
  const response=await fetch(browserProfile+'manifest.json',{mode:'same-origin',redirect:'error',cache:'no-store'})
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))
    throw Error('The character files are unavailable on this server.')
  const data=await response.json()
  if(data.version!==1||!data.files||!/^[0-9a-f]{64}$/.test(data.revision))throw Error('Invalid character manifest.')
  setPackVersion(data.revision)
  return data.files
}

export async function characterBytes(name,signal){
  const files=await (index??=manifest().catch(error=>{index=null;throw error}))
  if(!Object.hasOwn(files,name))throw Error('Missing character file · '+name)
  return new Uint8Array(await read(files[name],name==='foot.gz'?'Footsie 2':'Petite',signal))
}
