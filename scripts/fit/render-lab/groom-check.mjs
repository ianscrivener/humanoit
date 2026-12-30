import {evaluate,lightingEvidence,noWorse} from './fit.mjs'
import {angularNoWorse,angularValidation} from './angular.mjs'

// The detached scene disables both shafts and their underlying tint. Keep
// this same material state when probing individual cameras and debug channels.
export function skinOnly(draw){
  return (settings,size,options)=>draw(settings,size,{...options,withoutGroom:true})
}

// Replay the frozen solution on the actual groom. Never remove a hard patch
// from validation or use its error to choose another light. Track which
// physical regions saw any change and which exceed the pixel hair veto.
function changes(bare,render,patches){
  const regions={}
  for(const {name,ids,hold} of patches){
    const region=regions[name]??={pixels:0,changed:0,hair:0,patches:0,held:0,affected:0,heldAffected:0}
    region.pixels+=ids.length
    region.patches++
    if(hold)region.held++
    let affected=false
    for(const i of ids){
      const j=4*i
      const difference=Math.max(Math.abs(render[j]-bare[j]),Math.abs(render[j+1]-bare[j+1]),
        Math.abs(render[j+2]-bare[j+2]))
      if(difference)region.changed++
      if(difference>5){
        region.hair++
        affected=true
      }
    }
    if(affected)region.affected++
    if(hold&&affected)region.heldAffected++
  }
  return regions
}

export function checkGroom({bare,render,sets,angles,alignment}){
  const control=evaluate(bare,sets,true),validation=evaluate(render,sets,true)
  const controlAngular=angularValidation(bare,angles),angular=angularValidation(render,angles)
  const evidence=lightingEvidence(validation,alignment)
  const stable=noWorse(validation,control)&&angularNoWorse(angular,controlAngular)
  const regions=sets.map((patches,k)=>changes(bare[k],render[k],patches))
  return {regions,control,validation,controlAngular,angular,evidence,stable,accepted:stable&&evidence.accepted}
}
