// Inspect at most one MiB of encoded headers before allocating a complete
// payload or asking a browser codec to decode. This is a resource gate, not
// proof of a well-formed raster; callers still use the actual codec.
export const imageHeaderBytes=1024*1024
const ascii=(b,p,s)=>[...s].every((c,i)=>b[p+i]===c.charCodeAt(0))
const invalid=()=>{throw Error('Invalid image header or dimensions.')}
const sof=new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf])
export function imageHeader(b,{type,maxSide=16384,maxPixels=48e6}={}){
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength)
  let width,height,format
  if(b.length>=33&&b[0]===137&&ascii(b,1,'PNG\r\n\x1a\n')&&v.getUint32(8)===13&&ascii(b,12,'IHDR')){
    format='png';width=v.getUint32(16);height=v.getUint32(20)
  }else if(b.length>=4&&b[0]===255&&b[1]===216){
    format='jpeg';let p=2
    while(p+3<b.length&&p<imageHeaderBytes){
      if(b[p++]!==255)invalid()
      while(p<b.length&&b[p]===255)p++
      const marker=b[p++]
      if(marker===0xda||marker===0xd9||marker===0||marker===undefined)break
      if(marker===1||marker>=0xd0&&marker<=0xd7)continue
      if(p+2>b.length)break
      const size=v.getUint16(p)
      if(size<2||p+size>b.length)break
      if(sof.has(marker)&&size>=8){height=v.getUint16(p+3);width=v.getUint16(p+5);break}
      p+=size
    }
  }else if(b.length>=25&&ascii(b,0,'RIFF')&&ascii(b,8,'WEBP')){
    format='webp';const size=v.getUint32(16,true)
    if(b.length>=30&&ascii(b,12,'VP8X')&&size===10){
      if(b[20]&2)throw Error('Use a still image.')
      width=1+b[24]+256*b[25]+65536*b[26];height=1+b[27]+256*b[28]+65536*b[29]
    }else if(b.length>=30&&ascii(b,12,'VP8 ')&&size>=10&&b[23]===157&&b[24]===1&&b[25]===42){
      width=v.getUint16(26,true)&16383;height=v.getUint16(28,true)&16383
    }else if(ascii(b,12,'VP8L')&&size>=5&&b[20]===47){
      const n=v.getUint32(21,true);width=1+(n&16383);height=1+((n>>>14)&16383)
    }
  }
  if(!width||!height||type&&type!=='image/'+format)invalid()
  if(width>maxSide||height>maxSide||width>maxPixels/height)throw Error(`Image exceeds ${maxSide} px per side or ${maxPixels/1e6} megapixels.`)
  return {width,height,format}
}
export async function blobImageHeader(blob,{maxBytes,...options}){
  if(!Number.isSafeInteger(blob.size)||blob.size<1||blob.size>maxBytes)throw Error('Image exceeds the encoded byte limit.')
  return imageHeader(new Uint8Array(await blob.slice(0,imageHeaderBytes).arrayBuffer()),options)
}
export function base64ImageHeader(encoded,{maxBytes,...options}){
  // Check length before regex, slicing or atob. Standard image data URLs use
  // complete groups of four, and padding contributes no decoded bytes.
  if(typeof encoded!=='string'||!encoded.length||encoded.length>Math.ceil(maxBytes/3)*4||encoded.length%4)throw Error('Invalid or oversized encoded image.')
  const padding=encoded.endsWith('==')?2:encoded.endsWith('=')?1:0
  if(encoded.length/4*3-padding>maxBytes||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw Error('Invalid or oversized encoded image.')
  // Decode only complete base64 quanta. Truncate to the same byte bound as a Blob.
  const prefix=atob(encoded.slice(0,Math.ceil(imageHeaderBytes/3)*4))
  return imageHeader(Uint8Array.from(prefix.slice(0,imageHeaderBytes),c=>c.charCodeAt(0)),options)
}
export function dataImageHeader(uri,{maxEncoded,maxBytes,...options}){
  if(typeof uri!=='string'||uri.length>maxEncoded)throw Error('Invalid or oversized image data URL.')
  const match=/^data:image\/(png|jpeg|webp);base64,/.exec(uri)
  if(!match)invalid()
  const encoded=uri.slice(match[0].length)
  return {...base64ImageHeader(encoded,{maxBytes,type:'image/'+match[1],...options}),type:'image/'+match[1],encoded}
}
