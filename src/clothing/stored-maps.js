// Maps of a garment with its own skin stay in the asset store, and its materials
// name them by the SHA-256 of the PNG bytes. An ORM image serves two slots.
import {decodedTextureBudget} from './texture-budget.js'
const image=/^asset:[0-9a-f]{64}$/,orm=/^asset:[0-9a-f]{64}:orm$/
const slots={colorMap:image,normalMap:image,roughnessMap:orm,occlusionMap:orm}

export const storedMap=(slot,value)=>
  typeof value==='string'&&Object.hasOwn(slots,slot)&&slots[slot].test(value)

// The hashes which the regions and the look of the author name. It also reads
// a wardrobe file before that is checked.
export function storedMapIds(items){
  const ids=new Set()
  for(const item of items??[]){
    for(const part of [...Object.values(item?.regions??{}),item?.author]){
      for(const slot in slots){
        const value=part?.material?.[slot]
        if(storedMap(slot,value))ids.add(value.slice(6,70))
      }
    }
  }
  return [...ids]
}

// Keep only measured sizes, never the PNGs. Content hashes survive undo,
// project changes and material edits. Always recheck incoming file bytes.
const dimensions=new Map()
export function wardrobeTextureBudget(){
  return decodedTextureBudget((key,uri)=>storedMap(key,uri)&&dimensions.get(uri.slice(6,70)))
}

// The archive reader and the browser library both need this check. A saved
// browser project may reopen in a session with an empty dimensions cache.
export function measureStoredMap(id,bytes){
  const head=bytes.length>=24&&new DataView(bytes.buffer,bytes.byteOffset,24)
  // The PNG signature, then the IHDR chunk with the width and the height.
  if(!head||head.getUint32(0)!==0x89504e47||head.getUint32(4)!==0x0d0a1a0a||head.getUint32(8)!==13||head.getUint32(12)!==0x49484452||
    [16,20].some(at=>head.getUint32(at)<1||head.getUint32(at)>4096))
    throw Error('A garment map must be a PNG of 1 to 4096 pixels a side.')
  dimensions.set(id,{width:head.getUint32(16),height:head.getUint32(20)})
  return dimensions.get(id)
}

export function checkStoredMaps(files,wardrobe){
  if(!files.size)return
  if(files.size>12)throw Error('Use up to 12 stored garment maps in one project.')
  let total=0
  for(const [id,bytes] of files){
    measureStoredMap(id,bytes)
    total+=bytes.length
  }
  if(total>100e6)throw Error('Reduce garment maps to keep them under 100 MB in one project.')
  const budget=wardrobeTextureBudget()
  for(const item of wardrobe.items){
    if(item.author?.material)budget.material(item.author.material)
    for(const [region,row] of Object.entries(item.regions??{}))
      if(row?.material)budget.material(row.material,{type:item.type,region,maps:wardrobe.maps})
  }
}
