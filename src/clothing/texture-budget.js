import {dataImageHeader} from '../platform/image-header.js'
// Bound the actual decoded raster, not just the compressed data URI.
export const maxMapSide=4096,maxEncodedMaps=24e6,maxDecodedMaps=512*1024*1024
export function textureDimensions(uri){
  try{
    const {width,height}=dataImageHeader(uri,{maxEncoded:maxEncodedMaps,maxBytes:Math.ceil(maxEncodedMaps/4)*3,maxSide:maxMapSide,maxPixels:maxMapSide**2})
    return {width,height}
  }catch{throw Error('Invalid garment texture or dimensions above 4096 px.')}
}
export function rgbaMipBytes(w,h){
 let bytes=0
 for(;;){bytes+=4*w*h;if(w===1&&h===1)return bytes;w=Math.max(1,w>>1);h=Math.max(1,h>>1)}
}
// Keep the admission check and the actual shader texture cache on the same
// key and sampler contract. A cutout has only its base level, not a mip chain.
export const rigidShoeMaterial=(type,region)=>type==='projectShoes'||type==='projectProp'&&region==='shoe'
export function garmentTextureRole(key,settings,rigidShoe=false){
 if(key==='colorMap'||key==='emissionMap')return 'color'
 return key==='opacityMap'&&settings?.opacity===1&&
  (settings.opacityCutout===true||rigidShoe&&settings.shader==='leather')?'cutout':'data'
}
export function decodedTextureBudget(storedSize){
 const images=new Map(),resources=new Set()
 let bytes=0
 function check(uri){
  if(!images.has(uri))images.set(uri,textureDimensions(uri))
  return images.get(uri)
 }
 function material(m,{type,region,maps}={}){
  for(const [key,value] of Object.entries(m)){
   if(typeof value!=='string')continue
   const uri=maps&&/^@map:\d+$/.test(value)?maps[Number(value.slice(5))]:value
   if(typeof uri!=='string')continue
   const size=uri.startsWith('data:image/')?check(uri):storedSize?.(key,uri)
   if(!size)continue
   const {width,height}=size
   // Every stored garment region counts, even if hidden. Shared exact
   // URI/role resources are counted once; role changes are rechecked on
   // pack/open, and the renderer releases the old binding before reassigning.
   const role=garmentTextureRole(key,m,rigidShoeMaterial(type,region)),id=role+':'+uri
   if(resources.has(id))continue
   resources.add(id);bytes+=role==='cutout'?4*width*height:rgbaMipBytes(width,height)
   if(bytes>maxDecodedMaps)throw Error('Garment textures exceed the decoded project budget (512 MiB RGBA texture levels).')
  }
 }
 return {check,material,get bytes(){return bytes}}
}
