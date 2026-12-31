import {Quaternion,Scene,Vector3} from 'three'
import {readyGarmentMaps} from '../clothing/shader.js'
import {getAsset} from '../app/storage.js'
import {createPoser} from '../posing/index.js'
import {poseTorso} from '../epic/torso.js'
import {activeDetail} from '../epic/breasts.js'
import {createExtremities,digitControls} from '../extremities/index.js'
import {normals} from '../math/mesh.js'
import {createFigure} from '../studio/figure.js'
import {resolvePipeline} from '../studio/preview-pipelines.js'
import {makeLight} from '../studio/rig-light.js'
import {CommandError} from './errors.js'
import {checkOutfit,reviewOutfit} from './review-outfit.js'
import {bodyInputs} from '../wizard/body.js'
import {reviewFrames} from './review-render.js'

export function reviewLook(source,nodeId){
  const look={...structuredClone(source),shade:'studio',light:'daylight'}
  // Strand and illustrated shaders also read their own light controls.
  // Keep the chosen fill and surface style, but use the review light rig.
  Object.assign(look,{lightAngle:0,keyElevation:undefined,keyPower:100,exposure:0})
  const {realistic,anime}=look.pipelineSettings??{}
  if(realistic)for(const key of ['portrait','exposure','key','fill','ambient','edge'])delete realistic[key]
  if(anime)for(const key of ['azimuth','elevation'])delete anime[key]
  if(look.groom)look.groom.wind=0
  if(nodeId==='clothing')return look
  const hair=nodeId==='hair'
  return {...look,clothing:false,
    head:'none',bottom:'none',outer:'none',skirt:false,stockings:0,tailored:false,
    hairCover:null,closedFootwear:false,fittedStockings:false,meshTop:false,meshShorts:false,
    hair:hair?look.hair:'none',showHair:hair,groom:hair?look.groom:null}
}

function fittedT(body,model,s){
  if(s.pose!=='t'||s.amount!==100||s.poseOffsets||s.poseGround!=null||Object.keys(s.translations??{}).length)return false
  // Check the combined world turn, including the spine and both neck
  // joints. A profile must never occupy the front column.
  const i=4*body.jointNames.indexOf('head')
  if(i<0||!model.rotations||!model.rest?.rotations)return false
  const bind=new Quaternion().fromArray(model.rest.rotations,i).normalize()
  const turn=new Quaternion().fromArray(model.rotations,i).normalize().multiply(bind.invert())
  const forward=new Vector3(0,0,1).applyQuaternion(turn)
  return forward.z>Math.abs(forward.x)
}

export function reviewFrame({body,model,s},nodeId){
  const digits=structuredClone(model.digits)
  // A full T fit includes the artist's corrections. Copy the evaluated
  // buffers so the detached garment stack sees the exact bake rotations.
  if(fittedT(body,model,s)){
    const frame={...model,digits}
    for(const key of ['positions','normals','joints','rotations','poseEuler','skinMatrices','localTRS'])
      if(model[key])frame[key]=model[key].slice()
    return frame
  }
  // Repose other stances privately. Only portrait pitch carries into
  // the comparison, never a gesture, head turn or captured rig offsets.
  const {rest,skin}=model
  const angles={}
  if(!s.poseOffsets&&(nodeId==='head'||nodeId==='hair'))for(const id of ['neck_01','neck_02','head']){
    const pitch=s.angles?.[id]?.[2]
    if(pitch)angles[id]=[0,0,pitch]
  }
  for(const {id,kind} of digitControls)if(kind==='pose'){
    for(const settings of [digits,digits?.left,digits?.right])if(settings)delete settings[id]
  }
  const frame=createPoser(body)(rest,'t',{previewSkin:skin,detail:activeDetail(s),reference:s.reference,angles})
  createExtremities(body).finish(frame,digits,{rest,ground:true})
  poseTorso(body,rest,frame)
  return {...model,...frame,digits,seated:false,normals:normals(frame.positions,body.triangles)}
}

async function isolated(ctx,nodeId,check,inspectHair){
  const {body,s,stage}=ctx
  if(body?.engine!=='epic'||!ctx.model?.rest?.positions)
    throw new CommandError('Load a fitted Creator character before capturing this comparison.')
  const dressed=nodeId==='clothing'
  const pipeline=resolvePipeline(reviewLook(s.look,nodeId))
  const {look}=pipeline
  const groom=look.hair==='studio'&&look.showHair!==false&&(!look.head||look.head==='none')
  if(groom&&(!look.groom||look.groom.pending))
    throw new CommandError('Finish the groom before capturing this comparison.')
  const scene=new Scene(),figure=await createFigure(body),instances=[]
  try{
    check()
    const files={...s.attachments}
    // Keep skin maps, but never let imported underwear recolor the fitting set.
    if(!dressed)for(const slot in files)if(slot.includes('Underwear'))delete files[slot]
    if(dressed)for(const slot of ['outer','bottom','head']){
      if(look[slot]!=='custom')continue
      const file=files[slot]
      if(!file)throw new CommandError('Restore the imported '+slot+' layer before capturing Clothing.')
      await figure.wardrobe.importGLB(await getAsset(file.id),{slot,fit:file.fit||'auto'})
    }
    await figure.surface.overrides.restore(files,getAsset,stage.renderer.capabilities.maxTextureSize)
    if(groom&&files.groom)figure.studio.attach(files.groom.id,await getAsset(files.groom.id))
    check()
    const frame=reviewFrame(ctx,nodeId)
    scene.add(figure.group)
    if(dressed)reviewOutfit(ctx,figure,frame,look,instances)
    else{
      figure.update(frame,look)
      // The studio one-piece is preference-dependent. Use the standard
      // opaque fittingSet crop top and shorts on this material only.
      figure.surface.material.defines.REVIEW_FITTING_SET=1
      figure.surface.uniforms.baseTint.value.set('#555866')
    }
    if(groom&&look.groom.renderMode!=='strands')await figure.studio.ensureLocks()
    figure.studio.stop()
    try{await Promise.all([figure.surface.library.ready(),readyGarmentMaps(figure.group)])}
    catch{
      check()
      throw new CommandError('Check skin and clothing textures before capturing the comparison.')
    }
    check()
    let portrait
    if(nodeId==='head'||nodeId==='hair'||nodeId==='variation'){
      const joint=body.jointNames.indexOf('head')
      if(joint<0)throw new CommandError('Check the fitted head before capturing this comparison.')
      const center=new Vector3().fromArray(frame.joints,3*joint)
      const long=look.groom?.cut==='cascade'
      const span=nodeId==='hair'?(long?.65:.51):.38
      center.y+=.052-(span-.38)/2
      center.z+=.024
      portrait={center,span}
    }
    const light=makeLight(scene)
    try{
      light.setMood('daylight')
      const inspect=nodeId==='hair'&&inspectHair
        ?view=>inspectHair({...view,studio:figure.studio,look,frame})
        :undefined
      const result=await reviewFrames(stage.renderer,scene,figure,nodeId,portrait,pipeline,inspect)
      check()
      return result
    }finally{light.dispose()}
  }finally{
    for(const layer of instances)layer.dispose()
    figure.dispose()
  }
}

export async function captureBranch(ctx,nodeId,options){
  if(!['head','hair','body','clothing','variation'].includes(nodeId))
    throw new CommandError('Choose Body, Head, Hair or Clothing for a review capture.')
  const {signal,guard}=options
  const {origin,s,stage,model,body}=ctx
  const edit=ctx.undo?.at(-1)
  function check(){
    signal.throwIfAborted()
    guard()
    if(ctx.origin!==origin||ctx.s!==s||ctx.stage!==stage||ctx.model!==model||ctx.body!==body||ctx.undo?.at(-1)!==edit)
      throw new CommandError('The character changed. Capture the comparison again.')
    if(!stage?.model||!model||ctx.loading||ctx.pending)throw new CommandError('Wait for the character to finish loading.')
    if(ctx.drawnDentalPose||model.head?.inspectTeeth||model.rest?.head?.inspectTeeth)
      throw new CommandError('Leave dental inspection and return to the fitted face before capturing.')
    if(ctx.motion?.active||ctx.motion?.dynamic||ctx.motion?.loading||ctx.motion?.baking||ctx.footLift?.active||ctx.clothing?.pattern||
       ctx.dom?.references?.active||ctx.comparing||ctx.hairPreview||ctx.bodyPreview||model.blendPreview||model.preview)
      throw new CommandError('Stop playback and finish editing. Leave Pattern, References and Compare before capturing.')
    if(nodeId==='body'&&options.bodyReview&&bodyInputs(s).keepPose&&!fittedT(body,model,s))
      throw new CommandError('This comparison replaces your custom stance with a neutral T. Save the corrected full T on the working copy before review. Use fit-preview to inspect the neutral draft.')
    if(nodeId==='clothing')checkOutfit(ctx)
  }
  check()
  return isolated(ctx,nodeId,check,options.inspectHair)
}
