import {readFiberRecipe} from './fiber-recipe.js'
import {skinGroups,validateSkinIdentity} from '../skin/parameters.js'
import {performanceControls} from '../head/performance.js'
import {validateFidelity,fidelityKeys} from './fidelity-settings.js'
import {validateFaceGroom,normalizeFaceGroom} from './face-groom.js'
import {normalizeGroomPhoto} from './photo-field.js'

const skinFields=skinGroups.filter(g=>g.fidelity).flatMap(g=>g.controls)
export const fidelityFileKeys=[...fidelityKeys,...skinFields.map(c=>c.id)]

// Project and precision imports use the same explicit allowlist. Do not
// materialize defaults on load or alias mutable brush paths to imported data.
export function readFidelity(look){
  validateFidelity(look)
  validateSkinIdentity(look)
  const values={}
  for(const key of fidelityKeys)if(Object.hasOwn(look,key))values[key]=look[key]
  for(const {id,default:initial} of skinFields){
    const v=look[id]
    if(v===undefined)continue
    if(v!==initial||look.faceFidelity!==undefined)values[id]=v
  }
  if(Object.hasOwn(values,'fiberRecipe'))values.fiberRecipe=readFiberRecipe(values.fiberRecipe)
  if(Object.hasOwn(values,'faceGroom')){
    validateFaceGroom(values.faceGroom)
    values.faceGroom=normalizeFaceGroom(values.faceGroom)
  }
  if(values.faceGroomPhoto!=null){
    values.faceGroomPhoto=normalizeGroomPhoto(values.faceGroomPhoto)
    if(!values.faceGroomPhoto)throw Error('Invalid facial hair photo fit.')
    // Site probabilities already contain the fitted part. Keep that calibration
    // fixed when the user adjusts center fill, including across save/reload.
    const sites=values.faceGroomPhoto.mustacheSites
    if(sites&&values.mustacheCenterFill!==undefined)sites.centerFill??=values.mustacheCenterFill
  }
  return values
}

export function checkPerformanceValues(head){
  for(const {id,min,max} of performanceControls){
    const v=head.expression?.[id]
    if(v!==undefined&&(!Number.isFinite(v)||v<min||v>max))throw Error('Invalid expression: '+id)
  }
}
