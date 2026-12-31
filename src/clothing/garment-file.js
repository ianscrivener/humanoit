import {base64ImageHeader,dataImageHeader} from '../platform/image-header.js'
import {encodeMapPixels} from './image-map.js'
import {normalizeWardrobe,packWardrobe} from './wardrobe.js'
import {storedMapIds} from './stored-maps.js'
import {materialFields} from './shader-settings.js'
import {maxDecodedMaps,maxEncodedMaps,maxMapSide} from './texture-budget.js'

// Only these deliberate messages are safe to return to a remote client.
export class GarmentFileError extends Error {}

export function byteArray(binary){
  const bytes=new Uint8Array(binary.length)
  for(let i=0;i<bytes.length;i++)bytes[i]=binary.charCodeAt(i)
  return bytes
}

export async function decodeMap(encoded,header,options){
  const maxSide=options?.maxSide??maxMapSide,maxEncoded=options?.maxEncoded??maxEncodedMaps
  let dimensions
  try{
    const limits={maxEncoded,maxBytes:Math.ceil(maxEncoded/4)*3,maxSide,maxPixels:maxSide**2}
    if(typeof encoded!=='string'||encoded.length+(header===undefined?0:header.length+1)>maxEncoded)throw Error('Invalid or oversized encoded image.')
    const match=header===undefined?null:/^data:image\/(png|jpeg|webp);base64$/.exec(header)
    if(header!==undefined&&!match)throw Error('Invalid garment image header.')
    dimensions=base64ImageHeader(encoded,{...limits,type:match?'image/'+match[1]:undefined})
  }catch(e){throw new GarmentFileError('Invalid garment image format or dimensions; use a map up to '+maxSide+' px per side. '+e.message)}
  const mime=dimensions.format,buffer=byteArray(atob(encoded))
  const bitmap=await createImageBitmap(new Blob([buffer],{type:'image/'+mime}),{colorSpaceConversion:'none'}).catch(()=>null)
  if(!bitmap)throw new GarmentFileError('Could not decode a garment texture.')
  const {width,height}=bitmap
  try{
    if(Math.max(width,height)>maxSide)throw new GarmentFileError('Use a map up to '+maxSide+' px per side.')
    return {width,height,mime,...(options&&{uri:encodeMapPixels(bitmap,options)})}
  }finally{bitmap.close()}
}

// New standalone imports re-encode pixels once per distinct input. Opening
// a saved project uses normalizeWardrobe directly and preserves its bytes.
export async function readGarmentFile(data,{signal,maxMaps=Infinity,maxPixels=maxDecodedMaps/4}={}){
  if(!Array.isArray(data?.items)||data.items.length!==1)
    throw new GarmentFileError('Upload one saved .garment.json with exactly one item.')
  if(data.maps?.length>maxMaps)throw new GarmentFileError('Use up to '+maxMaps+' distinct garment maps.')
  const wardrobe=normalizeWardrobe(data)
  const item=wardrobe.items[0]
  if(storedMapIds([item]).length)
    throw new GarmentFileError('Stored map references cannot be imported separately. Open the original project instead.')
  for(const [region,{material}] of Object.entries(item.regions)){
    const original=data.items[0].regions?.[region]?.material
    for(const {type,key} of materialFields(material.shader,material.knitVersion)){
      if(type==='texture'&&original?.[key]&&!material[key])
        throw new GarmentFileError('Use embedded PNG, JPEG or WebP garment maps. Paths and external images cannot be imported.')
    }
  }
  // The native importer resolves map references and filters material fields.
  // Check the remaining embedded raster data before the renderer sees it.
  const {maps=[]}=packWardrobe(wardrobe)
  if(maps.length>maxMaps)throw new GarmentFileError('Use up to '+maxMaps+' distinct garment maps.')
  let declaredPixels=0
  for(const map of maps){
    signal?.throwIfAborted()
    const {width,height}=dataImageHeader(map,{maxEncoded:maxEncodedMaps,maxBytes:18e6,maxSide:maxMapSide,maxPixels:maxMapSide**2})
    declaredPixels+=width*height
    if(declaredPixels>maxPixels)throw new GarmentFileError('Use garment maps up to 4096 px and '+maxPixels/1e6+' megapixels total.')
  }
  let pixels=0,encoded=0
  const sanitized=new Map(),outputs=new Set()
  for(const map of maps){
    signal?.throwIfAborted()
    const split=map.indexOf(','),header=map.slice(0,split),payload=map.slice(split+1)
    const {width,height,uri}=await decodeMap(payload,header,{maxSide:maxMapSide,maxEncoded:maxEncodedMaps,resize:false})
    signal?.throwIfAborted()
    if(!outputs.has(uri)){
      encoded+=uri.length
      if(encoded>maxEncodedMaps)throw new GarmentFileError('Garment textures exceed the project budget.')
      outputs.add(uri)
    }
    sanitized.set(map,uri)
    pixels+=width*height
    if(Math.max(width,height)>maxMapSide||pixels>maxPixels)
      throw new GarmentFileError('Use garment maps up to 4096 px and '+maxPixels/1e6+' megapixels total.')
  }
  for(const {material} of Object.values(item.regions))for(const [key,value] of Object.entries(material))
    if(sanitized.has(value))material[key]=sanitized.get(value)
  packWardrobe(wardrobe)
  return item
}
