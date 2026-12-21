import {unzip} from 'fflate'
import {maxPerformanceSeconds} from './performance-take.js'

const MiB=1024*1024
export const depthActions={blink:'Blink',jawOpen:'Open jaw',mouthClose:'Lip seal',smile:'Smile',browRaise:'Raise brows'}

// Unsigned axial Z, not a normalized image or a list of tracked points.
// Keep one packed stream and return frame views so scrubbing is inexpensive.
export function depthSequence(meta,bytes){
  const {width:w,height:h,fps,intrinsics,mmPerUnit=1,frames,anchors,calibration}=meta??{}
  const {fx,fy,cx,cy}=intrinsics??{}
  if(![w,h].every(v=>Number.isInteger(v)&&v>=32&&v<=4096)||w*h>4194304)
    throw Error('Use depth frames at least 32 pixels wide and high, up to 4 megapixels.')
  if(![fx,fy,cx,cy,mmPerUnit].every(Number.isFinite)||fx<=0||fy<=0||mmPerUnit<=0||
     cx<0||cy<0||cx>=w||cy>=h)
    throw Error('Supply depth camera intrinsics fx, fy, cx, cy in pixels and a positive mmPerUnit.')
  const size=w*h,count=bytes?bytes.byteLength/(2*size):frames?.length
  if(!Number.isInteger(count)||count<2||!Number.isFinite(fps)||fps<1||fps>120||
    (count-1)/fps>maxPerformanceSeconds||size*count*2>512*MiB)
    throw Error('Use complete depth frames at 1–120 fps, up to 3 minutes and 512 MiB unpacked.')
  let read
  if(bytes){
    // The archive entry is little-endian regardless of host endianness.
    const raw=bytes.byteOffset%2?bytes.slice():bytes
    const data=new Uint16Array(raw.buffer,raw.byteOffset,raw.byteLength/2)
    if(new Uint8Array(Uint16Array.of(1).buffer)[0]!==1)
      for(let i=0;i<data.length;i++)data[i]=(data[i]<<8)|(data[i]>>8)
    read=i=>data.subarray(size*i,size*(i+1))
  }else{
    if(!Array.isArray(frames))throw Error('Expected a depth frame array.')
    const images=frames.map((image,i)=>{
      if(image===null)return null
      if(!Array.isArray(image)||image.length!==size||!image.every(v=>Number.isInteger(v)&&v>=0&&v<=65535))
        throw Error('Expected '+size+' unsigned 16-bit depth samples at frame '+(i+1)+'.')
      return Uint16Array.from(image)
    })
    read=i=>images[i]
  }
  return {width:w,height:h,fps,count,fx,fy,cx,cy,mmPerUnit,read,anchors,calibration}
}

export async function openDepth(file,signal){
  signal?.throwIfAborted()
  const zip=/\.zip$/i.test(file.name)
  if(!file.size||file.size>(zip?512:64)*MiB)
    throw Error('Use a nonempty depth ZIP up to 512 MiB or depth JSON up to 64 MiB.')
  if(!zip){
    const data=await file.text()
    signal?.throwIfAborted()
    return depthSequence(JSON.parse(data))
  }
  const bytes=new Uint8Array(await file.arrayBuffer()),seen=new Set()
  signal?.throwIfAborted()
  function filter({name,originalSize}){
    if(name!=='depth.json'&&name!=='depth.raw')return false
    if(seen.has(name)||originalSize>(name==='depth.json'?1:512)*MiB)
      throw Error('Duplicate or oversized depth entry.')
    seen.add(name)
    return true
  }
  const files=await new Promise((resolve,reject)=>{
    const abort=()=>{stop();reject(signal.reason)}
    const stop=unzip(bytes,{filter},(error,files)=>{
      signal?.removeEventListener('abort',abort)
      if(error)reject(error)
      else resolve(files)
    })
    signal?.addEventListener('abort',abort,{once:true})
  })
  if(seen.size!==2)throw Error('Include depth.json and depth.raw at the root of the ZIP.')
  return depthSequence(JSON.parse(new TextDecoder().decode(files['depth.json'])),files['depth.raw'])
}
