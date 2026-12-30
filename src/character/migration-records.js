import {zipSync,strToU8} from 'fflate'

// Fixed ZIP timestamps make the private validation records independently
// verifiable on another machine, before decoding any project-provided data.
export function makeRecord(data){
  const chunks={}
  let id=0
  chunks.index=strToU8(JSON.stringify(data,(_,value)=>{
    if(!ArrayBuffer.isView(value))return value
    const span=String(++id)
    chunks[span]=new Uint8Array(value.buffer,value.byteOffset,value.byteLength)
    return {span,type:value.constructor.name}
  }))
  return zipSync(chunks,{level:1,mtime:new Date(2000,0,1)})
}
