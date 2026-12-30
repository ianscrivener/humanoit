import {isDeepStrictEqual as equal} from 'node:util'
import {scanPoint} from '../../src/conform/custom/anchors.js'
import {scanFrame,scanLocations,scanMeasurements} from '../../src/character/scan-locations.js'

// Observe the calibrated positions on the current rest surface. Keep stable
// names for camera files and old paired pins. Refit supports and arc lengths
// on load so no point, neighbor, corner or ordered path table is needed.
export function installScanLocations({assets,body}){
  const spec=JSON.parse(assets.get('model.json')),{scan,body:shape}=spec
  if(scan?.anchorFit!==1||scan.locations!==undefined||scan.faceVertexCount!==shape.headCount||
     !scan.customKeypoints?.length||!scan.customFaceLandmarks?.length||!scan.customFaceCurves?.length||
     shape.surfaceFlow!==2||!shape.landmarkFit)throw Error('Expected fitted scan locations')
  const {originMesh:p,vertexCount:n}=body
  const whole=scanFrame(p,n),head=scanFrame(p,shape.headCount)
  function measure({name,label,index,anchor,region},frame){
    if(!anchor)throw Error('Missing calibrated pin')
    const target=frame.observe(scanPoint(p,index,anchor))
    return region===undefined?{name,label,target}:{name,label,region,target}
  }
  function guide({name,indices,loop}){
    const first=indices[0],last=indices.at(-1)
    if(indices.length<3||loop!==(first===last))throw Error('Invalid scan guide')
    const start=head.observe(scanPoint(p,first)),end=loop?null:head.observe(scanPoint(p,last))
    // Estimate orientation over a short arc to smooth individual corners.
    const near=indices[Math.min(3,indices.length-1-Number(loop))]
    const delta=[0,1,2].map(d=>p[3*near+d]-p[3*first+d])
    const length=Math.hypot(...delta)
    const heading=delta.map(x=>Math.round(100*x/length)/100)
    return {name,start,end,heading}
  }
  const {customKeypoints:pins,customFaceLandmarks:face,customFaceCurves:paths,...rest}=scan
  const locations={version:1,body:pins.map(mark=>measure(mark,whole)),
    face:face.map(mark=>measure(mark,head)),guides:paths.map(guide)}
  spec.scan={...rest,locations}
  const {landmarkFit}=shape
  delete shape.landmarkFit
  const live=scanLocations(spec.scan,body)
  const result=scanMeasurements(shape,live,body)
  if(!equal(live.customKeypoints,pins)||!equal(live.customFaceLandmarks,face)||
     !equal(live.customFaceCurves,paths)||!equal(result.landmarkFit,landmarkFit))
    throw Error('Measured scan features did not reproduce the fitted supports')
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {body:pins.length,face:face.length,contours:paths.length,
    knots:paths.reduce((sum,path)=>sum+path.indices.length,0)}
}
