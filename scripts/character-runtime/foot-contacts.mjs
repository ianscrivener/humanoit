import {createHash} from 'node:crypto'
import {lstat,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {bindingKey} from '../../services/content-catalog.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {decodeRecord} from '../../src/character/compatibility.js'
import {importPins,importPrefix} from '../../src/character/legacy-pins.js'
import {attachmentOrder,coverPoints,fittedCover} from '../../src/extremities/foot-contacts.js'
import {legacyImports} from './legacy-imports.mjs'

export function fitFootContacts(body,fit,layout){
  const tri=attachmentOrder(body,fit.topology,layout)
  if(tri.some(i=>i>65535))throw Error('Foot attachment index overflow.')
  const record={topology:fit.topology,sha256:fit.sha256}
  for(const side of ['left','right']){
    const parts=record[side]={}
    const contacts=coverPoints(fit[side].cover,tri,side==='left'?1:-1)
    for(const [id,samples] of contacts)
      parts[id]=Uint16Array.from(samples.flatMap(({a,b,c})=>[a/3,b/3,c/3]))
    fittedCover(fit,side,record)
  }
  return record
}

// The attachment is optional. Resolve old face offsets in private storage
// once, using only an installed, catalog-verified copy of this binding.
export async function installedFootContacts(home,body){
  const pin=files[bindingKey],path=join(home,'PrivateAssets','Library',pin.sha256)
  const file=await lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(!file)return
  if(!file.isFile()||file.nlink!==1||file.size!==pin.bytes)throw Error('Invalid foot binding file.')
  const bytes=await readFile(path)
  if(createHash('sha256').update(bytes).digest('hex')!==pin.sha256)throw Error('Damaged foot binding.')
  const layout=await legacyImports(home)(importPrefix+importPins['layout-combined'][1])
  if(layout)return fitFootContacts(body,JSON.parse(bytes),await decodeRecord(layout))
}
