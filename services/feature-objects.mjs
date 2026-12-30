import {managed} from './package-catalog.mjs'
import files from './pack-files.json' with {type:'json'}
import {libraryObjects,objectName} from './content-catalog.mjs'

// Managed anatomy downloads include conversion inputs. Browsers consume
// only the pinned, processed atlases.
export const featureObjects=Object.freeze(Object.fromEntries(['face','pose','anatomy','lowerLeg'].map(id=>{
  const item=managed[id]
  const {bytes,sha256}=item.key?files[item.key]:item
  return [id,Object.freeze({bytes,sha256,title:item.title})]
})))
export const webObjects=new Map([...libraryObjects,...Object.values(featureObjects).map(pin=>[objectName(pin),pin])])
