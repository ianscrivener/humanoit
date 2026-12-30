import {customFaceCurves,customFaceLandmarks} from './presets.js'
import {checkContourArc} from '../../character/contour-samples.js'

const curveNames=new Map(customFaceCurves.map(x=>[x.name,x]))
const byName=new Map(customFaceLandmarks.map(x=>[x.name,x.index]))
function requireView(valid,message){if(!valid)throw new RangeError(message)}
function pair(p){return (Array.isArray(p)||ArrayBuffer.isView(p))&&p.length===2&&p.every(Number.isFinite)}
// UserDefinedWeight() returns the square root. EvaluateLandmarks and
// EvaluateCurves then take the square root again after applying confidence.
const facialWeight=(weight,confidence=1)=>Math.sqrt(Math.sqrt(weight)*confidence)

function dimensions(w,h){
  requireView(Number.isFinite(w)&&w>0&&w<=1e6&&Number.isFinite(h)&&h>0&&h<=1e6,'Invalid viewport size.')
}
/** Return a detached, serializable view. The preview is in scan centimetres.
 * matrixWorld maps those centimetres into the camera scene if needed. */
export function cameraForScan(camera,width,height,{matrixWorld,unitsPerCm=1}={}){
  dimensions(width,height)
  requireView(camera?.isCamera&&Number.isFinite(unitsPerCm)&&unitsPerCm>0,'Expected a Three.js camera in scan space.')
  camera.updateWorldMatrix(true,false)
  const m=camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse)
  if(matrixWorld)m.multiply(matrixWorld)
  const a=m.elements.slice()
  for(let i=0;i<12;++i)a[i]*=unitsPerCm
  return {width,height,projectionMatrix:a}
}
/** Project into NDC and top-left-origin image coordinates. */
export function projectScanPoint(view,xyz){
  const {projectionMatrix:m,width,height}=view
  const [x,y,z]=xyz
  const row=i=>m[i]*x+m[i+4]*y+m[i+8]*z+m[i+12]
  const w=row(3)
  if(!(w>0))return null
  const u=row(0)/w,v=row(1)/w
  return {screenPosition:[u,v],position:[(1+u)*width/2,(1-v)*height/2],depth:row(2)/w}
}
// Each native record is a type, template index, target XY, residual factor
// and 4x4 column-major matrix. Pixel records fold calibration into rows 0/1.
export function packViews(views=[],headOnly=false){
  requireView(Array.isArray(views)&&views.length<=64,'Expected at most 64 calibrated views.')
  let points=0,vertices=0,joints=0,curveRows=0,curveRays=0,curveCount=0
  const values=[],curveArcs=[]
  for(const view of views){
    const {width,height,constraints=[],landmarks=[],curves=[],alignCurves=true,curveResampling=5}=view
    requireView(Array.isArray(constraints)&&Array.isArray(landmarks)&&Array.isArray(curves),'Invalid viewport constraints.')
    const mat=view.projectionMatrix?.elements??view.projectionMatrix
    requireView(mat?.length===16&&mat.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e9),'Invalid camera projection matrix.')
    requireView(points+joints+vertices+constraints.length+landmarks.length<=8192,'Maximum of 8,192 camera points per fit.')
    const identity=mat.every((v,i)=>Math.abs(v-(i%5===0?1:0))<1e-6)
    for(const {index,isJoint=false,screenPosition:xy,weight=1} of constraints){
      requireView(Number.isInteger(index)&&index>=0&&index<(isJoint?342:headOnly?24049:54412),'Invalid projected joint or vertex index.')
      requireView(pair(xy)&&xy.every(v=>Math.abs(v)<=10),'Use normalized screen coordinates for body points.')
      requireView(weight>=0&&weight<=1e5&&Number.isFinite(weight),'Invalid projected point weight.')
      if(identity||weight===0)continue
      values.push(isJoint?1:0,index,...xy,weight,...mat)
      if(isJoint)++joints
      else ++vertices
    }
    if(landmarks.length||curves.length){
      dimensions(width,height)
      const calibrated=Float32Array.from(mat)
      for(let j=0;j<16;j+=4){
        calibrated[j]=width*(mat[j]+mat[j+3])*0.5
        calibrated[j+1]=height*(mat[j+3]-mat[j+1])*0.5
      }
      const seen=new Set()
      for(const {name,index=byName.get(name),position:xy,confidence=1,weight=1} of landmarks){
        requireView(Number.isInteger(index)&&index>=0&&index<24049&&!seen.has(index),'Duplicate or invalid face landmark.')
        requireView(!name||byName.get(name)===index,'The face landmark does not match its template index.')
        requireView(pair(xy)&&xy.every(v=>Math.abs(v)<1e7),'Use pixel coordinates for face landmarks.')
        requireView(Number.isFinite(confidence)&&confidence>=0&&confidence<=1&&Number.isFinite(weight)&&weight>=0&&weight<=1e4,
          'Invalid landmark confidence or weight.')
        seen.add(index)
        if(weight===0||confidence===0)continue
        values.push(2,index,...xy,facialWeight(weight,confidence),...calibrated)
        ++points
      }
      requireView(Number.isInteger(curveResampling)&&curveResampling>=1&&curveResampling<=10,'Invalid curve resampling.')
      const used=new Set()
      for(const {name,points:xy,confidence=1,confidences,weight=1,reviewOnly=false} of curves){
        const def=curveNames.get(name)
        requireView(def&&!used.has(name),'Duplicate or invalid face curve.')
        used.add(name)
        requireView(Array.isArray(xy)&&xy.length>=2&&xy.length<=2048,'Use 2 to 2,048 samples per curve.')
        requireView(Number.isFinite(confidence)&&confidence>=0&&confidence<=1&&Number.isFinite(weight)&&weight>=0&&weight<=1e4,
          'Invalid curve confidence or weight.')
        requireView(!confidences||confidences.length===xy.length,'Each curve sample requires a confidence.')
        if(weight===0||confidence===0)continue
        let rays=0,good=false
        const samples=[]
        for(const [i,p] of xy.entries()){
          requireView(pair(p)&&p.every(v=>Math.abs(v)<1e7),'Use pixel coordinates for curve points.')
          const c=confidences?.[i]??1
          requireView(Number.isFinite(c)&&c>=0&&c<=1,'Invalid curve sample confidence.')
          if(c>0&&i<def.indices.length)++rays
          samples.push(...p,c*confidence)
          if(Math.fround(p[0])!==Math.fround(xy[0][0])||Math.fround(p[1])!==Math.fround(xy[0][1]))good=true
        }
        requireView(good,'Use at least two distinct curve points.')
        if(reviewOnly||(!rays&&!samples.some((v,i)=>i%3===2&&v>0)))continue
        const flags=(curveResampling<<2)|(alignCurves?2:0)|(def.loop?1:0)
        // Header followed by integral mesh indices, then x,y,confidence
        // samples. Padding keeps every record 21 floats for the worker ABI.
        values.push(3,def.indices.length,xy.length,flags,facialWeight(weight),...calibrated,...def.indices,...samples)
        while(values.length%21)values.push(0)
        curveRows+=def.indices.length
        if(alignCurves)curveRays+=rays
        // Pass calibrated path shifts separately to retain integer IDs
        // and the 21-float camera record layout for legacy views.
        checkContourArc(def.indices,def.arc)
        curveArcs.push(def.arc)
        ++curveCount
        requireView(curveRows<=8192&&values.length<=8192*21,'Maximum number of contour samples exceeded.')
      }
    }
    requireView(values.length<=8192*21,'Maximum of 8,192 camera records per fit.')
  }
  return {points,joints,vertices,curveCount,curveRows,curveRays,curveArcs,values:Float32Array.from(values)}
}
