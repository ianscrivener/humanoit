import {validAge} from '../character/age.js'
import {faceWraps} from '../head/operations.js'
import {checkWrap} from '../head/wrap.js'
// The optional metadata only restores editor controls. Native geometry,
// joints, UVs, normal vectors, skinning and behavior always come first.
const field='forma.body.v1'
const record=v=>v&&typeof v==='object'&&!Array.isArray(v)
const finite=(value,bound)=>Number.isFinite(value)&&Math.abs(value)<=bound
const vector=(a,n,bound)=>Array.isArray(a)&&a.length===n&&a.every(v=>finite(v,bound))
const safeText=t=>typeof t==='string'&&t.length<=128&&!/[<>\x00-\x1f\x7f]/.test(t)
const nativeKey=t=>typeof t==='string'&&/^ue:[A-Za-z0-9_-]{1,95}$/.test(t)
const linkedFace=t=>typeof t==='string'&&/^dna:[0-9a-f]{64}$/.test(t)
const safeKey=k=>nativeKey(k)||linkedFace(k)||/^[A-Za-z0-9][\w.-]{0,95}$/.test(k)&&!['constructor','prototype'].includes(k)
export function settings(value,depth=0,wraps){
  if(wraps?.has(value))return true
  if(depth>8)return false
  if(Array.isArray(value))return value.length<=1024&&value.every(t=>settings(t,depth+1,wraps))
  if(record(value))return Object.entries(value).every(([key,t])=>safeKey(key)&&settings(t,depth+1,wraps))
  return value===null||typeof value==='boolean'||finite(value,1e5)||nativeKey(value)||linkedFace(value)||(safeText(value)&&/^[a-zA-Z0-9 #._-]*$/.test(value))
}
export function validHeadSettings(value){
  const wraps=faceWraps(value)
  try{for(const layer of wraps)checkWrap(layer)}catch{return false}
  return settings(value,0,wraps)
}
// Keep the usual 64 KiB editor budget. Only checked offsets may occupy
// additional space in a descriptor. Body and face DNA have the same
// one-MiB text limit. The records contain only ASCII.
export const descriptorLimit=1024*1024
export function withinBudget(record,text,face=false){
  if(text.length<=65536)return true
  const head=face?record.head:record.state?.head
  if(!head||text.length>descriptorLimit)return false
  const wraps=faceWraps(head)
  if(!wraps.size&&!(face&&head.localSmoothing))return false
  return JSON.stringify(record,function(key,value){
    if(key==='wrap'&&wraps.has(value)||face&&key==='localSmoothing'&&this===head)return
    return value
  }).length<=65536
}
const fields=['version','engine','preset','name','targets','prior','detail','pose','amount','correctives','angles','translations','reference','blend','look','head','digits',
  'ranges','custom','clean','parametric','bodyDelta','solved','sourceRaw','poseAngles','poseOffsets','poseGround','fittedArms','scale','measurements','camera','material']
export function displayName(value){
  return String(value??'').replace(/[<>\x00-\x1f\x7f]/g,'').trim().slice(0,96)||'MetaHuman Body'
}
function projectState(b,s){
  if(!record(s)||s.engine!=='epic'||s.version!==3||!(s.preset==='neutral'||Object.hasOwn(b.presets,s.preset)||nativeKey(s.preset)&&vector(s.sourceRaw,429,100))||!Object.hasOwn(b.poses,s.pose))return null
  if(!safeText(s.name)||typeof s.correctives!=='boolean'||typeof s.reference!=='boolean'||!finite(s.amount,100))return null
  if(s.prior!==null&&!vector(s.prior,b.fitter.fitter.D,100))return null
  if(!record(s.targets)||!Object.entries(s.targets).every(([k,v])=>/^\d{1,2}$/.test(k)&&+k<b.contours.length&&finite(v,500)))return null
  if(!record(s.angles)||!Object.entries(s.angles).every(([k,v])=>b.jointNames.includes(k)&&vector(v,3,360)))return null
  if(s.poseGround!=null&&!finite(s.poseGround,4))return null
  if(s.translations!=null&&(!record(s.translations)||!Object.entries(s.translations).every(([k,v])=>b.jointNames.includes(k)&&vector(v,3,4))))return null
  if(s.poseOffsets!=null&&(!record(s.poseOffsets)||!Object.entries(s.poseOffsets).every(([k,v])=>
    b.jointNames.includes(k)&&vector(v,6,4)&&v.slice(3).every(x=>x>-.99))))return null
  if(!record(s.detail)||!settings(s.detail)||!settings(s.digits??null)||!validHeadSettings(s.head??null))return null
  if('age' in s.detail&&!validAge(s.detail.age))return null
  if(linkedFace(s.head?.preset)&&!b.head?.hasIdentity?.(s.head.preset))return null
  if(!record(s.blend)||!finite(s.blend.amount,100)||!safeText(s.blend.region))return null
  const design=Object.hasOwn(b.presets,s.blend.key)
  const embedded=nativeKey(s.blend.key)&&vector(s.blend.raw,429,100)
  if(s.blend.amount&&!design&&!embedded)return null
  if(!record(s.look)||!settings(s.look))return null
  for(const key of ['custom','clean','parametric','measurements','fittedArms'])if(s[key]!==undefined&&typeof s[key]!=='boolean')return null
  for(const key of ['solved','sourceRaw'])if(s[key]!=null&&!vector(s[key],429,100))return null
  for(const key of ['ranges','poseAngles','camera','material'])if(!settings(s[key]??null))return null
  if(s.scale!==undefined&&!finite(s.scale,1000))return null
  if(s.bodyDelta!==undefined&&(!finite(s.bodyDelta,1)||s.bodyDelta<0))return null
  const state=Object.fromEntries(fields.filter(k=>Object.hasOwn(s,k)).map(k=>[k,s[k]]))
  // Standalone DNA cannot carry the source panorama or image. Keep the
  // authored studio rig usable after reimport without modifying the project.
  if(state.look.sceneBackground||state.look.light==='none'){
    state.look={...state.look}
    if(state.look.light==='none')state.look.light=state.look.sceneRigPreset||'nocturne'
    delete state.look.sceneBackground
    delete state.look.sceneRigPreset
  }
  // Standalone body DNA carries no wardrobe assets. Preserve an explicit
  // empty attachment map for projects created without external assets.
  if(record(s.attachments)&&!Object.keys(s.attachments).length)state.attachments={}
  // The fitted geometry already includes the regional blends. Preserve
  // the empty list without applying active layers a second time on import.
  if(Array.isArray(s.layers)&&!s.layers.length)state.layers=[]
  state.blend={amount:s.blend.amount,region:s.blend.region}
  if(design||embedded)state.blend.key=s.blend.key
  if(embedded)state.blend.raw=s.blend.raw
  return state
}
export async function hash(data){
  if(!globalThis.crypto?.subtle)return null
  return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('')
}
export async function metadata(b,m,state,layers){
  const result=new Map()
  const prior=Array.from(m.rest?.x??b.fitter.fitter.fromRaw(m.raw))
  if(!vector(prior,b.fitter.fitter.D,100))return result
  const hashes=await Promise.all(['defn','geom','bhvr'].map(k=>hash(layers[k])))
  const data={hashes,prior,state:projectState(b,state)},text=JSON.stringify(data)
  if(withinBudget(data,text))result.set(field,text)
  return result
}
export async function restore(b,descriptor,layers){
  const raw=descriptor.meta.get(field)
  if(!raw||raw.length>descriptorLimit)return {}
  try{
    const data=JSON.parse(raw)
    if(!vector(data.prior,b.fitter.fitter.D,100)||!withinBudget(data,raw))return {}
    const hashes=await Promise.all(['defn','geom','bhvr'].map(k=>hash(layers.get(k).payload)))
    if(!hashes.every((v,i)=>v===data.hashes[i]))return {}
    return {prior:data.prior,state:projectState(b,data.state)}
  }catch{
    return {}
  }
}
