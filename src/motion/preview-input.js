import {performanceSettings} from '../head/performance.js'
import {footMotionInputs} from './foot-material.js'
import {motionPadInputs} from '../dynamics/plantar.js'
import {motionToeInputs} from '../dynamics/air-toes.js'
import {surfaceFamily,isPullover} from '../clothing/definitions.js'
import {packVersion} from '../platform/host.js'
import {samePose} from '../clothing/rest-fit.js'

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

// Transfer only fitted data. In particular, don't clone the large shared
// archive buffers behind the face layout, skin tables and template indices.
export function previewInput(ctx,template,faceOnly=false){
  const {s,model:m}=ctx,root=ctx.runtime.root
  const {jointNames,parents,topology,anchor,triangles,engine}=root
  const regions={}
  for(const k of ['thigh','calf','gluteus','bicep','forearm','hand','arms'])regions[k]=root.regions[k]
  const body={jointNames,parents:parents.slice(),topology,anchor,triangles,engine,regions}
  const {positions,joints,rotations,values,skin,restPositions,restJoints,restRotations}=m
  const {globals,headProjection,attachmentTransform,breastCages,gluteCages}=m.rest
  const {anchor:face,raw,teeth,eyeLeft,eyeRight,lashes}=m.head
  const head={anchor:face,raw,teeth,eyeLeft,eyeRight,lashes,brows:m.head.brows,lashStyle:m.head.lashStyle,scale:m.head.scale}
  const rest={positions:restPositions,joints:restJoints,rotations:restRotations,globals,headProjection,attachmentTransform,breastCages,gluteCages,head}
  // The cutter measures the waist in the fitting pose. Without the tape
  // it falls back to a generic height and rescales the entire garment.
  const model={positions,joints,rotations,values,skin,restPositions,restJoints,restRotations,rest,head,
    stature:m.stature,samples:{4:m.samples?.[4]}}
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
    state.digits=template==='Footsie'?footMotionInputs(s.digits):s.digits
    model.seated=!!m.seated
    model.digits=state.digits
  }else{
    // Include only active physical controls in the persistent bake key.
    const digits=motionPadInputs(s.digits,motionToeInputs(s.digits,template!=='Take'))
    if(digits)state.digits=model.digits=digits
  }
  const fit=root.head.previewState(state.head)
  if(faceOnly)return {model,state,fit}
  // The retargeter builds its source skeleton from these two small arrays.
  body.jointBase=root.jointBase.slice()
  body.jointRotation=root.jointRotation.slice()
  const {items,cuff}=previewOutfit(s,ctx.clothing?.previewSnapshot())
  const settings=s.look.groom
  let groom
  if(s.look.hair==='studio'&&settings&&!settings.pending){
    groom=ctx.stage.figure.studio.bakeInput(m,settings)
  }
  const base=new URL(import.meta.env?.BASE_URL||'./',document.baseURI).href
  return {body,model,state,items,template,fit,base,cuff,groom,db:root.head.motionTables()}
}
