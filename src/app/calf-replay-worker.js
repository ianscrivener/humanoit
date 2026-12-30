import {buildCage} from '../dynamics/calf-cage.js'
import {projectCalf} from '../dynamics/calf-projection.js'

self.onmessage=({data:shape})=>{
  const fit=projectCalf(buildCage(shape),true)
  self.postMessage(fit??null,fit?fit.modes.map(m=>m.buffer):[])
}
