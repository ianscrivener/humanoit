import {strToU8,zlibSync,Zlib} from 'fflate'

// Write raw linear texels without a canvas color transform, alpha
// premultiplication or a PNG profile. Accept grayscale and RGB, 8 or 16 bits per channel.
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let j=0;j<8;j++)i=(i>>>1)^(i&1?0xedb88320:0)
  return i
})
export function linearPng(pixels,width,height,channels=1){
  if(!Number.isSafeInteger(width)||width<1||!Number.isSafeInteger(height)||height<1||
      ![1,3].includes(channels)||pixels.length!==width*height*channels)
    throw Error('Invalid linear texture.')
  const stride=width*channels,rows=new Uint8Array((stride+1)*height)
  for(let y=0;y<height;y++)rows.set(pixels.subarray(y*stride,(y+1)*stride),y*(stride+1)+1)
  return png(zlibSync(rows,{level:4}),width,height,channels,8)
}

// Render sparse high-precision maps in horizontal strips. Only one strip
// needs both native and PNG (network order) copies in memory at a time.
export function linearPngStrips(size,channels,bits,fill){
  if(!Number.isSafeInteger(size)||size<1||![1,3].includes(channels)||![8,16].includes(bits))
    throw Error('Invalid linear texture.')
  const lines=64,n=size*channels,stride=n*bits/8+1
  const pixels=bits===16?new Uint16Array(n*lines):new Uint8Array(n*lines)
  const rows=new Uint8Array(stride*lines),chunks=[]
  const stream=new Zlib({level:1},part=>chunks.push(part))
  for(let y=0;y<size;y+=lines){
    const end=Math.min(size,y+lines)
    pixels.fill(0)
    fill(pixels,y,end)
    for(let j=0;j<end-y;j++){
      let k=j*stride+1
      if(bits===16){
        for(let i=n*j;i<n*(j+1);i++){
          rows[k++]=pixels[i]>>>8
          rows[k++]=pixels[i]&255
        }
      }else rows.set(pixels.subarray(j*n,(j+1)*n),k)
    }
    stream.push(rows.subarray(0,(end-y)*stride),end===size)
  }
  const compressed=new Uint8Array(chunks.reduce((n,v)=>n+v.length,0))
  let offset=0
  for(const part of chunks){compressed.set(part,offset);offset+=part.length}
  return png(compressed,size,size,channels,bits)
}

function png(compressed,width,height,channels,bits){
  const out=new Uint8Array(8+3*12+13+compressed.length),view=new DataView(out.buffer)
  out.set([137,80,78,71,13,10,26,10])
  let pos=8
  function chunk(name,data){
    view.setUint32(pos,data.length)
    out.set(strToU8(name),pos+4)
    out.set(data,pos+8)
    const end=pos+8+data.length
    let crc=0xffffffff
    for(let i=pos+4;i<end;i++)crc=(crc>>>8)^crcTable[(crc^out[i])&255]
    view.setUint32(end,~crc)
    pos=end+4
  }
  const header=new Uint8Array(13),dimensions=new DataView(header.buffer)
  dimensions.setUint32(0,width)
  dimensions.setUint32(4,height)
  header.set([bits,channels===1?0:2],8)
  chunk('IHDR',header)
  chunk('IDAT',compressed)
  chunk('IEND',new Uint8Array())
  return out
}
