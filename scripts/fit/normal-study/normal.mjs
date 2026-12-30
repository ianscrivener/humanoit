import {crc32,inflateSync} from 'node:zlib'
import {linearPng} from '../../../src/platform/linear-png.js'

// Keep the import byte-for-byte linear. In particular, no image library
// should convert the image to sRGB, premultiply normals or invert rows.
const signature=Buffer.from([137,80,78,71,13,10,26,10])
function paeth(a,b,c){
  const p=a+b-c,x=Math.abs(p-a),y=Math.abs(p-b),z=Math.abs(p-c)
  return x<=y&&x<=z?a:y<=z?b:c
}

export function decodeNormal(bytes){
  const png=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  if(png.length>40e6||!png.subarray(0,8).equals(signature))throw Error('Expected a PNG under 40 MB.')
  const chunks=[]
  let n=0,bpp=0,done=false
  for(let at=8;at<png.length;){
    if(at+12>png.length||done)throw Error('Invalid PNG length.')
    const len=png.readUInt32BE(at),end=at+8+len,tag=png.toString('latin1',at+4,at+8)
    if(end+4>png.length||crc32(png.subarray(at+4,end))!==png.readUInt32BE(end))
      throw Error('Damaged PNG chunk.')
    const body=png.subarray(at+8,end)
    if(tag==='IHDR'){
      if(at!==8||len!==13)throw Error('Invalid PNG header.')
      n=body.readUInt32BE(0)
      bpp=body[9]===6?4:body[9]===2?3:0
      if(body.readUInt32BE(4)!==n||n<32||n>4096||!bpp||body[8]!==8||body[10]||body[11]||body[12])
        throw Error('Use a square 32–4096 px noninterlaced RGB8 or RGBA8 normal texture.')
    }else if(!n)throw Error('PNG header missing.')
    else if(tag==='IDAT')chunks.push(body)
    else if(tag==='IEND'&&!body.length)done=true
    else if(!['pHYs','tEXt','zTXt','iTXt','tIME'].includes(tag))
      throw Error('Use an unprofiled, linear, single-frame PNG. Unsupported chunk '+tag+'.')
    at=end+4
  }
  if(!done||!chunks.length)throw Error('Incomplete PNG.')
  const stride=n*bpp+1,expected=n*stride
  const rows=inflateSync(Buffer.concat(chunks),{maxOutputLength:expected})
  if(rows.length!==expected)throw Error('Incorrect PNG scanline length.')
  const rgb=new Uint8Array(n*n*3)
  for(let y=0,j=0;y<n;y++){
    const type=rows[y*stride]
    if(type>4)throw Error('Invalid PNG filter.')
    for(let x=0,p=y*stride+1;x<n*bpp;x++,p++){
      const a=x>=bpp?rows[p-bpp]:0,b=y?rows[p-stride]:0,c=x>=bpp&&y?rows[p-bpp-stride]:0
      rows[p]+=type===1?a:type===2?b:type===3?(a+b)>>1:type===4?paeth(a,b,c):0
      if(x%bpp===3){
        if(rows[p]!==255)throw Error('Normal texture must be fully opaque.')
      }else rgb[j++]=rows[p]
    }
  }
  let active=0,maxTilt=0
  for(let j=0;j<rgb.length;j+=3){
    const x=rgb[j]/127.5-1,y=rgb[j+1]/127.5-1,z=rgb[j+2]/127.5-1
    const length=Math.sqrt(x*x+y*y+z*z)
    if(!(z>0&&Math.abs(length-1)<.025))throw Error('Invalid tangent normal at texel '+j/3+'.')
    if(Math.abs(x)>.004||Math.abs(y)>.004){
      active++
      maxTilt=Math.max(maxTilt,Math.acos(z/length)*180/Math.PI)
    }
  }
  return {size:n,rgb,active,maxTilt}
}

const pack=v=>Math.max(0,Math.min(255,Math.round((v+1)*127.5)))
const unpack=v=>v/127.5-1

// Compose onto an existing tangent map by rotating the residual from +Z
// into the base normal's frame. Keep unaffected base texels bit-exact.
export function composeNormal(base,detail,directX=false){
  if(base&&base.size!==detail.size)throw Error('Rebake at the size of the current face normal.')
  const {size,rgb}=detail
  const result=base?base.rgb.slice():rgb.slice()
  for(let j=0;j<rgb.length;j+=3){
    if(!base){
      if(directX)result[j+1]=255-rgb[j+1]
      continue
    }
    if(Math.abs(rgb[j]-127.5)<=.5&&Math.abs(rgb[j+1]-127.5)<=.5)continue
    const sign=directX?-1:1
    let x=unpack(result[j]),y=sign*unpack(result[j+1]),z=unpack(result[j+2])
    const length=Math.sqrt(x*x+y*y+z*z)
    x/=length;y/=length;z=z/length+1
    const u=-unpack(rgb[j]),v=-unpack(rgb[j+1]),w=unpack(rgb[j+2])
    const factor=(x*u+y*v+z*w)/z
    const a=x*factor-u,b=y*factor-v,c=z*factor-w
    if(c<=0)throw Error('Combined normal points behind the surface.')
    const norm=Math.sqrt(a*a+b*b+c*c)
    result[j]=pack(a/norm)
    result[j+1]=pack(sign*b/norm)
    result[j+2]=pack(c/norm)
  }
  return linearPng(result,size,size,3)
}
