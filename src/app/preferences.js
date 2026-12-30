import {boneNames} from '../rig/bone-names.js'

// Preserve existing local preferences across the rebrand.
const prefix='forma.ui.'
export function pref(key,initial){try{return JSON.parse(localStorage.getItem(prefix+key))??initial}catch{return initial}}
export function setPref(key,value){try{localStorage.setItem(prefix+key,JSON.stringify(value))}catch{}}

export const textureSizes=[[512,'512 px'],[1024,'1K'],[2048,'2K'],[4096,'4K']]
export const captureSizes=[[0,'Viewport resolution'],[2048,'2K · 2048 px'],[3840,'4K · 3840 px'],[6144,'6K · 6144 px']]
export const units={cm:'Centimetres',mm:'Millimetres',in:'Inches'}
const defaults={limitHeadScale:true,hideResearchHair:false,units:'cm',showEnds:false,ruler:true,allBones:false,textureSize:2048,boneNames:'plain',captureSize:0,transparentPNG:false,'sitting.fullBake':true}
export function preference(key){
  const fallback=defaults[key],value=pref(key,fallback)
  if(key==='units')return typeof value==='string'&&Object.hasOwn(units,value)?value:fallback
  if(key==='boneNames')return typeof value==='string'&&Object.hasOwn(boneNames,value)?value:fallback
  if(key==='textureSize'||key==='captureSize'){
    const choices=key==='textureSize'?textureSizes:captureSizes
    return choices.some(([id])=>id===value)?value:fallback
  }
  return typeof value===typeof fallback?value:fallback
}

// Unlike incidental UI state, explicit saves must report write failures.
// Restore only our own writes if a later key or the local key service fails.
export async function savePreferences(changes,saveKeys){
  const written=[]
  try{
    for(const [key,value] of Object.entries(changes)){
      const name=prefix+key,previous=localStorage.getItem(name),next=JSON.stringify(value)
      localStorage.setItem(name,next)
      written.push({name,previous,next})
    }
    if(saveKeys)await saveKeys()
  }catch(error){
    for(const {name,previous,next} of written.reverse()){
      if(localStorage.getItem(name)!==next)continue
      if(previous===null)localStorage.removeItem(name)
      else localStorage.setItem(name,previous)
    }
    throw error
  }
}
