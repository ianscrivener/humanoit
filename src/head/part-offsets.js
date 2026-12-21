// Optional template parts are edits to the neutral face, independent of the
// named identity, sculpt history, bind pose and expressions. Store centimetres
// relative to the unmodified part so reimporting never accumulates a delta.
import {HEAD,TEETH,LEFT,RIGHT,EYE,JOINTS} from './archive.js'

const layout={teeth:[HEAD,TEETH],eyeLeft:[LEFT,EYE],eyeRight:[RIGHT,EYE]}
const valid=x=>Number.isFinite(x)&&Math.abs(x)<30
const invalid=()=>{throw Error('Invalid eye or teeth offsets. Check template alignment and units.')}

function decode(data,visit){
  if(data===undefined)return
  if(!data||typeof data!=='object'||Array.isArray(data))invalid()
  for(const [id,text] of Object.entries(data)){
    if(!Object.hasOwn(layout,id))invalid()
    const [start,count]=layout[id]
    if(typeof text!=='string'||text.length!==count*16)invalid()
    const raw=atob(text)
    if(raw.length!==count*12)invalid()
    const values=new Float32Array(Uint8Array.from(raw,c=>c.charCodeAt(0)).buffer)
    if(!values.every(valid))invalid()
    visit?.(3*(JOINTS+start),values)
  }
}
export function checkPartOffsets(data){
  decode(data)
}
export function replacePartOffsets(previous,base,aligned){
  const next={...previous}
  for(const [id,points] of Object.entries(aligned)){
    if(!Object.hasOwn(layout,id)||points.length!==3*layout[id][1]||points.length!==base[id]?.length)invalid()
    const delta=Float32Array.from(points,(x,i)=>x-base[id][i])
    if(!delta.every(valid))invalid()
    if(!delta.some(x=>x!==0)){delete next[id];continue}
    const bytes=new Uint8Array(delta.buffer)
    let binary=''
    for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
    next[id]=btoa(binary)
  }
  return Object.keys(next).length?next:undefined
}
export function applyPartOffsets(delta,data){
  if(data===undefined)return delta
  const out=delta.slice()
  decode(data,(start,values)=>{
    if(start+values.length>out.length)invalid()
    for(let i=0;i<values.length;i++)out[start+i]+=values[i]
  })
  return out
}
