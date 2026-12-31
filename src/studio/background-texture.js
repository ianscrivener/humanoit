import * as T from 'three'
import {environmentTexture} from './environment-texture.js'
import {backgroundDimensions,backgroundFileLimit,backgroundKind} from './background-settings.js'

// Preflight panorama dimensions before a decoder allocates decompressed pixels.
// EXR supports ordinary single-part files; reject multipart/deep files.
export function panoramaSize(bytes,format){
  if(format==='hdr'){
    const header=new TextDecoder().decode(bytes.subarray(0,65536))
    const match=header.match(/(?:^|\n)-Y (\d+) \+X (\d+)\r?\n/)
    if(!/^#\?(RADIANCE|RGBE)\b/.test(header)||!match)throw Error('Invalid Radiance HDR panorama.')
    return {width:+match[2],height:+match[1]}
  }
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  if(bytes.length<12||v.getUint32(0,true)!==20000630||v.getUint8(4)!==2||v.getUint8(5)&0x18)
    throw Error('Use a single-part, non-deep OpenEXR panorama.')
  let p=8
  const limit=Math.min(bytes.length,65536),str=()=>{
    const start=p
    while(p<limit&&bytes[p])p++
    if(p>=limit)throw Error('Invalid EXR header.')
    return new TextDecoder().decode(bytes.subarray(start,p++))
  }
  while(p<limit&&bytes[p]){
    const name=str(),type=str()
    if(p+4>limit)break
    const size=v.getUint32(p,true);p+=4
    if(size>limit-p)break
    if(name==='dataWindow'&&type==='box2i'&&size===16)
      return {width:v.getInt32(p+8,true)-v.getInt32(p,true)+1,height:v.getInt32(p+12,true)-v.getInt32(p+4,true)+1}
    p+=size
  }
  throw Error('Invalid EXR data window.')
}

// Read raster dimensions before asking the native decoder to allocate.
export function rasterSize(bytes,format){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  if(format==='png'){
    if(bytes.length<24||view.getUint32(0)!==0x89504e47||view.getUint32(4)!==0x0d0a1a0a||view.getUint32(12)!==0x49484452)
      throw Error('Invalid PNG background.')
    return {width:view.getUint32(16),height:view.getUint32(20)}
  }
  if(bytes.length<4||view.getUint16(0)!==0xffd8)throw Error('Invalid JPEG background.')
  let p=2
  while(p+4<=bytes.length&&bytes[p]===255){
    while(p<bytes.length&&bytes[p]===255)p++
    const marker=bytes[p++]
    if(marker===0xda||marker===0xd9||p+2>bytes.length)break
    const size=view.getUint16(p)
    if(size<2||p+size>bytes.length)break
    if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&size>=8)
      return {width:view.getUint16(p+5),height:view.getUint16(p+3)}
    p+=size
  }
  throw Error('JPEG background has no supported frame header.')
}

export async function decodeBackground(bytes,format,maxSize){
  if(!bytes.byteLength||bytes.byteLength>backgroundFileLimit(format))throw Error('The background exceeds its file-size limit.')
  if(backgroundKind(format)==='panorama'){
    const {width,height}=panoramaSize(bytes,format)
    backgroundDimensions(width,height,format)
    const Loader=format==='hdr'?(await import('three/addons/loaders/HDRLoader.js')).HDRLoader:
      (await import('three/addons/loaders/EXRLoader.js')).EXRLoader
    const parsed=new Loader().parse(bytes.byteOffset===0&&bytes.byteLength===bytes.buffer.byteLength?bytes.buffer:bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))
    if(parsed.width!==width||parsed.height!==height||!parsed.data)throw Error('Invalid panorama pixel data.')
    const texture=new T.DataTexture(parsed.data,width,height,parsed.format??T.RGBAFormat,parsed.type??T.HalfFloatType)
    texture.colorSpace=parsed.colorSpace??T.LinearSRGBColorSpace
    texture.flipY=format==='hdr'
    texture.mapping=T.EquirectangularReflectionMapping
    texture.minFilter=texture.magFilter=T.LinearFilter
    texture.needsUpdate=true
    // Preserve the original asset dimensions and bytes for project/library
    // export, but never upload a 1 GiB RGBA16F panorama to WebGL.
    const cap=Math.min(8192,2**Math.floor(Math.log2(maxSize??8192)))
    const display=width>cap?environmentTexture(texture,cap):texture
    if(display!==texture)texture.dispose()
    return {texture:display,width,height,bytes:display.image.data.byteLength}
  }
  const png=bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71
  const jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255
  if(format==='png'?!png:!jpeg)throw Error('The background file does not match its image extension.')
  const size=rasterSize(bytes,format)
  backgroundDimensions(size.width,size.height,format,maxSize)
  // Decode only local user-selected raster data. A canvas source preserves
  // the same orientation across browser JPEG and PNG decoders.
  const bitmap=await createImageBitmap(new Blob([bytes],{type:png?'image/png':'image/jpeg'}))
  try{
    const {width,height}=bitmap
    backgroundDimensions(width,height,format,maxSize)
    const canvas=document.createElement('canvas')
    canvas.width=width;canvas.height=height
    const ctx=canvas.getContext('2d',{alpha:false})
    ctx.drawImage(bitmap,0,0)
    const texture=new T.CanvasTexture(canvas)
    texture.colorSpace=T.SRGBColorSpace
    return {texture,width,height,bytes:width*height*4}
  }finally{bitmap.close()}
}

// Match a screen-space cover crop; preserve registration for view offsets.
export function coverTransform(width,height,viewportWidth,viewportHeight,view){
  const w=view?.enabled?view.fullWidth:viewportWidth,h=view?.enabled?view.fullHeight:viewportHeight
  const scale=Math.max(w/width,h/height)
  const x=w/(width*scale),y=h/(height*scale)
  if(!view?.enabled)return {x,y,u:(1-x)/2,v:(1-y)/2}
  return {x:x*view.width/w,y:y*view.height/h,
    u:(1-x)/2+x*view.offsetX/w,v:(1-y)/2+y*(h-view.offsetY-view.height)/h}
}
