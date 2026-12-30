import {sculptOrigin,sculptPatches} from './sculpt-blend.js'
import {bindPetiteFace} from './petite-face.js'
import {attachDetail} from './detail.js'
import {activationMasks,twistJoints} from './anatomy.js'
import {attachPortrait} from './portrait.js'
import {neckPortrait} from './neck-transition.js'
import {mappedPortrait} from './quad-mirror.js'
import {measurementContours,measurementKeypoints,measurementPlan} from './measurement-plan.js'
import {readArray} from './arrays.js'
import {bindStudent} from './student.js'
import {checkRig,composeFaceBind} from './bind.js'
import {exportSurface} from './export-surface.js'
import {petiteSurface} from './petite-surface.js'
import {fittedMesh} from './fitted-mesh.js'
import {checkMotionField} from '../head/rig-field.js'
import {fitHelpers} from './helper-fit.js'
import {scanLocations,scanMeasurements} from './scan-locations.js'
import {scanProgram} from './scan-program.js'

// The original hosted chart and lining reference the original triangle
// order. Keep that pair intact only for its published manifest. Never
// infer legacy mode from an incomplete or mixed point profile.
const publishedRevision='72b4b9adf080895dcb8b07009205c661cd8893851a5a854e90a6ea7fc4b6527f'
export function legacyProfile({geometry,face,body},revision){
  if(!Object.hasOwn(face,'petiteFrame')){
    if(revision!==publishedRevision||!face.parameters?.native||!face.parameters.mean||
       body?.surfaceFlow!==undefined||body?.surfaceFit!==undefined||
       Object.keys(geometry).some(k=>!['triangles','bind','bindJoints','identity'].includes(k))||
       geometry.triangles?.[0]!=='u4'||geometry.triangles[1]!==0||
       geometry.bind?.[1]!==4*geometry.triangles[2])
      throw Error('This editor requires the Petite facial calibration. Update the character manifest.')
    return true
  }
  if(!geometry.blocks||geometry.bind?.[1]!==0||
     Object.keys(geometry).some(k=>!['blocks','bind','bindJoints','identity'].includes(k)))
    throw Error('This editor requires the point-only Petite profile. Update the character manifest.')
  return false
}

// No archive reader, package service or network access. All inputs are
// supplied by the caller and all typed arrays are bounds checked.
export function isolatedModel(spec,calibration,weights,materials,revision){
  const array=ref=>readArray(calibration,ref)
  const shape=spec.body,face=spec.face
  const legacy=legacyProfile(spec,revision)
  if(!face.parameters||Object.hasOwn(face,'activeExpression')!==Object.hasOwn(face.parameters,'psdCurveOffsets')||
     Object.hasOwn(face,'activeExpression')&&face.activeExpression?.version!==1)
    throw Error('Invalid active expression layout')
  const {vertexCount,rawNames,jointNames,shapeCount,globalCount,surface,dependent}=shape
  const body={vertexCount,rawNames,jointNames,shapeCount,globalCount,surface,dependent,
    originRaw:array(spec.geometry.identity),originMesh:array(spec.geometry.bind),
    originJoints:array(spec.geometry.bindJoints),
    unfitMesh:array(shape.unfitMesh),unfitJoints:array(shape.unfitJoints)}
  if(shape.skinBalance!==undefined){
    if(shape.skinBalance!==1)throw Error('Unknown skin calibration')
    body.skinBalance=true
  }
  if(shape.surfaceFit!==undefined){
    if(shape.surfaceFit!==1)throw Error('Unknown surface calibration')
    body.surfaceFit=true
  }
  if(shape.surfaceFlow!==undefined){
    if(!body.surfaceFit||![1,2].includes(shape.surfaceFlow))throw Error('Unknown surface connectivity')
    body.surfaceFlow=shape.surfaceFlow
  }
  const portrait=neckPortrait(spec.portrait,body.originMesh,shape.headCount)
  const sculptCount=face.jointNames.length+shape.headCount+(face.parameters.fitAttachments?.[2]??0)/3
  const head={jointNames:face.jointNames,patches:sculptPatches(face,array,sculptCount)}
  for(const patch of head.patches){
    if(patch.ids.length!==patch.weights.length||!patch.weights.every(Number.isFinite))throw Error('Invalid region')
    head[patch.id+'Ids']=patch.ids
  }
  for(const [id,model] of [['body',body],['face',head]]){
    const {parameters,student,layerBytes}=spec[id]
    const bytes=weights[id]
    if(!Number.isSafeInteger(layerBytes)||layerBytes<1||layerBytes>=bytes.length)throw Error('Invalid layer length')
    for(const [name,ref] of Object.entries(parameters)){
      if(name in model)throw Error('Duplicate parameter')
      model[name]=readArray(bytes,ref)
    }
    if(id==='face'&&!legacy){
      bindPetiteFace(model,body,shape.headCount,face,portrait.fit.gains)
      if(model.attachments.length-model.fitAttachments.length!==spec.portrait.assetLashes.length)
        throw Error('Invalid detached facial parts')
    }
    checkRig({id,parameters,student,layerBytes,petite:id==='face'&&!legacy,bodyTree:spec[id].bodyTree},model)
    if(id==='face'){
      composeFaceBind(model)
      const field=['fieldOffsets','fieldIds','fieldGains']
      if(face.rigGraph===undefined?field.some(k=>Object.hasOwn(parameters,k)):
         face.rigGraph?.version!==1||!field.every(k=>parameters[k]?.[1]>=layerBytes))
        throw Error('Inconsistent facial motion data')
      checkMotionField(model)
    }
    bindStudent(id,model,bytes.subarray(0,layerBytes),student,readArray)
  }
  for(const [index,p] of head.patches.entries()){
    if(p.ids.some(v=>v%3||v>=head.mean.length))throw Error('Invalid region address')
    const origin=sculptOrigin(p,head.mean)
    p.ids=Uint32Array.from(p.ids,v=>v/3)
    Object.assign(p,{index,origin,pca:head[p.id+'Pca']})
    head[p.id+'Ids']=p.ids
    head[p.id+'Weights']=p.weights
  }
  const {headCount}=shape
  Object.assign(body,legacy?exportSurface(array(spec.geometry.triangles),vertexCount,headCount):
    petiteSurface(body,spec.geometry.blocks,headCount))
  // Locate the observed controls on the welded bind before measuring it
  // or choosing diagonals for rendering and scan alignment.
  const scan=scanLocations(scanProgram(spec.scan),body)
  if(scan?.program)body.scanProgram=scan.program.version
  if(body.surfaceFlow===2){
    if(scan?.anchorFit!==1)throw Error('Missing fitted scan supports')
    const {customKeypoints,customFaceLandmarks,customFaceCurves}=scan
    body.scanSupports={customKeypoints,customFaceLandmarks,customFaceCurves}
  }
  if(shape.helperFit!==undefined)Object.assign(body,fitHelpers(body,shape.helperFit))
  const contours=measurementContours(shape,body)
  if(!Number.isInteger(headCount)||headCount<1||!Array.isArray(contours)||contours.length!==30)
    throw Error('Incomplete calibration')
  for(const c of contours){
    if(!c.name||!Number.isFinite(c.minInputValue)||!Number.isFinite(c.maxInputValue)||
       (c.type==='Semantic'?c.weights?.length!==rawNames.length||!c.weights.every(Number.isFinite):
        !c.vertex?.length||c.vertex.some(v=>!Number.isInteger(v)||v<0||v>=vertexCount)))
      throw Error('Invalid measurement')
  }
  body.keypoints=measurementKeypoints(scan,scanMeasurements(shape,scan,body),body)
  body.contours=contours
  body.hierarchy=measurementPlan(contours)
  Object.assign(body,activationMasks(body))
  // The offline converter reads the point model before its atlas exists.
  // In the runtime, build once per session, even if the head loads first.
  if(materials){
    Object.assign(body,materials)
    if(body.surfaceFlow===2)Object.defineProperty(body,'fittedMesh',{value:fittedMesh(body)})
  }
  const fitted=body.fittedMesh
  const mirror=fitted?{...body,triangles:fitted.triangles}:body
  attachPortrait(head,mappedPortrait(portrait,mirror,headCount))
  // Only a complete fitted profile can identify itself as rebuilt. Never
  // infer this from a project's engine string, filename or a preview URL.
  if(fitted&&portrait.faceControls?.version===1&&scan?.locations?.version===1&&body.scanProgram===1)
    body.fittedControls=true
  if(fitted)head.landmarkQuads=fitted.quads.subarray(0,body.headEnd/6*4)
  if(head.psdCurveOffsets&&head.psdCols.some(c=>c>=head.raw.length))throw Error('Unknown corrective driver')
  // The detail predictor encodes a residual relative to a specific smoothing
  // filter. Keep its calibration separate from sculpt and mirror queries.
  attachDetail(head,body,spec.detail,weights.detail)
  const motion={pose:motionNetwork('pose',spec,calibration,weights.pose),
    skinning:motionNetwork('skinning',spec,calibration,weights.skinning)}
  body.poseSkin=motion.skinning
  if(spec.athletic){
    const {raw,v,j,scale,floor}=spec.athletic
    const read=(span,count)=>{
      const values=array(span)
      if(!(values instanceof Float32Array)||values.length!==count||!values.every(Number.isFinite))
        throw Error('Invalid athletic blend endpoint.')
      return values
    }
    if(!Number.isFinite(scale)||scale<=0||typeof floor!=='boolean')throw Error('Invalid athletic blend calibration.')
    body.athletic={raw:read(raw,rawNames.length),v:read(v,3*vertexCount),j:read(j,3*jointNames.length),
      seam:new Float32Array(),scale,floor}
  }
  if(spec.neckResponse){
    if(spec.neckResponse.length!==35||!spec.neckResponse.every(Number.isFinite))throw Error('Invalid neck response.')
    body.neckResponse=spec.neckResponse
  }
  body.markerLocations=spec.markerLocations
  if(spec.definition){
    const field=array(spec.definition)
    if(!(field instanceof Float32Array)||field.length!==vertexCount||!field.every(Number.isFinite))
      throw Error('Invalid muscle definition field')
    body.definitionField=field
  }
  return {body,head,...motion,scan}
}

export function motionNetwork(id,spec,calibration,bytes){
  const {jointNames,vertexCount}=spec.body
  const array=ref=>readArray(calibration,ref)
  const {starts,inputs,student}=spec[id]
  const offsets=array(starts),ids=array(inputs),pose=id==='pose'
  if(offsets.length!==(pose?9*jointNames.length:vertexCount)+1||offsets[0]!==0||
     offsets.at(-1)!==ids.length||offsets.some((v,i)=>i&&v<offsets[i-1])||
     ids.some(i=>i>=(pose?215:jointNames.length)))throw Error('Invalid motion dimensions')
  const data=pose?{count:ids.length,columns:ids,rows:new Uint16Array(ids.length)}:
    {offsets,jointIds:ids}
  if(pose)for(let i=1;i<offsets.length;i++)data.rows.fill(i-1,offsets[i-1],offsets[i])
  bindStudent(id,data,bytes,student,readArray)
  if(pose)Object.assign(data,{drivers:spec.drivers,twists:twistJoints(jointNames,spec.pose.distribution)})
  return data
}
