// Source pixels of a Texture2D asset: a single image, stored either plain or as
// differences from the row above. The skin textures of a character are BGRA8.
// A material of clothing may also use G8 and RGBA16.
import {readPackage,readProperties,readPayload} from './uasset.js'
import {readCompressed,maxRawSize} from './compressed.js'
import {blake3} from './blake3.js'

const maxSide=8192
const check=(ok,label)=>{if(!ok)throw Error('Unsupported texture · '+label)}
const layouts={
  TSF_BGRA8:{bytes:4,channels:4,depth:8},
  TSF_G8:{bytes:1,channels:1,depth:8},
  TSF_RGBA16:{bytes:8,channels:4,depth:16}
}
// A 16 bit difference is stored with this added.
const bias16=0x8080

// Settings that change the picture the engine builds from the source, with their
// defaults. None of them is applied here.
const defaults={bFlipGreenChannel:false,bChromaKeyTexture:false,CompositeTexture:null,AdjustBrightness:1,
  AdjustBrightnessCurve:1,AdjustSaturation:1,AdjustRGBCurve:1,AdjustMaxAlpha:1,AdjustVibrance:0,AdjustHue:0,AdjustMinAlpha:0}

export function textureInfo(props){
  const s=props.Source??{},blocks=s.Blocks??[]
  return {width:s.SizeX,height:s.SizeY,slices:s.NumSlices??1,mips:s.NumMips??1,blocks:Array.isArray(blocks)?blocks.length:1,
    format:s.Format??'unknown',compression:s.CompressionFormat??'TSCF_None',
    settings:props.CompressionSettings??'TC_Default',srgb:props.SRGB!==false,
    changed:Object.keys(defaults).filter(k=>props[k]!==undefined&&props[k]!==defaults[k])}
}

function checkImage({width,height,slices,mips,blocks,format,compression},formats){
  check(Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0&&width<=maxSide&&height<=maxSide,'size')
  check(formats.includes(format),'source format '+format)
  check(compression==='TSCF_None'||compression==='TSCF_UEDELTA','source compression '+compression)
  check(slices===1&&mips===1&&!blocks,'layers, mips or tiles')
}
// What a skin texture of a character may be, and what any texture which is read
// here may be.
export const checkTexture=info=>checkImage(info,['TSF_BGRA8'])
export const checkSource=info=>checkImage(info,Object.keys(layouts))

// The difference rule restarts in tiles: the first row of a tile is stored as
// is. Small images are one tile. Larger ones are cut into runs of rows, and
// images wider than 4096 bytes into columns as well. stored is the number of
// bytes of one pixel.
export function deltaTiles(width,height,stored=4){
  const rows=w=>Math.ceil(height/Math.max(1,Math.floor(w*height/32768)))
  if(width*height<=136*136)return [{from:0,to:width,rows:height}]
  const stride=width*stored
  if(stride<=4096)return [{from:0,to:width,rows:rows(width)}]
  const parts=Math.ceil(stride/4096)
  // A column is a whole number of 64 byte steps.
  const column=Math.ceil(Math.floor((stride+Math.floor(parts/2))/parts)/64)*(64/stored)
  const tiles=[]
  for(let from=0;from<width;from+=column){
    const to=Math.min(width,from+column)
    tiles.push({from,to,rows:rows(to-from)})
  }
  return tiles
}

// Turns the stored bytes into pixels, in place where their alignment allows:
// {data, channels, depth}. BGRA8 becomes RGBA, G8 one channel and RGBA16 a
// Uint16Array in RGBA order.
export function decodeSource(info,data){
  checkSource(info)
  const {width,height,compression,format}=info,{bytes,channels,depth}=layouts[format]
  check(data.length===width*height*bytes,'data size')
  const pixels=depth===8?data:
    data.byteOffset%2?new Uint16Array(data.slice().buffer):new Uint16Array(data.buffer,data.byteOffset,data.length/2)
  const bias=depth===8?0:bias16
  // Values of one pixel and of one row.
  const step=depth===8?bytes:channels,line=width*step
  if(compression==='TSCF_UEDELTA')for(const {from,to,rows} of deltaTiles(width,height,bytes))
    for(let y=1;y<height;y++){
      if(y%rows===0)continue
      // The array keeps the low 8 or 16 bits.
      for(let i=y*line+from*step,end=y*line+to*step;i<end;i++)pixels[i]+=pixels[i-line]-bias
    }
  if(format==='TSF_BGRA8')for(let i=0;i<pixels.length;i+=4){
    const blue=pixels[i]
    pixels[i]=pixels[i+2];pixels[i+2]=blue
  }
  return {data:pixels,channels,depth}
}

// Turns the stored bytes of a BGRA8 texture into RGBA pixels in place.
export function decodeTexture(info,data){
  checkTexture(info)
  return decodeSource(info,data).data
}

// Texture properties without which the pixels cannot be understood.
export const sourceField=/^Source(\.(SizeX|SizeY|NumSlices|NumMips|Blocks|Format|CompressionFormat)\b.*)?$/
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')

// One texture asset file of clothing, with every check a file of unknown origin
// needs: class, name, format, size, layers, payload id and BLAKE3. name is that
// of the asset. decompress: see compressed.js. Returns the information of
// textureInfo and {data, channels, depth}.
export async function readSharedTexture(file,{name,decompress,hash=blake3}){
  const pkg=readPackage(file)
  const item=pkg.exports.find(e=>e.cls==='Texture2D'&&e.name.toLowerCase()===name.toLowerCase())
  check(item,'the file has no texture '+name)
  const {values,unread,more}=readProperties(pkg,item)
  check(!more&&!unread.some(u=>sourceField.test(u.path)),'the source description was not read')
  const info=textureInfo(values)
  checkSource(info)
  // Virtualized pixels are not listed in the file.
  check(pkg.trailer.size===1,'the pixels are not stored in the file (virtualized data or an unexpected layout)')
  const [[id,{rawSize}]]=pkg.trailer
  check(rawSize===info.width*info.height*layouts[info.format].bytes&&rawSize<=maxRawSize,'data size')
  const out=await readCompressed(readPayload(pkg,{id,size:rawSize,flags:0}),decompress,rawSize)
  check(out.data.length===rawSize,'data size')
  check(hex(out.rawHash.subarray(0,20))===id,'payload id')
  if(out.checked!==true){
    const digest=hash(out.data)
    check(out.rawHash.every((x,i)=>x===digest[i]),'the data does not match its checksum')
  }
  return {...info,...decodeSource(info,out.data)}
}
