import {deflateSync,crc32} from 'node:zlib'
export function pngTexture(width,height,value=0){
 const chunk=(type,data)=>{
  const name=Buffer.from(type),size=Buffer.alloc(4),check=Buffer.alloc(4)
  size.writeUInt32BE(data.length);check.writeUInt32BE(crc32(Buffer.concat([name,data])))
  return Buffer.concat([size,name,data,check])
 }
 const header=Buffer.alloc(13)
 header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=0
 const raw=Buffer.alloc((width+1)*height)
 for(let y=0;y<height;y++)raw.fill(value,y*(width+1)+1,(y+1)*(width+1))
 return 'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]).toString('base64')
}
