import {reviewFrame,captureBranch} from '../../../src/automation/review-capture.js'
import {meshFromFrame} from '../skin-transfer/mesh.mjs'
import {rasterize} from '../skin-transfer/projection.mjs'
import {alignView,sample,registeredPhoto} from './alignment.mjs'
import {nativeScene,small,full} from './native.mjs'
import {skinOnly,checkGroom} from './groom-check.mjs'
import {fitRig,patches,evaluate,noWorse,lightingEvidence} from './fit.mjs'
import {fitAngular,angularPairs,angularNoWorse,angularValidation,exposureReport} from './angular.mjs'
import {fitResponse,probes,responsePairs} from './response.mjs'
import {confidenceMap,parityStats,gates,reasons,trainingRisk} from './confidence.mjs'
import {cameraMatrices,hashes,normalInvariant} from './packet.mjs'
import {sideLights,mouthCorners,lightSheets,profileSection} from './diagnostics.mjs'
export {hashes,savePacket,loadPacket} from './packet.mjs'

function sizeFor(size){
  if(!Number.isInteger(size)||size<432||size>1728||size%9!==0)throw Error('Choose a height between 432 and 1728 divisible by 9')
  return {width:size*8/9,height:size}
}

export async function calibrate(ctx,{front,side,geometryApproved=false,size=1152,landmarks={},diagnostics=false,fitCamera=false,portraitShadows=false,progress=()=>{},
  signal=new AbortController().signal}){
  if(!import.meta.env?.DEV||!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||
    new URL(location.href).searchParams.get('qa')!=='1')throw Error('Use a local development editor in an isolated QA session')
  if(!(front instanceof Blob&&side instanceof Blob))throw Error('Supply approved front and left profile images')
  if(ctx.s.look.renderStyle==='anime')throw Error('The light lab requires a realistic portrait')
  const {body,model,s,origin}=ctx
  function check(){
    signal.throwIfAborted()
    if(ctx.body!==body||ctx.model!==model||ctx.s!==s||ctx.origin!==origin||ctx.loading||ctx.pending)
      throw Error('The fitted character changed during lab calibration')
  }
  check()
  const finish=sizeFor(size)
  const frame=reviewFrame(ctx,'head')
  const ids=await hashes(ctx,frame,front,side)
  if(ids.front===ids.left)throw Error('Use separate front and left profile images')
  progress('Measuring the official wizard camera and daylight control')
  const control=await captureBranch(ctx,'head',{guard:check,signal})
  const images=[]
  let scene
  try{
    for(const blob of [front,side,control.front,control.side])images.push(await createImageBitmap(blob))
    scene=await nativeScene(ctx,frame)
    const mesh=meshFromFrame(body,frame)
    const controls=scene.draw(scene.origin,full)
    const parity=controls.map((p,k)=>parityStats(p,sample(images[k+2],full)))
    const initial=['front','left'].map((key,k)=>alignView({
      reference:images[k],control:images[k+2],view:k?'side':'front',
      camera:scene.cameras[k],mesh,size:small,manual:landmarks[key]
    }))
    let refined,cameraFit
    if(fitCamera){
      progress('Testing bounded camera refinements against reserved landmarks and contours')
      const {fitCamera:refine}=await import('./camera-fit.mjs')
      refined=await Promise.all(initial.map((alignment,k)=>refine({frame,body,mesh,
        camera:scene.cameras[k].clone(),view:k?'side':'front',reference:images[k],control:images[k+2],alignment,
        size:finish,manual:landmarks[k?'left':'front'],signal})))
      check()
      cameraFit=refined.map(({camera,report},k)=>({...report,
        wizard:cameraMatrices(scene.cameras[k]),measured:cameraMatrices(camera)}))
    }
    const views=refined?refined.map(v=>v.alignment):initial
    const cameras=refined?refined.map(v=>v.camera):scene.cameras
    const draw=(settings,size,options)=>scene.draw(settings,size,{...options,cameras})
    const daylight=refined?draw(scene.origin,finish):images.slice(2).map(img=>sample(img,finish))
    const rig=portraitShadows?{...scene.origin,portraitShadows:true}:scene.origin
    // A changed brow or beard can affect the skin pigment underneath a
    // strand even when it casts no shadow. Fix the native skin state before
    // selecting physical patches, and throughout light and material fitting.
    const skin=skinOnly(draw)
    const training=skin(rig,small)
    const rays=cameras.map(c=>rasterize(mesh,c,small.width,small.height))
    const photos=views.map(view=>registeredPhoto(view,small))
    const risk=rays.map((_,k)=>trainingRisk(refined?.[k].risk,finish,small))
    const sets=rays.map((ray,k)=>patches(mesh,ray,photos[k],training[k],risk[k]))
    const initialLight=fitRig(rig,skin,sets,progress)
    const pigment=skin(rig,small,{channel:1})
    const glints=skin(rig,small,{channel:7})
    const angles=rays.map((ray,k)=>angularPairs({mesh,normals:frame.normals,ray,photo:photos[k],
      base:training[k],bare:training[k],albedo:pigment[k],specular:glints[k],risk:risk[k]}))
    const keyTarget=[scene.cameras[0].position.x,scene.cameras[0].position.y,scene.cameras[1].position.z]
    const lighting=fitAngular(initialLight,skin,sets,angles,progress,{keyTarget:portraitShadows?null:keyTarget})
    const alignment=views.map(v=>({...v.info,referenceRect:v.rect}))
    const evidence=lightingEvidence(lighting.report.validation.final,alignment)
    lighting.report.evidence=evidence
    lighting.report.accepted=lighting.report.accepted&&evidence.accepted
    check()
    progress('Checking neighbourhood response to shadows, scattering and highlights')
    const pairs=responsePairs(mesh,rays,photos,probes(skin,lighting.settings,small),risk)
    const materials=fitResponse(lighting.settings,skin,pairs)
    const trial=skin(materials.settings)
    const validation=evaluate(trial,sets,true),angular=angularValidation(trial,angles)
    const retained=lighting.report.accepted&&lightingEvidence(validation,alignment).accepted&&noWorse(validation,lighting.report.validation.final)&&
      angularNoWorse(angular,lighting.report.angular.final)
    const settings=retained?materials.settings:lighting.settings
    lighting.report.exposure=exposureReport(settings,skin,sets)
    const groom=checkGroom({bare:retained?trial:skin(settings),render:draw(settings),sets,angles,alignment})
    lighting.report.groom=groom
    lighting.report.accepted=lighting.report.accepted&&groom.accepted
    const relights=[-24,24].map(d=>({...settings,lightAngle:settings.lightAngle+d,
      ...(settings.views&&{views:settings.views.map(p=>({...p,lightAngle:p.lightAngle+d}))})}))
    progress('Checking per-pixel responses under two additional lights')
    const final=probes(draw,settings,finish)
    const shifted=relights.map(p=>draw(p,finish))
    const raking=sideLights(settings)
    const [leftKey,rightKey]=raking.map(p=>draw(p,finish))
    const profileLight={...raking[1],lightAngle:127,keyElevation:68}
    const profileTop=draw(profileLight,finish)
    const albedo=draw(settings,finish,{channel:1})
    const unobserved=k=>!retained||!materials.report[k].supported
    const possible={
      shadow:unobserved('shadow')?draw({...settings,keyShadow:100,shadowDiffusion:0},finish):null,
      scatter:unobserved('scatter')?draw({...settings,scatter:1,transmission:1,shadowDiffusion:1},finish):null,
      reflection:unobserved('reflection')?draw({...settings,specular:.8,roughness:.42},finish,{channel:7}):null
    }
    const bare=draw(settings,finish,{withoutGroom:true})
    const coverage=[]
    let profile
    const [a,b]=views.map((view,k)=>{
      const camera=cameras[k],ray=rasterize(mesh,camera,finish.width,finish.height)
      const photo=registeredPhoto(view,finish),render=final.lit[k]
      const {confidence,exclude,report}=confidenceMap({mesh,ray,photo,render,bare:bare[k],
        noShadow:final.noShadow[k],noScatter:final.noScatter[k],scatter:final.scatter[k],
        specular:final.specular[k],relights:shifted.map(p=>p[k]),alignment:view.info,
        alignmentRisk:refined?.[k].risk,spanMm:1000*(camera.top-camera.bottom),
        possible:Object.fromEntries(Object.entries(possible).map(([name,p])=>[name,p?.[k]]))})
      coverage.push(report)
      if(k===1)profile=profileSection({reference:photo,daylight:daylight[k],calibrated:render,
        leftKey:leftKey[k],rightKey:rightKey[k],profileTop:profileTop[k],bare:bare[k],albedo:albedo[k],
        noShadow:final.noShadow[k],noScatter:final.noScatter[k]},ray,mesh,camera,{exclude,confidence})
      return {...finish,photo,render,bare:bare[k],confidence,exclude,camera}
    })
    check()
    const now=await hashes(ctx,reviewFrame(ctx,'head'),front,side)
    if(Object.keys(ids).some(key=>ids[key]!==now[key]))throw Error('The calibration inputs changed during rendering')
    const status=gates({geometryApproved,alignment,lighting:lighting.report,parity,views:coverage,settings})
    const corners=mouthCorners({reference:a.photo,daylight:daylight[0],calibrated:a.render,
      leftKey:leftKey[0],rightKey:rightKey[0]},finish,mesh,cameras[0])
    const sheets=diagnostics?await lightSheets({reference:{front,side},control,calibrated:final.lit,
      leftKey,rightKey,profileTop,size:finish,alignment,signal}):undefined
    check()
    const normalBase={invariant:await normalInvariant(ctx),hasMap:!!s.attachments?.mapFaceNormal}
    return {front:a,left:b,sheets,report:{...status,hashes:ids,normalBase,parity,alignment,cameraFit,lighting:lighting.report,
      corners,profile,profileLight,rakingLights:raking,extraProbes:Object.keys(possible).filter(k=>possible[k]),
      response:{...materials.report,retained,validation,angular},settings,relights,coverage,reasons,dimensions:finish,
      notes:[
        'Front then left profile. References use a single scale and translation. The daylight sheet keeps the wizard cameras.',
        settings.views?'The references need independent lighting. Both views keep a shared skin material.':'Both cameras share lighting and material.',
        'Only light, shadows and surface response vary. Pigment, geometry and the wizard review rig stay unchanged.',
        'Lighting and material fit use the detached skin without facial hair. The restored groom must pass the same reserved measurements under the frozen light.',
        'A measured response identifies sensitive pixels. Unsupported parameters keep their original settings and add conservative exclusion probes.',
        'Mouth corner contrast is in sRGB luminance bytes relative to both 2.5 mm flanks in the front view. Positive values are brighter.',
        'The left profile section follows the projected corner. Positive drop measures darkening from the centre to the lower flank. Depth is along the review camera.',
        'Two views do not uniquely determine material, illumination and skin colour. Use only unflagged pixels with high confidence.'
      ]}}
  }finally{
    scene?.dispose()
    for(const image of images)image.close()
  }
}
