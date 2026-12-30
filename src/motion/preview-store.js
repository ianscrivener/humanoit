import {motionOutfit,beforePatternSolve,usesPortrait} from './preview-outfit.js'
import {bodySurface} from '../head/body-surface.js'
import {motionSettings} from './preview-rest-settings.js'
import {lockMotionLength,unpackLockMotion} from '../hair-studio/locks/codec.js'
import {supportBytes} from '../hair-studio/locks/support.js'
import {validFan,validFans} from './preview-fan.js'
import {validKnitTrack} from './preview-layout.js'
// Derived data only. Keep this database separate from the project library
// so browser quota errors and cache upgrades cannot damage a saved project.
const revision=6 // Per-key knit strain belongs to the dressed body, independent of the hair track.
const capacity=512*1024*1024
const encoder=new TextEncoder()

function stable(_,value){
  if(!value||typeof value!=='object'||Array.isArray(value)||ArrayBuffer.isView(value))return value
  return Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]]))
}
async function digest(bytes){
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
}

// Content identity survives a first save, Save As, renaming and re-opening.
// Hash the fitted buffers too. Two imported assets can have the same settings.
export async function previewBodyKey({body,model,state,items=[],cuff,template,bakeVersion,bodyVersion},routine,legacy=false){
  const {head,...physics}=state
  const separate=!legacy&&body.engine==='epic'&&body.anchor&&!usesPortrait(items)
  const surface=p=>separate?bodySurface(p,body.anchor):p
  const signature=[revision,template,routine,body.engine,separate?physics:state,motionOutfit(items,template),cuff,
    model.stature,model.tapes,body.landmarks,body.headRanges,bodyVersion??bakeVersion]
  const arrays=[body.triangles,surface(model.restPositions),model.restJoints,model.restRotations,surface(model.positions),
    model.rotations,model.joints]
  if(body.edgeRotations)arrays.push(body.edgeRotations)
  if((template==='Sitting'||template==='Footsie')&&body.nailBeds?.toes)signature.push(body.nailBeds.toes)
  if(!separate)arrays.push(model.head.anchor,model.head.raw)
  const hashes=await Promise.all(arrays.map(a=>a&&digest(a)))
  return digest(encoder.encode(JSON.stringify([signature,hashes],stable)))
}

// A completed variant also carries the unsolved attachments. Look it up
// only on a full-loop miss and always publish a separate generation.
export async function patternBaseKey(input,routine){
  if(!input.items?.some(item=>item.pattern))return
  return previewBodyKey({...input,items:beforePatternSolve(input.items)},routine)
}

export async function loadPatternBase(patternKey,count,items){
  if(!patternKey)return
  const db=await open()
  let match
  try{
    const tx=db.transaction('bakes','readonly')
    const rows=tx.objectStore('bakes').getAll()
    await complete(tx)
    match=rows.result.filter(r=>r.patternKey===patternKey&&r.revision===revision&&r.count===count)
      .sort((a,b)=>b.saved-a.saved)[0]
  }finally{db.close()}
  if(!match)return
  const loaded=await loadPreview(match.key,count)
  if(!loaded||loaded.generation!==match.generation)return
  const {samples,layouts,face,stats}=loaded
  for(const item of items){
    if(!item.pattern)continue
    const slots=layouts.map(l=>l.meshes.findIndex(m=>m.id===item.id))
    if(samples.some(s=>!(s.attachments?.[slots[s.id]] instanceof Float32Array)))return
  }
  return {samples,layouts,face,stats}
}

// The lock generator hashes the fitted fibers and its own build. Include
// the actual rig to catch changes to the projection sent to the solver.
// Keep hashes out of JSON until the typed arrays have been digested.
export async function previewHairKey({groom,model,bakeVersion},bodyKey){
  if(!groom)return
  const {rig,settings,scale,lockKey,src,rest,fibers}=groom
  const buffers=[]
  const signature=JSON.stringify([bodyKey,bakeVersion,motionSettings(settings),scale,model.head.anchor,
    rig?[lockKey,rig]:[src,rest,fibers?.out,fibers?.ids,fibers?.times]],function(key,value){
    if(ArrayBuffer.isView(value)){
      buffers.push(digest(value))
      return [value.constructor.name,value.byteLength]
    }
    return stable(key,value)
  })
  return digest(encoder.encode(JSON.stringify([signature,await Promise.all(buffers)])))
}

export async function previewKey(input,routine,legacy=false){
  const bodyKey=await previewBodyKey(input,routine,legacy)
  return (await previewHairKey(input,bodyKey))??bodyKey
}

export async function faceKey({model,state}){
  const {anchor,raw,teeth,eyeLeft,eyeRight,lashes}=model.head
  const hashes=await Promise.all([anchor,raw,teeth,eyeLeft,eyeRight,lashes].map(a=>digest(a)))
  return digest(encoder.encode(JSON.stringify([state.head,hashes],stable)))
}

function open(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('forma.dynamic',1)
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('bakes')
      request.result.createObjectStore('frames')
    }
    request.onerror=()=>reject(request.error)
    request.onblocked=()=>reject(Error('Dynamic preview storage is blocked'))
    request.onsuccess=()=>resolve(request.result)
  })
}
function complete(tx){
  return new Promise((resolve,reject)=>{
    tx.oncomplete=resolve
    tx.onabort=()=>reject(tx.error||Error('Could not persist the preview'))
  })
}

// Keep a single header per body loop. The body samples are stored at
// [key, frame] and each hairstyle has a separate [key, hairKey, frame]
// track. A hair edit never copies the body back to disk.
export async function loadPreview(key,count,hairKey){
  const db=await open()
  try{
    const tx=db.transaction(['bakes','frames'],'readonly')
    const header=tx.objectStore('bakes').get(key)
    const frames=tx.objectStore('frames')
    let requests,layout,tracks
    header.onsuccess=()=>{
      const row=header.result
      if(row?.revision!==revision||!row.generation||row.count!==count||!row.face)return
      layout=frames.get([key,-1])
      requests=Array.from({length:count},(_,i)=>frames.get([key,i]))
      if(hairKey&&row.hair.some(h=>h.key===hairKey)){
        tracks=Array.from({length:count},(_,i)=>frames.get([key,hairKey,i]))
      }
    }
    await complete(tx)
    if(!requests)return
    const samples=requests.map(r=>r.result)
    const {stats,face,generation}=header.result,layouts=layout.result
    if(!validKnitTrack(samples,layouts)||
       samples.some(s=>!layouts[s.id]?.meshes||s.positions?.length!==6+layouts[s.id].meshes.length))return
    const hair=tracks?.map(r=>r.result)
    const restored=!hairKey||restoreTrack(samples,hair)
    return {samples,layouts,stats,face,generation,restored}
  }finally{db.close()}
}

// A missing track key invalidates only the hair. Don't install part of a
// track into a hairless base, even when the first keys were valid.
function restoreTrack(samples,hair){
  if(hair?.[0]?.motion instanceof Int16Array){
    if(hair.some(s=>!(s?.support instanceof Uint8Array)||s.support.byteLength!==supportBytes))return false
    try{
      for(const s of hair)s.motion=unpackLockMotion(s.motion)
    }catch(error){console.warn('Invalid cached lock motion',error);return false}
    if(!validFans(hair))return false
  }else if(hair?.some(s=>s?.fan!==undefined))return false
  const width=hair?.[0]?.motion?.length
  if(!width||hair.some(s=>!(s?.motion instanceof Float32Array)||s.motion.length!==width||
    s.contactSize&&!(s.contact instanceof Uint32Array)))return false
  samples.forEach((s,i)=>Object.assign(s,hair[i]))
  return true
}

// Preserve the motion-only reader for existing tools and phone exports.
export async function loadLockClip(receipt,width){
  const clip=await loadLockClipChannels(receipt,width)
  return clip?.motion??null
}

// Fetch all channels from the exact published generation in one read.
// IndexedDB already cloned the fan and depth bytes. No geometry is read.
export async function loadLockClipChannels({key,trackKey,keys,generation},width){
  const db=await open()
  try{
    const tx=db.transaction(['bakes','frames'],'readonly')
    const header=tx.objectStore('bakes').get(key)
    const store=tx.objectStore('frames')
    let track
    header.onsuccess=()=>{
      const row=header.result
      if(row?.revision===revision&&row.generation===generation&&row.count===keys&&row.hair.some(h=>h.key===trackKey))
        track=store.getAll(IDBKeyRange.bound([key,trackKey,0],[key,trackKey,keys-1]))
    }
    await complete(tx)
    const frames=track?.result
    if(!frames?.length||frames.length!==keys)return null
    const hasFan=frames[0].fan!==undefined
    if(frames.some(s=>!(s.support instanceof Uint8Array)||s.support.byteLength!==supportBytes||
      (hasFan?!validFan(s.fan,width):s.fan!==undefined)))return null
    const motion=frames.map(s=>unpackLockMotion(s.motion))
    if(motion.some(p=>p.length!==width))return null
    return {motion,fan:hasFan?frames.map(s=>s.fan):undefined,support:frames.map(s=>s.support)}
  }finally{db.close()}
}

function size(value){
  if(!value||typeof value!=='object')return 0
  if(ArrayBuffer.isView(value))return value.byteLength
  return Object.values(value).reduce((sum,v)=>sum+size(v),0)
}

export function splitPreview(samples,hairKey,packets){
  const base=[],hair=[]
  if(hairKey&&(!validFans(samples)||!packets&&samples[0]?.fan!==undefined))throw Error('Invalid lock fan track')
  for(const {motion,contact,contactSize,joinContacts,support,fan,...pose} of samples){
    base.push(pose)
    if(hairKey){
      if(!(motion instanceof Float32Array)||!motion.length)throw Error('Incomplete hair motion')
      if(packets){
        const packet=packets[hair.length]
        if(!(packet instanceof Int16Array)||!(support instanceof Uint8Array)||support.byteLength!==supportBytes)
          throw Error('Incomplete lock motion or garment support')
        if(fan&&lockMotionLength(packet)!==motion.length)throw Error('Lock fan does not match motion packet')
        hair.push(fan?{motion:packet,support,fan}:{motion:packet,support})
      }
      else hair.push({motion,contact,contactSize,joinContacts})
    }
  }
  return {base,hair}
}

// Force rebuilds replace the base and every dependent track atomically.
// A late hair-only bake must never attach itself to a newer generation.
export async function savePreview(key,{samples,layouts,stats,face,generation,patternKey},hairKey,packets){
  const {base,hair}=splitPreview(samples,hairKey,packets)
  const bodyBytes=generation?0:size(base)+size(layouts)+size(face),hairBytes=size(hair)
  if(bodyBytes+hairBytes>capacity)throw Error('Dynamic preview exceeds local cache size')
  const db=await open()
  try{
    const tx=db.transaction(['bakes','frames'],'readwrite')
    const headers=tx.objectStore('bakes'),frames=tx.objectStore('frames')
    const recent=headers.getAll()
    // All frames sharing the first component sort between these bounds.
    const erase=id=>frames.delete(IDBKeyRange.bound([id],[id,[]]))
    let failure,published
    recent.onsuccess=()=>{
      try{
        const old=recent.result.find(row=>row.key===key)
        if(generation&&generation!==old?.generation)throw Error('Dynamic preview replaced during hair solve')
        const saved=Date.now(),count=samples.length
        const row=generation?old:{key,count,revision,bodyBytes,face,stats,patternKey,generation:crypto.randomUUID(),hair:[]}
        row.saved=saved
        row.bytes=row.bodyBytes+hairBytes
        if(row.bytes>capacity)throw Error('Dynamic preview exceeds local cache size')
        if(!generation){
          if(old)erase(key)
          frames.put(layouts,[key,-1])
          base.forEach((sample,i)=>frames.put(sample,[key,i]))
        }
        const keep=[]
        if(hairKey){
          keep.push({key:hairKey,bytes:hairBytes})
          hair.forEach((sample,i)=>frames.put(sample,[key,hairKey,i]))
        }
        for(const h of row.hair){
          if(h.key===hairKey)continue
          if(row.bytes+h.bytes<=capacity){keep.push(h);row.bytes+=h.bytes}
          else frames.delete(IDBKeyRange.bound([key,h.key,0],[key,h.key,count]))
        }
        row.hair=keep
        published=row.generation
        headers.put(row,key)
        let used=row.bytes
        for(const other of recent.result.sort((a,b)=>b.saved-a.saved)){
          if(other.key===key)continue
          if(other.revision===revision&&used+other.bytes<=capacity){used+=other.bytes;continue}
          headers.delete(other.key)
          erase(other.key)
        }
      }catch(error){
        failure=error
        tx.abort()
      }
    }
    try{await complete(tx)}catch(error){throw failure??error}
    return published
  }finally{db.close()}
}
