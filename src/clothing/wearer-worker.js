import {fitForPreview,wearerFit} from './wearer-fit.js'

// Keep a single binding for repeated body edits. The editor already has its
// steering weights after the first fit, so only return the new rest positions.
let input
self.onmessage=({data})=>{
  if(data.restPositions){
    input.model.restPositions=data.restPositions
    self.postMessage({positions:wearerFit(input)})
  }else{
    input=data
    self.postMessage(fitForPreview(input))
  }
}
