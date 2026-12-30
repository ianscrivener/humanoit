import {replacePartOffsets} from '../head/part-offsets.js'
import {alignParts} from './alignment.js'

// Align against the same neutral every time, even after an earlier replacement.
// Keep the existing face attachment and its editable patch solve intact.
export async function replaceOptionalParts(head,settings,input,options){
  const {partOffsets,...original}=settings
  const base=head.neutral(original)
  const {parts,transforms}=await alignParts(input,base,options)
  const next=replacePartOffsets(partOffsets,base,parts)
  const result=next?{...original,partOffsets:next}:original
  const checked=head.neutral({...result,faceFidelity:true})
  for(const [name,points] of Object.entries(parts)){
    const mask=name==='teeth'?checked.teethMask:null
    if(!checked[name]?.every((x,i)=>mask?.[Math.floor(i/3)]===0||Math.abs(x-points[i])<.001))throw Error('Could not verify the fitted '+name+'.')
  }
  return {head:result,transforms}
}

// A new measured head already includes surface relief. Keep the chosen
// strength for later, but start with the independent relief layer switched off.
export function fittedSettings(previous,head,neckInfluence=previous.neckInfluence??1,scale=1){
  if(!Number.isFinite(neckInfluence)||neckInfluence<0||neckInfluence>1)throw Error('Invalid neck influence.')
  if(!Number.isFinite(scale)||scale<.75||scale>1.3)throw Error('Invalid fitted head scale.')
  const result={...head,hfVariant:0,detailScale:1,neckInfluence,scale}
  for(const key of ['expression','rawExpression','hfStrength','hfFine','hfRegions','hfIterations','neckFit','lashes','smileStyle','tissue','smileCompression']){
    if(previous[key]!==undefined)result[key]=previous[key]
  }
  return result
}
