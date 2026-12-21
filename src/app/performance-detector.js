import {FaceLandmarker} from '@mediapipe/tasks-vision'
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'
import {modelBytes} from './package-install.js'
import {faceMeasures} from '../motion/face-performance.js'

// A separate tracker owns video timestamps. Do not change the running
// mode of the editor's shared reference-photo detector.
export async function faceDetector(signal){
  signal.throwIfAborted()
  const modelAssetBuffer=await modelBytes('face')
  signal.throwIfAborted()
  const model=await FaceLandmarker.createFromOptions({wasmLoaderPath,wasmBinaryPath},{
    baseOptions:{modelAssetBuffer,delegate:'CPU'},runningMode:'VIDEO',
    numFaces:2,outputFaceBlendshapes:true
  })
  if(signal.aborted){model.close();signal.throwIfAborted()}
  signal.addEventListener('abort',()=>model.close(),{once:true})
  const canvas=document.createElement('canvas')
  const g=canvas.getContext('2d')
  return (video,t)=>{
    signal.throwIfAborted()
    const {videoWidth:w,videoHeight:h}=video
    if(!w||!h||video.readyState<2)return null
    const scale=Math.min(1,960/Math.max(w,h))
    const width=4*Math.ceil(w*scale/4),height=Math.max(1,Math.round(h*scale))
    if(canvas.width!==width||canvas.height!==height){
      canvas.width=width;canvas.height=height
    }
    g.drawImage(video,0,0,width,height)
    const result=model.detectForVideo(canvas,Math.round(t*1000)+1)
    if(result.faceLandmarks.length!==1)return null
    const measures=faceMeasures(result.faceLandmarks[0],width/height)
    if(!measures)return null
    const scores={}
    for(const {categoryName,score} of result.faceBlendshapes?.[0]?.categories??[])
      if(categoryName!=='_neutral')scores[categoryName]=score
    return {measures,scores}
  }
}
