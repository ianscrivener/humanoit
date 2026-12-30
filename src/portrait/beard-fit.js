import {groomTopology,mergedGroomRecipe} from './fiber-recipe.js'
import {readFidelity} from './fidelity-file.js'
import {replaceStrandLengths} from './strand-lengths.js'

// Only these cut controls come from the solver. Keep pigment, lighting,
// non-beard brushes and brow grids/locks on the receiving character.
export const beardCut={
  beardDensity:100,beardCheeks:100,beardChin:100,beardMustacheDensity:100,beardSoulPatchDensity:-1,
  beardLengthMm:3.5,mustacheLengthMm:3.7,beardDiameterMm:.092,mustacheDiameterMm:.102,
  beardVariation:32,mustacheVariation:29,beardTaper:60,mustacheTaper:58,beardLift:12,mustacheLift:12,
  beardCurl:21,mustacheCurl:12,beardNeckLengthMm:1.2,beardNeckDensity:12,beardJawLengthMm:3.8,
  mustacheCenterFill:0
}
const lower=stroke=>['beard','mustache'].includes(stroke.region)
export const retainedStrokes=look=>(look.faceGroom??[]).filter(s=>!lower(s))

export function beardPatch(look,fit,body){
  const fiberRecipe=mergedGroomRecipe([look,fit],groomTopology(body))
  const {beard,mustache}=fit.faceGroomPhoto??{}
  if(!beard?.every(Boolean)||!mustache?.every(Boolean))throw Error('Expected both halves of the beard and mustache fields.')
  const faceGroom=[...retainedStrokes(look),...(fit.faceGroom??[]).filter(lower)]
  if(faceGroom.length>256)throw Error('Combined facial strokes exceed 256. Refit on this project to reserve room.')
  const patch={faceFidelity:true,faceGroom,faceGroomPhoto:{...look.faceGroomPhoto,beard,mustache}}
  for(const layer of ['beard','mustache']){
    const key=layer+'Sites'
    delete patch.faceGroomPhoto[key]
    if(fit.faceGroomPhoto[key]!==undefined)patch.faceGroomPhoto[key]=fit.faceGroomPhoto[key]
    replaceStrandLengths(patch.faceGroomPhoto,layer,fit.faceGroomPhoto.lengths?.[layer])
  }
  if(!look.faceFidelity){
    patch.skinMotion=look.skinMotion??false
    patch.fuzzDensity=look.fuzzDensity??0
    patch.fiberQuality=look.fiberQuality??'high'
  }
  for(const key of Object.keys(beardCut))patch[key]=fit[key]??beardCut[key]
  patch.fiberRecipe=fiberRecipe
  patch.fiberSeed=look.fiberSeed??0
  // The five base coverage sliders live in appearance, outside readFidelity.
  const result=readFidelity(patch)
  for(const key of ['beardDensity','beardCheeks','beardChin','beardMustacheDensity','beardSoulPatchDensity']){
    const value=patch[key]
    const min=key==='beardMustacheDensity'||key==='beardSoulPatchDensity'?-1:0
    if(!Number.isInteger(value)||value<min||value>100)throw Error('Invalid beard coverage: '+key)
    result[key]=value
  }
  return result
}
