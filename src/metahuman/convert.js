// Turns the Creator states of a MetaHuman package into the versions Humanoit
// writes itself. No module here needs the character runtime: the body and the
// functions which do are passed in.
import {writeBodyState,writeFaceState} from '../state/binary.js'
import {estimateRaw} from '../dna/estimate.js'

// state: {bytes, data} of readMetaHuman.
export function convertFace({bytes,data}){
  return data.version===3?bytes:writeFaceState({...data,version:3})
}

// Current states pass through. Version 5 becomes 15: its surface and joints are
// kept bit for bit, the controls and offsets are solved against this body.
// encodeBody is from state/body.js, residuals from presets/epic.js.
export function convertBody({bytes,data},body,{encodeBody,residuals}){
  if(data.version!==5)return bytes
  const metres=a=>Float32Array.from(a,x=>x*.01)
  const frame={raw:Float32Array.from(estimateRaw(body,data.positions)),restPositions:metres(data.positions),
    restJoints:metres(data.joints),restRotations:body.jointRotation.slice()}
  const state=encodeBody(body,frame,{delta:1,type:18})
  // Grounding is set explicitly. Guessed from the heel height, a body which
  // stands a little above zero gets its whole height into the offsets.
  const {v,j,seam}=residuals(body,{raw:body.native.archiveRaw(state.gui.subarray(0,444)),
    restPositions:frame.restPositions,restJoints:frame.restJoints,scale:1,floor:true})
  // The stored arrays go out without the round trip through metres.
  return writeBodyState({...state,v,j,seam,floor:true,positions:data.positions,joints:data.joints})
}
