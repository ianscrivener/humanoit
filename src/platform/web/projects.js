import {validateGlb,validAsset,valid,validate,limit,projectArchiveLimit,extensions,problem,conflict} from '../project-file.js'

export async function digest(bytes){
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}

async function readHandle(handle){
  const file=await handle.getFile()
  if(file.size>(valid(file.name)?projectArchiveLimit:limit))throw problem(413,'The file exceeds its supported size.')
  const bytes=new Uint8Array(await file.arrayBuffer())
  return {bytes,version:await digest(bytes),updated:file.lastModified}
}

// This adapter only receives the Projects handle. The character pack and
// read-only imports never become write targets.
export function browserProjects(dir,id){
  const permission={mode:'readwrite'}
  async function authorize(){
    if(await dir.queryPermission(permission)!=='granted'&&await dir.requestPermission(permission)!=='granted')
      throw Error('Allow read and write access to the Projects folder to save.')
  }
  async function list(){
    const rows=[]
    for await(const handle of dir.values()){
      const file=handle.name
      if(handle.kind!=='file'||!valid(file))continue
      // A file can disappear or become unreadable after the directory yielded its handle.
      try{
        const {lastModified:updated}=await handle.getFile()
        rows.push({file,name:file.replace(extensions,''),updated})
      }catch(e){
        if(!['NotFoundError','NotReadableError','TypeMismatchError'].includes(e.name))throw e
      }
    }
    return rows
  }
  async function read(file){
    if(!valid(file))throw problem(400,'Choose a valid project filename.')
    return readHandle(await dir.getFileHandle(file))
  }
  async function readMesh(file){
    if(!validAsset(file))throw problem(400,'Choose an OBJ or GLB filename.')
    const mesh=await (await dir.getFileHandle(file)).getFile()
    if(mesh.size>limit)throw problem(413,'Choose a mesh under 256 MB.')
    return mesh
  }
  async function save(file,bytes,expected,signal){
    if(!valid(file)||!file.endsWith('.humanoit'))throw problem(400,'Save as a .humanoit project.')
    if(bytes.byteLength>projectArchiveLimit)throw problem(413,'The project exceeds its supported size.')
    await validate(bytes,digest)
    return write(file,bytes,expected,signal)
  }
  async function saveGlb(file,bytes,signal){
    validateGlb(file,bytes)
    return write(file,bytes,null,signal)
  }
  async function write(file,bytes,expected,signal){
    const version=await digest(bytes)
    let handle
    try{handle=await dir.getFileHandle(file)}
    catch(e){if(e.name!=='NotFoundError')throw e}
    if(!expected&&handle)throw problem(409,'That project name is already in use. Choose a different name.')
    if(expected&&!handle)throw conflict()
    signal?.throwIfAborted()
    handle??=await dir.getFileHandle(file,{create:true})
    const stream=await handle.createWritable({mode:'exclusive'})
    try{
      // The writable stages data until close. Check again after staging
      // to catch changes by another app while the write was in progress.
      await stream.write(bytes)
      if(expected?(await readHandle(handle)).version!==expected:(await handle.getFile()).size!==0)throw conflict()
      signal?.throwIfAborted()
      await stream.close()
    }catch(e){
      await stream.abort().catch(()=>{})
      throw e
    }
    const saved=await readHandle(await dir.getFileHandle(file))
    if(saved.version!==version)throw conflict()
    return {file,version,updated:saved.updated}
  }
  return {folder:dir.name+'/',id,authorize,saveGlb,list,read,readMesh,save}
}
