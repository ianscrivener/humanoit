import {headCacheKey} from '../head/cache-key.js'
import {namedTapes} from './tapes.js'
import {headLandmarks,headRanges} from './head-landmarks.js'
import {shapeContour} from './contour.js'
import {shapeProportions} from './proportions.js'
import {displacement,poseTorso,shapeTorso} from './torso.js'
import {updateHelpers} from './bind.js'
import {fitSections} from '../survey/sections.js'
import {applySurveyCorrection} from "../survey/correct.js"
import {createExtremities} from '../extremities/index.js'
import {attachSoles,fittedSoles} from './soles.js'
import {rigSupport} from './exports.js'
import {applyLowerLeg,finishKnees,shapeCalves} from '../extremities/lower-leg.js'
import {footResidualRevision} from '../extremities/foot-residual.js'
import {controlsFor} from '../extremities/controls.js'
import {createRanges,bodyGroups} from './ranges.js'
import {identityMixer} from './blend.js'
import {readEpic} from './archive.js'
import {shinGain} from './shin.js'
import {createSculptor} from './sculpt.js'
import {createShape} from './shape.js'
import {createPoser,loadPoseSkin,createBindCleanup} from '../posing/index.js'
import {normals,topology} from '../math/mesh.js'
import {surfaceFlow} from '../character/surface-flow.js'

import {asianPreset} from '../survey/asian.js'
import {evan} from '../content/body-presets.js'
import {designInputs} from './design.js'
export const presets=Object.freeze(designInputs({asian:asianPreset,evan:evan.measurements}))
export {referenceAngles} from './stance.js'
import {stanceSolver} from './stance.js'
import {templates} from '../posing/templates.js'
export const poses={study:'Studio',relaxed:'Relaxed',a:'A-pose',t:'T-pose',contrapposto:'Contrapposto',stride:'Stride',squat:'Squat',reach:'Reach',
  ...Object.fromEntries(Object.entries(templates).map(([id,v])=>[id,v.label]))}
export const groups=bodyGroups
export async function loadEpic(options={}){
  const [data,poseSkin]=await Promise.all([
    readEpic({...options,onProgress:f=>options.onProgress?.(f*.8)}),
    options.poseSkin || (!options.bytes?loadPoseSkin():null)
  ])
  // Only the first fitted release had separate display and solver meshes.
  // Current profiles arrive from readEpic with one connected surface.
  const display=data.surfaceFlow===1?surfaceFlow(data):null
  if(display)display.topology=topology(data.vertexCount,display.triangles)
  attachSoles(data,display)
  data.poseSkin=poseSkin
  data.rigSupport=rigSupport
  data.uvTiles=['Face','Body']
  const fitter=createShape(data),pose=stanceSolver(data,createPoser(data)),refine=createSculptor(data),clean=createBindCleanup(data)
  const {ranges,controls,rangeTable}=createRanges(data,fitter)
  const digits=createExtremities(data)
  const solve=identityMixer(data,fitter,presets)
  const normal=new Float32Array(data.base.length)
  let key='',rest,head,loadingHead,fitKey='',base,anatomyKey='',anatomy,digitKey,digitRest,contourKey,contourRest
  const keyForHead=headCacheKey()
  let native,loadingNative
  async function enableReference(){
    if(native)return native
    loadingNative??=import('./native.js').then(mod=>mod.createNativeBody(data,{shape:fitter,rangeFor:ranges})).then(mod=>{
      native=mod;key=fitKey=anatomyKey=digitKey=contourKey='';return mod
    }).catch(err=>{loadingNative=null;throw err})
    return loadingNative
  }
  async function enableHead(config={}){
    if(head)return head
    loadingHead??=import('../head/index.js').then(mod=>mod.loadHead(data,config)).then(h=>{
      head=h;key='';return h
    }).catch(err=>{loadingHead=null;throw err})
    return loadingHead
  }
  // Blending only needs the neutral fields of a Studio design. In particular
  // don't pose a donor into the live editor's reusable skin and vertex arrays.
  function designRest(source,sourceRaw){
    return solve({},{source,sourceRaw,reference:true,native})
  }
  function evaluate(values,poseId='relaxed',options={}){
    const {reference=false}=options
    const identity=JSON.stringify([values,reference,options.source,options.prior,options.sourceRaw,options.blend,options.solved,options.creatorFit===true])
    if(fitKey!==identity){
      base=solve(values,{...options,native})
      fitKey=identity
    }
    // Release may repeat the last target. Reuse its exact native solve,
    // but rebuild the sculpt and pose without the temporary equilibrium.
    const preview=options.measurementPreview
    const neckFit=options.head?.neckFit
    const {proportions,proportionVersion=1,localContours,...sculpt}=options.detail??{}
    const shapeKey=JSON.stringify([identity,sculpt,options.clean,!!preview,neckFit])
    if(anatomyKey!==shapeKey){
      const {breasts,glutes,...detail}=sculpt
      // A measurement changes the native shape under a fixed sculpt. Keep
      // offsets relative to that shape, never to the previous drag sample.
      const direct=preview&&!detail.sections&&!(options.clean??!reference)&&(breasts||glutes)
      if(direct&&preview.sculpt){
        const positions=base.positions.slice(),joints=base.joints.slice()
        preview.sculpt.surface(positions)
        preview.sculpt.skeleton(joints)
        anatomy={...base,positions,joints,surveyCorrection:preview.sculpt.surveyCorrection}
      }else{
        anatomy=refine(base,detail,null,!direct)
        if(detail.survey||neckFit)anatomy=applySurveyCorrection(data,anatomy,detail,!direct,neckFit)
        if(direct&&preview.fixedSculpt)preview.sculpt={
          surface:displacement(base.positions,anatomy.positions),
          skeleton:displacement(base.joints,anatomy.joints),
          surveyCorrection:anatomy.surveyCorrection
        }
      }
      if(options.detail?.sections)anatomy=fitSections(data,anatomy,options.detail)
      if(options.clean??!reference)anatomy=clean(anatomy,{sectionFolds:!!options.detail?.sections})
      // Section edits move surface anchors. The survey's profile pass
      // preserves them and only core-driven twist joints need updating.
      if(options.detail?.sections||anatomy.surveyCorrection){
        const {positions,joints}=anatomy
        const solved=options.detail?.sections?joints:joints.slice()
        if(reference&&native?.updateBind)native.updateBind(positions,solved)
        else updateHelpers(data,positions,solved)
        if(solved!==joints)for(const [id] of data.dependent)
          joints.set(solved.subarray(id*3,id*3+3),id*3)
      }
      anatomy=shapeTorso(data,anatomy,breasts,glutes,native,preview)
      anatomyKey=shapeKey
    }
    // Match the effective controls read by the rest sculpt, including local
    // overrides of mirrored values. Gestures and raised nail plates use the
    // current settings below without invalidating the fitted skin.
    const digitShape=['left','right'].map(side=>controlsFor(options.digits,side,'shape'))
    const residual=digitShape.some(c=>c?.footResidual)?footResidualRevision:0
    const sculptKey=JSON.stringify([shapeKey,digitShape,proportions,proportionVersion,residual])
    if(sculptKey!==digitKey){
      // Fit the cover to the final shin, including proportion and contour edits.
      digitRest=options.digits?digits.sculpt(anatomy,options.digits,{deferCalves:true}):anatomy
      digitRest=shapeProportions(data,digitRest,proportions,proportionVersion)
      digitKey=sculptKey
    }
    const profileKey=JSON.stringify([sculptKey,localContours])
    if(profileKey!==contourKey){
      contourRest=shapeContour(data,digitRest,localContours)
      contourRest=shapeCalves(data,contourRest,digitShape)
      contourKey=profileKey
    }
    const facePreview=options.posePreview?.face
    const cache=keyForHead(options.head,profileKey,!!options.inspectTeeth,!!facePreview)
    if(cache!==key){
      rest=contourRest
      if(head&&options.head)rest=head.apply(rest,options.head,!!options.inspectTeeth,facePreview)
      key=cache
    }
    const opts=options.digits?{...options,angles:digits.angles(options.digits,options.angles,poseId,options.amount)}:options
    if(preview?.skin)opts.previewSkin=preview.skin
    const out=digits.finish(pose(rest,poseId,opts),options.digits,{rest,ground:options.ground!==false,footContact:options.footContact})
    if(preview)preview.skin=out.skin
    poseTorso(data,rest,out,preview??options.posePreview)
    const seated=poseId==='sitting'&&(options.amount??1)>.99
    const legs=seated?{...out,seated}:out
    applyLowerLeg(data,rest,legs,options.digits,out.footLoads)
    out.kneeFold=finishKnees(data,rest,legs,options.digits)
    const n=normals(out.positions,data.triangles,normal)
    return {...out,seated,digits:options.digits,head:rest.head,normals:n,restPositions:rest.positions,restBodyPositions:contourRest.positions,restJoints:rest.joints,restRotations:rest.rotations,
      tapes:namedTapes(rest),shinDefinition:shinGain(options.detail),creatorValues:base.values,creatorSamples:base.samples,values:rest.values,samples:rest.samples,stature:rest.stature,raw:rest.raw,globals:rest.globals,rest}
  }
  if(options.native??(!options.bytes&&typeof window!=='undefined'))await enableReference()
  options.onProgress?.(1)
  return {...data,...display,landmarks:headLandmarks,headRanges,solesForSkin:fittedSoles,engine:'epic',presets,poses,controls,evaluate,designRest,fitter,ranges,rangeTable,enableHead,enableReference,get native(){return native},get nailMask(){return digits.nailMask},
    get head(){return head}}
}
