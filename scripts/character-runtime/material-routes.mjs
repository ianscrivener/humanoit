import {lstat,readFile,readdir,realpath} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {join,resolve} from 'node:path'
import {maskNames} from '../../src/portrait/mask-source.js'
import {componentRoute} from '../../src/character/components.js'

export async function mountMaterials(home,routes,fitted=false){
  const dir=resolve(home,'PrivateAssets/Materials')
  if(await realpath(dir)!==dir)throw Error('Unexpected material directory')
  const allow=new Map(['foot.gz','lining.bin',...maskNames.map(id=>'makeup-'+id+'.gz')].map(k=>[k,componentRoute+k]))
  const entries=await readdir(dir)
  if(entries.length!==allow.size+1+Number(fitted)||entries.includes('Fitted')!==fitted)
    throw Error('Unexpected material inventory')
  const read=async name=>{
    const path=join(dir,name),s=await lstat(path)
    if(!s.isFile()||s.nlink!==1||s.size>64000000)throw Error('Invalid material')
    return readFile(path)
  }
  const hashes=JSON.parse(await read('manifest.json'))
  for(const [name,path] of allow){
    const bytes=await read(name)
    if(createHash('sha256').update(bytes).digest('hex')!==hashes[name])throw Error('Material mismatch '+name)
    routes.set(name==='foot.gz'?'/library/'+hashes[name]:path,bytes)
  }
  const sha256=hashes['foot.gz']
  return {sha256,bytes:routes.get('/library/'+sha256).length}
}
