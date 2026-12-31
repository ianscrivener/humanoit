import {dataImageHeader} from '../platform/image-header.js'
// Keep the original compressed pixels and color profile when orientation is
// already upright. Only a nontrivial/unknown EXIF orientation requires a
// browser-decoded raster. Never fall back to transmitting the original photo.
const ascii=(bytes,start,end)=>String.fromCharCode(...bytes.subarray(start,end))
const fail=()=>{throw Error('Could not prepare this reference for cloud generation. Choose another PNG or JPEG.')}
const pngSignature=[137,80,78,71,13,10,26,10]
const pngColor=new Set(['cHRM','gAMA','iCCP','sBIT','sRGB','tRNS','cICP','mDCv','cLLi','pHYs','bKGD'])
const limit=19e6

// EXIF embeds a TIFF IFD, in either byte order. Unknown or malformed
// orientation must use the actual browser decoder, not a guessed rotation.
function uprightExif(bytes){
  try{
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    const order=ascii(bytes,0,2),little=order==='II'
    if(!little&&order!=='MM'||view.getUint16(2,little)!==42)return false
    const start=view.getUint32(4,little),count=view.getUint16(start,little)
    if(start+2+12*count+4>bytes.length)return false
    for(let i=0;i<count;i++){
      const p=start+2+i*12
      if(view.getUint16(p,little)!==0x112)continue
      return view.getUint16(p+2,little)===3&&view.getUint32(p+4,little)===1&&view.getUint16(p+8,little)===1
    }
    return true
  }catch{return false}
}

function png(bytes){
  if(!pngSignature.every((value,i)=>bytes[i]===value))fail()
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),parts=[bytes.subarray(0,8)]
  let p=8,changed=false,raster=false,animated=false
  while(p+12<=bytes.length){
    const size=view.getUint32(p),end=p+12+size,tag=ascii(bytes,p+4,p+8)
    if(end>bytes.length)fail()
    if(tag==='eXIf'&&!uprightExif(bytes.subarray(p+8,end-4)))raster=true
    if(tag==='acTL')animated=true
    // Keep critical image chunks plus color and transparency information.
    // Animated PNG frame data changes the image; keep it intact as well.
    const keep=(bytes[p+4]&32)===0||pngColor.has(tag)||['acTL','fcTL','fdAT'].includes(tag)
    if(keep)parts.push(bytes.subarray(p,end))
    else changed=true
    p=end
    if(tag==='IEND'){
      if(animated&&raster)throw Error('Choose a still image to apply photo orientation for cloud generation.')
      return {parts,changed:changed||p!==bytes.length,raster}
    }
  }
  fail()
}

function jpeg(bytes){
  if(bytes[0]!==255||bytes[1]!==216)fail()
  const parts=[bytes.subarray(0,2)]
  let p=2,changed=false,raster=false,scan=false
  while(p<bytes.length){
    const start=p
    if(scan){
      // Entropy data can contain stuffed FF bytes and restart markers. Only
      // non-stuffed/non-restart markers end a scan (including progressive JPEG).
      while(p<bytes.length){
        if(bytes[p++]!==255)continue
        const marker=p-1
        while(bytes[p]===255)p++
        if(bytes[p]===0||bytes[p]>=208&&bytes[p]<=215){p++;continue}
        p=marker;break
      }
      parts.push(bytes.subarray(start,p));scan=false
      continue
    }
    if(bytes[p++]!==255)fail()
    while(bytes[p]===255)p++
    const marker=bytes[p++]
    if(marker===217){parts.push(bytes.subarray(start,p));return {parts,changed:changed||p!==bytes.length,raster}}
    if(p+2>bytes.length)fail()
    const size=bytes[p]*256+bytes[p+1],end=p+size,data=p+2
    if(size<2||end>bytes.length)fail()
    const app=marker>=224&&marker<=239
    if(marker===225&&ascii(bytes,data,Math.min(end,data+6))==='Exif\0\0'&&!uprightExif(bytes.subarray(data+6,end)))raster=true
    // Keep only recognized color encodings, not EXIF, XMP, IPTC, comments
    // or private application segments. Standard JFIF has no user metadata;
    // embedded thumbnails are dropped to avoid carrying another photo.
    const jfif=marker===224&&end-data>=14&&ascii(bytes,data,data+5)==='JFIF\0'
    const icc=marker===226&&end-data>=14&&ascii(bytes,data,data+12)==='ICC_PROFILE\0'
    const adobe=marker===238&&end-data===12&&ascii(bytes,data,data+5)==='Adobe'
    if(jfif&&end-data>14){
      const header=new Uint8Array(18)
      header.set([255,224,0,16]);header.set(bytes.subarray(data,data+14),4)
      header[16]=header[17]=0;parts.push(header);changed=true
    }else if((!app&&marker!==254)||jfif||icc||adobe)parts.push(bytes.subarray(start,end))
    else changed=true
    p=end
    scan=marker===218
  }
  fail()
}

function dataUrl(parts,type){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result)
    reader.onerror=()=>reject(Error('Could not prepare this reference for cloud generation.'))
    reader.readAsDataURL(new Blob(parts,{type}))
  })
}

export async function providerImage(src){
  if(!src)return src
  const {format,type,encoded}=dataImageHeader(src,{maxEncoded:Math.ceil(limit/3)*4+23,maxBytes:limit,maxPixels:48e6})
  if(format!=='png'&&format!=='jpeg')fail()
  const bytes=Uint8Array.from(atob(encoded),ch=>ch.charCodeAt(0))
  const result=format==='png'?png(bytes):jpeg(bytes)
  let clean=src
  if(result.raster){
    const image=new Image()
    image.src=src
    await image.decode()
    // Browser decoding applies EXIF (including mirror orientations).
    // Encode those displayed pixels losslessly without copying metadata.
    if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth>16384||image.naturalHeight>16384||image.naturalWidth>48e6/image.naturalHeight)throw Error('Choose a cloud reference up to 48 megapixels.')
    const canvas=document.createElement('canvas')
    canvas.width=image.naturalWidth;canvas.height=image.naturalHeight
    try{
      const ctx=canvas.getContext('2d')
      if(!ctx)fail()
      ctx.drawImage(image,0,0)
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
      if(!blob)fail()
      if(blob.size>limit)throw Error('The oriented reference is over 19 MB without photo metadata. Choose a smaller reference.')
      clean=await dataUrl([blob],'image/png')
    }finally{canvas.width=canvas.height=0}
  }else if(result.changed){
    if(result.parts.reduce((size,part)=>size+part.byteLength,0)>limit)throw Error('Choose a cloud reference under 19 MB.')
    clean=await dataUrl(result.parts,type)
  }
  if(clean.length>Math.ceil(limit/3)*4+23)throw Error('Choose a cloud reference under 19 MB.')
  return clean
}
