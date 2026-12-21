import {eyeLimits,eyeReset,defaultEyes,eyePresets,materialConstants} from './eye-defaults.js'
import characters from './creator-character-data.json' with {type:'json'}
export {eyeLimits,eyeReset,defaultEyes,eyePresets,materialConstants}
export const eyeGroups=Object.freeze(['Iris','Pupil','Cornea','Sclera'])
export const eyePatterns=Array.from({length:9},(_,i)=>'Iris00'+(i+1))
export const irisNumber=v=>eyePatterns.indexOf(v)+1
export const eyeSide=id=>id==='right'?'EyeRight':'EyeLeft'
export const namedEyes=key=>characters[String(key).replace(/^ue:/,'')]?.EyesSettings
export function pairFor(look,preset){
  return look.creatorEyes??namedEyes(preset)??defaultEyes
}
export const creatorEyesOn=look=>look?.eyeSource==='creator'&&!!look.creatorEyes
const allowed={IrisPattern:eyePatterns,BlendMethod:['Radial','Structural']}
const bad=msg=>{throw Error('Invalid eye preset · '+msg)}
function checkedEntry(group,key,value,original){
  const limits=eyeLimits[group]?.[key]
  if(limits){
    if(!Number.isFinite(value)||value<limits[0]-1e-6||value>limits[1]+1e-6)bad(key)
    return value
  }
  if(Array.isArray(original)){
    if(!Array.isArray(value)||value.length!==4||!value.every(c=>Number.isFinite(c)&&c>=0&&c<=32))bad(key)
    return [...value]
  }
  if(typeof original==='boolean'?typeof value!=='boolean':!allowed[key]?.includes(value))bad(key)
  return value
}
function checkedEye(eye){
  const result={}
  for(const group of eyeGroups){
    const source=eye?.[group]??{}
    result[group]={}
    for(const [key,original] of Object.entries(eyeReset[group])){
      // Legacy pairs have the unscaled relief field. Preserve its strength.
      const value=key==='Relief'&&!Object.hasOwn(source,key)?original:source[key]
      result[group][key]=checkedEntry(group,key,value,original)
    }
  }
  return result
}
export function checkedPair(value){
  return {EyeLeft:checkedEye(value?.EyeLeft),EyeRight:checkedEye(value?.EyeRight)}
}
// A legacy two-eye edit begins with the whole left record.
// Merely selecting Both never mutates an asymmetric pair.
export function editedPair(pair,side,group,values,preserveAsymmetry=false){
  const update=eye=>checkedEye({...eye,[group]:{...eye[group],...values}})
  if(side==='left')return {EyeLeft:update(pair.EyeLeft),EyeRight:pair.EyeRight}
  if(side==='right')return {EyeLeft:pair.EyeLeft,EyeRight:update(pair.EyeRight)}
  const EyeLeft=update(pair.EyeLeft)
  return {EyeLeft,EyeRight:preserveAsymmetry?update(pair.EyeRight):structuredClone(EyeLeft)}
}
export function eyeMatches(a,b){
  return ['EyeLeft','EyeRight'].every(side=>eyeGroups.every(g=>Object.keys(eyeReset[g]).every(k=>{
    const x=a[side][g][k],y=b[side][g][k]
    if(k==='Relief')return (x??1)===(y??1)
    if(k==='Tint'&&!a[side][g].bUseCustomTint)return true
    return Array.isArray(x)?x.every((v,i)=>v===y[i]):x===y
  })))
}
export const eyePresetFile=(pair,name)=>({format:'humanoit.eyes/1',name:String(name).slice(0,72),eyes:checkedPair(pair)})
export function readEyePreset(value){
  const o=typeof value==='string'?JSON.parse(value):value
  if(!['humanoit.eyes/1','ultrahuman.eyes/1'].includes(o?.format)||typeof o.name!=='string')bad('Choose an eye settings JSON file.')
  return eyePresetFile(o.eyes,o.name)
}
