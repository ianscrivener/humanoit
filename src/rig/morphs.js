import {poseRaw} from './pose-review.js'
import {performanceSettings} from '../head/performance.js'
import {expressionNames} from '../character/expressions.js'
import epicTables from '../epic/tables.js'
const profileOnly=import.meta.env?.HUMANOIT_PROFILE_ONLY
const poses=profileOnly?expressionNames.map(name=>({name})):epicTables['rig/mapping.json']
export function mappedPoses(head){
  if(!profileOnly)return poses
  if(!head?.mappedExpressions)throw Error('Missing expression calibration. Update the browser character files.')
  return head.mappedExpressions
}
import {gzipSync,gunzipSync} from 'fflate'
import {LIDS,LASH} from '../head/archive.js'
export {poses,poseRaw}
export const shapeVersion=1,shapeStride=(LIDS+LASH)*3
const header=16,bytes=header+4*shapeStride*poses.length
const tag=0x41524b31
async function fitBuffer(head,settings,progress){
  const entries=mappedPoses(head)
  const pose=head.previewPose(settings)
  const neutral=pose(new Float32Array(263))
  const buffer=new ArrayBuffer(bytes)
  const view=new DataView(buffer)
  view.setUint32(0,tag)
  view.setUint32(4,shapeVersion,true)
  view.setUint32(8,poses.length,true)
  view.setUint32(12,shapeStride,true)
  for(const [i,entry] of entries.entries()){
    const dst=new Float32Array(buffer,header+4*i*shapeStride,shapeStride)
    pose(poseRaw(head.rawControls,entry.channels),dst)
    let peak=0
    for(let j=0;j<dst.length;j++){
      const delta=dst[j]-neutral[j]
      // Lower than one micrometre. Suppress floating point FK noise so
      // dormant regions have exactly zero displacement in sparse glTF.
      dst[j]=Math.abs(delta)<1e-6?0:delta
      peak=Math.max(peak,Math.abs(dst[j]))
    }
    if(!Number.isFinite(peak)||peak>.4||peak<.000001)throw Error('Unstable pose '+entry.name)
    if(progress&&i%4===0)await progress(i+1,poses.length)
  }
  return buffer
}
export async function fittedShapes(head,settings,progress){
  const buffer=await fitBuffer(head,settings,progress)
  return gzipSync(new Uint8Array(buffer),{level:1,mtime:0})
}
function shapeViews(buffer,offset=0){
  return poses.map(({name},i)=>({name,delta:new Float32Array(buffer,offset+header+i*4*shapeStride,shapeStride)}))
}
export async function transientShapes(head,settings,progress){
  return shapeViews(await fitBuffer(head,settings,progress))
}
export function decodeShapes(data){
  const packed=new Uint8Array(data.buffer||data,data.byteOffset||0,data.byteLength)
  const bad=()=>{throw Error('Incompatible expression shape data. Rebuild the local rig.')}
  if(packed.length<32||new DataView(packed.buffer,packed.byteOffset).getUint32(packed.length-4,true)!==bytes)bad()
  const bin=gunzipSync(packed,{out:new Uint8Array(bytes)}),v=new DataView(bin.buffer,bin.byteOffset)
  if(bin.byteLength!==bytes||v.getUint32(0)!==tag||v.getUint32(4,true)!==shapeVersion||v.getUint32(8,true)!==poses.length||v.getUint32(12,true)!==shapeStride)bad()
  const arr=shapeViews(bin.buffer,bin.byteOffset)
  for(const x of arr)if(!x.delta.every(v=>Math.abs(v)<.4))bad()
  return arr
}

// The neutral signature and the 51-shape file format predate this option.
// Old attachments are legacy fits. Changing the look never rewrites them.
export function requiresRefit(s){
  const source=s.attachments.rigShapes
  if(!source)return false
  return (source.faceFidelity===true)!==(s.look?.faceFidelity===true)
}
export async function loadRigShapes(head,s,read,progress){
  const source=s.attachments.rigShapes
  if(!source)return null
  const saved=decodeShapes(await read(source.id))
  if(!requiresRefit(s))return saved
  return transientShapes(head,{...performanceSettings(s),expression:{},rawExpression:{}},progress)
}
