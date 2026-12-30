import {supportedGarments} from '../clothing/support.js'
import {performanceSettings} from '../head/performance.js'
import {footMotionInputs} from './foot-material.js'
import {dynamicSoles,usesFootContact} from '../extremities/foot-contact.js'
import {motionPadInputs} from '../dynamics/plantar.js'
import {motionLegInputs} from '../extremities/lower-leg.js'
import {motionToeInputs} from '../dynamics/air-toes.js'
import {surfaceFamily,isPullover} from '../clothing/definitions.js'
import {packVersion} from '../platform/host.js'
import {samePose} from '../clothing/rest-fit.js'

export function wornOutfit(ctx){
  return previewOutfit({look:ctx.s.look,wardrobe:{items:supportedGarments(ctx)}},ctx.clothing?.previewSnapshot())
}

// Show clothing masks the animated group in the viewport. Keep the worn
// layers in the loop even when the first frame is baked with it hidden.
export function previewOutfit({look,wardrobe},fits=[]){
  // Jewelry follows the decoded joints directly. Its placement and finish
  // do not change the cloth solve or require a new body bake.
  const items=(wardrobe?.items.filter(i=>i.visible&&surfaceFamily(i)!=='jewelry')??[]).map(item=>{
    if(!isPullover(item.type))return item
    // Keep the authored input alongside a validated automatic fit. The
    // latter can seed a cold solve but may be absent on immediate reload.
    const fit=fits.find(r=>r.id===item.id)
    return fit?.preview&&fit.preview.key===fit.key&&samePose(fit.preview.rotations,fit.pose)
      ? {...item,authoredDrape:item.drape,drape:fit.preview} : item
  })
  // Include the equipped legacy cuff even while the viewport hides it.
  const cuff=look.stockings>0&&!items.some(i=>i.type==='stocking')
    ? .497+.00128*look.stockTop-.0125 : null
  return {items,cuff}
}

// Without a body track the solver starts from the editor pose, including
// a preloaded sole and an already folded knee. It needs the same undo
// data as the editor. Never send these buffers with a moving track.
export function setPreviewTake(input,model,take){
  input.take=take
  if(take.motion||take.voice||take.bytes)return
  const m=input.model
  if(model.seated)m.seated=true
  if(model.footPressure)m.footPressure=model.footPressure
  if(!take.physics)return
  // The planted pose has already settled its springs. In flight,
  // relaxation must leave manually keyed joints alone.
  if(model.springPose)m.springPose=model.springPose
  if(m.digits?.left?.relax||m.digits?.right?.relax)m.poseEuler=model.poseEuler
  if(model.plantarRest)m.plantarRest=model.plantarRest
  if(model.kneeFold)m.kneeFold=model.kneeFold
}

// Transfer only fitted data. In particular, don't clone the large shared
// archive buffers behind the face layout, skin tables and template indices.
export function previewInput(ctx,template,faceOnly=false){
  const {s,model:m}=ctx,root=ctx.runtime.root
  const {jointNames,parents,topology,anchor,triangles,engine,landmarks,headRanges}=root
  const regions={}
  for(const k of ['thigh','calf','gluteus','bicep','forearm','hand','arms'])regions[k]=root.regions[k]
  const body={jointNames,parents:parents.slice(),topology,anchor,triangles,engine,regions,landmarks,headRanges}
  if(root.segmentDrivers)body.segmentDrivers={...root.segmentDrivers}
  // Digit smoothing uses only the local edge changes. The import chart
  // and all of its material rows stay on the editor thread.
  if(root.edgeRotations)body.edgeRotations=root.edgeRotations
  const {positions,joints,rotations,values,skin,restPositions,restJoints,restRotations}=m
  const {globals,headProjection,attachmentTransform,breastCages,gluteCages}=m.rest
  const {anchor:face,raw,teeth,eyeLeft,eyeRight,lashes}=m.head
  const head={anchor:face,raw,teeth,eyeLeft,eyeRight,lashes,brows:m.head.brows,lashStyle:m.head.lashStyle,scale:m.head.scale}
  const rest={positions:restPositions,joints:restJoints,rotations:restRotations,globals,headProjection,attachmentTransform,breastCages,gluteCages,head}
  // The outer skin does not encode the muscle/cover split or junctions.
  // Carry the fitted layers to the worker so the baked response matches.
  if(m.rest.calfOffsets){
    const {calfOffsets,calfPadding,calfCore,calfSkeleton}=m.rest
    Object.assign(rest,{calfOffsets,calfPadding,calfCore,calfSkeleton})
  }
  const model={positions,joints,rotations,values,skin,restPositions,restJoints,restRotations,rest,head,
    stature:m.stature,tapes:m.tapes}
  const {correctives,detail,custom,dynamics}=s
  const state={correctives,detail,custom,dynamics,head:performanceSettings(s)}
  if(packVersion)state.packVersion=packVersion
  if(template==='Take'){
    model.skinMatrices=m.skinMatrices
    model.normals=m.normals
  }
  if(template==='Sitting'||template==='Footsie'){
    // The foot solver needs the neutral DNA axes and the reference weights.
    // Slice the tables because they can share an entire archive buffer.
    for(const k of ['offsets','jointIds','weights'])body[k]=root[k].slice()
    if(root.nailBeds?.toes)body.nailBeds={toes:root.nailBeds.toes}
    state.digits=template==='Footsie'?footMotionInputs(s.digits):s.digits
    model.seated=!!m.seated
    model.digits=state.digits
  }else{
    // Include only active physical controls in the persistent bake key.
    const pads=motionPadInputs(s.digits,motionToeInputs(s.digits,template!=='Take'))
    const digits=motionLegInputs(s.digits,pads)
    if(digits)state.digits=model.digits=digits
  }
  const fit=root.head.previewState(state.head)
  if(root.soles&&(template==='Sitting'||template==='Footsie'||usesFootContact(model.digits))){
    const {left,right}=root.soles
    if(!faceOnly)body.soles={left,right,motion:root.soles.motion,dynamics:dynamicSoles(root,model.skin)}
    state.soleRevisions=[left,right].map(sole=>[sole.revision,sole.topologyRevision])
  }
  if(faceOnly)return {model,state,fit}
  // The retargeter builds its source skeleton from these two small arrays.
  body.jointBase=root.jointBase.slice()
  body.jointRotation=root.jointRotation.slice()
  const {items,cuff}=wornOutfit(ctx)
  const settings=s.look.groom
  let groom
  if(s.look.hair==='studio'&&settings&&!settings.pending){
    groom=ctx.stage.figure.studio.bakeInput(m,settings)
  }
  const base=new URL(import.meta.env?.BASE_URL||'./',document.baseURI).href
  return {body,model,state,projectEngine:s.engine,items,template,fit,base,cuff,groom,db:root.head.motionTables()}
}
