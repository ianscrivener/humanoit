import {expressionNames} from '../character/expressions.js'
import {matchesGameSkeleton} from '../rig/game.js'

export function rigSupport(model,kind,{multi,poseMix,poseSamples,refit}={}){
  if(!this.head?.binding||!model.head?.raw)
    return {status:'unsupported',reason:'An animation rig needs a fitted face and its binding.'}
  if(kind==='game'||kind==='shapes'||kind==='animation'&&(!multi||poseMix||poseSamples||refit)){
    const {previewPose,rawControls,mappedExpressions}=this.head
    const calibrated=mappedExpressions?.length===expressionNames.length&&expressionNames.every((name,i)=>{
      const entry=mappedExpressions[i]
      if(entry?.name!==name)return false
      const channels=Object.keys(entry.channels??{})
      return channels.length&&channels.every(key=>rawControls?.includes(key))
    })
    if(!previewPose||!calibrated)
      return {status:'unsupported',reason:'This rig needs calibrated facial expressions.'}
  }
  if(kind==='game'&&!matchesGameSkeleton(this.jointNames))
    return {status:'incompatible',reason:'Missing or duplicate joint in game skeleton.'}
  return {status:'available',reason:'The character supplies the required rig data.'}
}
