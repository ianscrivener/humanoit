import {blobImageHeader} from '../platform/image-header.js'

export async function imageMap(file,{maxSide=4096,maxEncoded=24e6,resize=true}={}){
  if(!['image/png','image/webp','image/jpeg'].includes(file.type))throw Error('Choose a PNG, JPEG or WebP image.')
  if(file.size>24*1024*1024)throw Error('Choose a texture smaller than 24 MB.')
  await blobImageHeader(file,{type:file.type,maxBytes:24*1024*1024,maxSide:resize?16384:maxSide})
  const bitmap=await createImageBitmap(file,{colorSpaceConversion:'none'})
  try{return encodeMapPixels(bitmap,{maxSide,maxEncoded,resize})}finally{bitmap.close()}
}

export function encodeMapPixels(bitmap,{maxSide=4096,maxEncoded=24e6,resize=true}={}){
  const canvas=document.createElement('canvas')
  try{
    if(bitmap.width>16384||bitmap.height>16384||bitmap.width>48e6/bitmap.height)throw Error('Garment texture exceeds source image dimensions.')
    if(!resize&&Math.max(bitmap.width,bitmap.height)>maxSide)throw Error('Garment texture exceeds map dimensions.')
    const scale=Math.min(1,maxSide/Math.max(bitmap.width,bitmap.height))
    canvas.width=Math.max(1,Math.round(bitmap.width*scale))
    canvas.height=Math.max(1,Math.round(bitmap.height*scale))
    const context=canvas.getContext('2d')
    context.imageSmoothingQuality='high'
    context.drawImage(bitmap,0,0,canvas.width,canvas.height)
    const src=canvas.toDataURL('image/png')
    if(src.length>maxEncoded)throw Error('This texture exceeds the map limit. Try a smaller image.')
    return src
  }finally{canvas.width=canvas.height=0}
}
