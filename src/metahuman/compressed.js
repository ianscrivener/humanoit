// The compressed buffer container of editor bulk data: a 64 byte big-endian
// header, a table of block sizes and the blocks. Stored (method 0) buffers, and
// blocks as long as their unpacked size, are copied here. The other blocks go to
// a decompressor supplied by the caller.
const magic=0xb7756362
export const maxRawSize=256*2**20
const check=(ok,label)=>{if(!ok)throw Error('Damaged compressed data · '+label)}
const number=(v,at)=>{const n=Number(v.getBigUint64(at));check(Number.isSafeInteger(n),'size');return n}

// Puts the whole buffer together: blocks as long as their unpacked size are
// taken as they are, the others in order from unpacked.
function join(blocks,size,unpacked){
  const out=new Uint8Array(size)
  let p=0,q=0
  for(const {data,rawSize} of blocks){
    out.set(data.length===rawSize?data:unpacked.subarray(q,q+=rawSize),p)
    p+=rawSize
  }
  return out
}

// decompress({method, compressor, blocks:[{data, rawSize}], rawSize, rawHash})
// gets the compressed blocks only, and rawSize is their sum. It returns their
// bytes one after another, or {data, hashChecked} when it also verified
// rawHash. rawHash is left out when some blocks were stored as they are.
// checked is true only when the whole buffer was verified.
export async function readCompressed(a,decompress,limit=maxRawSize){
  check(a.length>=64,'short header')
  const v=new DataView(a.buffer,a.byteOffset,a.byteLength)
  check(v.getUint32(0)===magic,'header')
  const method=a[8],compressor=a[9],exponent=a[11],count=v.getUint32(12)
  const rawSize=number(v,16),total=number(v,24),rawHash=a.slice(32,64)
  check(total===a.length,'stored size')
  check(rawSize>0&&rawSize<=limit,'unpacked size is out of range')
  if(method===0){
    check(a.length===64+rawSize,'stored size')
    return {data:a.slice(64),rawHash,checked:null}
  }
  check(exponent>=10&&exponent<=30&&count===Math.ceil(rawSize/2**exponent),'block layout')
  let p=64+4*count
  check(p<=a.length,'block table')
  const blocks=Array.from({length:count},(_,i)=>{
    const size=v.getUint32(64+4*i),unpacked=Math.min(2**exponent,rawSize-i*2**exponent)
    check(size>0&&size<=unpacked&&p+size<=a.length,'block size')
    const data=a.subarray(p,p+=size)
    return {data,rawSize:unpacked}
  })
  check(p===a.length,'trailing bytes')
  const packed=blocks.filter(b=>b.data.length<b.rawSize)
  if(!packed.length)return {data:join(blocks,rawSize),rawHash,checked:null}
  if(!decompress)throw Error('No decompressor is available.')
  const whole=packed.length===blocks.length,size=packed.reduce((n,b)=>n+b.rawSize,0)
  let result
  try{result=await decompress({method,compressor,blocks:packed,rawSize:size,...whole&&{rawHash}})}
  catch(e){throw Error('Decompression failed · '+(e?.message??e))}
  let data=result?.data??result
  check(data instanceof Uint8Array&&data.length===size,'decompressor returned a wrong size')
  if(!whole)return {data:join(blocks,rawSize,data),rawHash,checked:false}
  // The caller changes pixels in place, so take a private copy of a view.
  if(data.byteOffset||data.buffer.byteLength!==data.length)data=new Uint8Array(data)
  return {data,rawHash,checked:result.hashChecked===true}
}
