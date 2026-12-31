import {validateSet,encodeSet,decodeSet,accessoryBudget} from '../accessories/contract.mjs'
import {validAge,setAge} from '../character/age.js'
import {checkPipelines,isFillPipeline} from '../studio/preview-pipelines.js'
import {globalScale} from '../character/global-scale.js'
import {checkContour} from '../epic/contour.js'
import {checkProportions} from '../epic/proportions.js'
import {checkNeckFit} from '../survey/neck.js'
import {tx} from './project-library.js'
import {athleticKey} from '../epic/definition.js'
export {listProjects} from './project-library.js'
import {voiceSlot,checkVoice} from '../motion/voice.js'
import {dnaAttachment} from '../character/identity-format.js'
import {performanceSlot,checkPerformance} from '../motion/performance-take.js'
import {restProfile} from '../extremities/rest-profile.js'
import {checkedFootDetail} from '../extremities/foot-detail.js'
import {checkedHandDetail} from '../extremities/hand-detail.js'
import {checkDentalIdentity} from '../head/dental-identity.js'
import {checkSmoothing} from '../head/smoothing.js'
import {checkWrap} from '../head/wrap.js'
import {outfitName} from '../clothing/outfits.js'
import {samePose} from '../clothing/rest-fit.js'
import {captureFace} from './face-recipe.js'
import {normalizeWardrobe} from '../clothing/wardrobe.js'
import {checkWardrobeSize,wardrobeBudget} from '../clothing/wardrobe-size.js'
import {checkStoredMaps,storedMapIds} from '../clothing/stored-maps.js'
export {checkWardrobeSize}
import {checkFaceSteps,faceWraps} from '../head/operations.js'
import {web} from '../platform/host.js'
import {normalizeSavedProject} from './legacy-project.js'
import {detachRig,rigSlots,validateRig} from '../rig/schema.js'
import {checkedSides,validatePupilResponse} from '../portrait/eye-settings.js'
import {namedFeatures,dentalSettings,lashSettings} from '../portrait/head-properties.js'
import {unpackFaceMap} from '../skin/face-map.js'
import {libraryId} from '../skin/parameters.js'
import {checkPartOffsets,migratePartOffsets} from '../head/part-offsets.js'
import {checkPerformanceValues,readFidelity} from '../portrait/fidelity-file.js'
import {normalizePosed,posedSlots,posedDefaults,validatePoseCharts} from '../skin/posed-settings.js'
import {validateLipLook} from '../lips/map.js'
import {checkedLipPreset} from '../lips/recipe.js'
import {checkedMakeup,namedMakeup} from '../portrait/makeup.js'
import {checkedSkin,namedSkin} from '../skin/creator.js'
import faceEvaluation from '../head/creator-evaluation.json' with {type:'json'}
import {checkedPair,namedEyes} from '../portrait/creator-eyes.js'
import {gluteSettings} from '../epic/glutes.js'
import {breastSettings} from '../epic/breasts.js'
import {referenceSlots,validateReference} from './reference-data.js'
import {checkedMaterialSet,materialFiles} from '../studio/material-slots.js'
import {validateFaceChroma} from '../skin/face-chroma.js'
import {paintSlots,legacyTextureSlots} from '../studio/overrides.js'
import {verifiedQuality} from '../studio/quality.js'
import {normalizeCloseLights} from '../studio/close-light.js'
import {backgroundSlot,checkedBackgroundAsset,checkedBackground,lightingResolution} from '../studio/background-settings.js'
import {readViewpoint} from '../studio/view.js'
import {validateGroom,retiredCut} from '../hair-studio/curves.js'
import {project,names,faceSettings,lookFor,presetsFor} from './models.js'
import {donorsFor,knownEngine,savedEngine} from './studio-presets.js'
import {poses as momentumPoses} from '../body/parameters.js'
import {presets,poses} from '../epic/index.js'
import {defaultRanges} from '../epic/ranges.js'
import {legacyDetail} from '../survey/legacy.js'
import {validateSections} from '../survey/sections.js'
import {mergeSections} from './section-editor.js'
import {clamp,slug} from './ui.js'
import {unzipSync,zipSync,strToU8,strFromU8} from 'fflate'
import {projectArchiveLimit,projectArchiveBudget} from '../platform/project-file.js'

const current='forma.current.v4'
const json=key=>{try{return JSON.parse(localStorage.getItem(key))}catch{return null}}
const forbidden=new Set(['prototype','__proto__','constructor'])
function plain(x){return x!=null&&typeof x==='object'&&!Array.isArray(x)}
// Only the fixed-size offset strings checked by checkFaceSteps can exceed
// the ordinary limit inside a face. Keep validating the enclosing record.
function safe(v,level=0,rigEntry=false,wraps){
  if(level>18)throw Error('Project nesting is too deep')
  if(Array.isArray(v))return v.map(t=>safe(t,level+1,false,wraps))
  if(plain(v))return Object.fromEntries(Object.entries(v).filter(([k])=>!forbidden.has(k)).map(([k,x])=>
    [k,rigEntry&&k==='bytes'&&Number.isSafeInteger(x)&&x>0&&x<=100e6?x:
      k==='offsets'&&typeof x==='string'&&wraps?.has(v)?x:
      safe(x,level+1,level===1&&rigSlots.includes(k),!level&&k==='head'?faceWraps(x):wraps)]))
  if(typeof v==='string'&&v.length>2048)throw Error('Unexpected data in project')
  if(typeof v==='number'&&(!Number.isFinite(v)||Math.abs(v)>1e7))throw Error('Invalid project value')
  return v
}
const okKey=k=>typeof k==='string'&&/^ue:[a-zA-Z0-9_-]+$/.test(k)
const core=['targets','detail','look','angles','head','digits','ranges','blend','material','attachments']
export function nativeProject(entry,previous){
  const s=project('neutral')
  s.preset=entry.id;s.name=entry.kind==='fixed'?fixedLabel(entry.name):entry.name
  s.prior=Array.from(entry.prior);s.sourceRaw=Array.from(entry.raw)
  s.pose=previous?.pose&&Object.hasOwn(poses,previous.pose)?previous.pose:'a'
  s.head.preset=entry.faceId||'neutral'
  const f=(entry.values[28]||0)>0
  s.look={...lookFor('neutral','epic'),...(f?{skin:'#e3b098',top:'#937782',shorts:'#594652',hairColor:'#61372b'}:
    {skin:'#ecb99a',top:'#6e747d',shorts:'#41424c',hairColor:'#5f4132'})}
  if(entry.look)Object.assign(s.look,entry.look)
  const features=namedFeatures(entry.id)
  if(features){
    const {teeth,lashes,creatorDental,creatorLashes}=features
    Object.assign(s.head,{teeth,lashes})
    Object.assign(s.look,{creatorDental,creatorLashes})
  }
  const makeup=namedMakeup(entry.id)
  if(makeup){s.look.creatorMakeup=makeup;s.look.makeupBase=s.look.skin}
  const skin=namedSkin(entry.id)
  if(skin){
    s.look.creatorSkin=skin;s.look.skinSource='creator'
    // The editor reapplies these properties *after* decoding the .face file.
    // They are not patch scale, vertical body scale or expression channels.
    const settings=faceEvaluation[entry.id.replace(/^ue:/,'')]
    s.head.scale=settings.HeadScale??1
    s.head.detailScale=settings.GlobalDelta??1
    s.head.hfStrength=settings.HighFrequencyDelta??1
    s.head.hfVariant=s.head.hfStrength?skin.Skin.FaceTextureIndex+1:0
  }
  const eyes=namedEyes(entry.id)
  if(eyes){s.look.creatorEyes=checkedPair(eyes);s.look.eyeSource='creator'}
  return s
}
export function fixedLabel(name){
  const [frame,height,shape]=name.split('_')
  return [frame==='f'?'F':'M',{med:'Medium',srt:'Short',tal:'Tall'}[height],{nrw:'Average',unw:'Light',ovw:'Heavy'}[shape]].join(' · ')
}
export function labelOf(key){
  if(key===athleticKey)return 'Athletic'
  return names[key]||(/^ue:[fm]_/.test(key)?fixedLabel(key.slice(3)):key.replace(/^ue:/,''))
}
import {profile as dynamicsProfile} from '../dynamics/engine.js'
export function normalizeProject(input,library){
  const engine=savedEngine(input)
  if(!plain(input)||!input.preset&&!input.targets)throw Error('Choose a Humanoit project or MetaHuman DNA file')
  // Garment images and pattern records have their own validation and size limits.
  const {wardrobe,accessories,faceLibrary,lipLibrary,...ordinary}=input
  // Only these fixed-size, validated charts can exceed the normal string
  // budget. Keep that budget even for matching keys elsewhere in the file.
  const maps={}
  if(plain(ordinary.look)){
    const {faceMap,lipMap,...look}=ordinary.look
    if(faceMap!=null)unpackFaceMap(faceMap)
    validateLipLook(ordinary.look)
    if(faceMap!==undefined)maps.faceMap=faceMap
    if(lipMap!==undefined)maps.lipMap=lipMap
    ordinary.look=look
  }
  // Fixed-size binary offsets, like skin charts, exceed the string budget.
  const offsets=ordinary.head?.partOffsets
  if(offsets!==undefined){
    checkPartOffsets(offsets)
    ordinary.head={...ordinary.head}
    delete ordinary.head.partOffsets
  }
  // The bounded attachment size can exceed the ordinary numeric limit.
  // Validate only this exact slot, rather than broadening safe() globally.
  const background=ordinary.attachments?.[backgroundSlot]
  if(background!==undefined){
    ordinary.attachments={...ordinary.attachments}
    delete ordinary.attachments[backgroundSlot]
  }
  const source=safe(ordinary)
  if(background!==undefined)source.attachments[backgroundSlot]=checkedBackgroundAsset(background)
  if(offsets!==undefined)source.head.partOffsets={...offsets}
  if(plain(source.look))Object.assign(source.look,maps)
  const key=engine==='epic'&&source.version===3&&source.preset==='petite'?'asian':source.preset||'neutral'
  const native=engine==='epic'&&okKey(key)?library?.get(key):null
  if(!native&&key!=='neutral'&&!presetsFor(engine).includes(key))throw Error('This project references an unavailable preset')
  const base=native?nativeProject(native):project(key,engine)
  const s={...base}
  if(faceLibrary!=null){
    if(engine!=='epic'||!Array.isArray(faceLibrary)||faceLibrary.length>64)throw Error('Invalid project face library.')
    s.faceLibrary=faceLibrary.map(checkedFace)
    if(new Set(s.faceLibrary.map(row=>row.id)).size!==s.faceLibrary.length)throw Error('Duplicate face identifier.')
  }
  if(lipLibrary!=null){
    if(engine!=='epic'||!Array.isArray(lipLibrary)||lipLibrary.length>maxLipPresets)throw Error('Invalid project lip library.')
    s.lipLibrary=lipLibrary.map(checkedLipPreset)
    if(new Set(s.lipLibrary.map(row=>row.id)).size!==s.lipLibrary.length)throw Error('Duplicate lip preset identifier.')
  }
  if(engine==='epic'&&(source.startClip==='SunDance'||source.startClip==='Footsie'))s.startClip=source.startClip
  if(accessories!==undefined){
    if(engine!=='epic')throw Error('This accessory rig needs the original character engine.')
    s.accessories=validateSet(accessories,source.attachments)
  }
  if(wardrobe!=null){
    if(engine!=='epic')throw Error('An editable wardrobe needs the MetaHuman body.')
    s.wardrobe=normalizeWardrobe(wardrobe)
  }
  if(engine==='epic'&&plain(source.dynamics))s.dynamics=dynamicsProfile(source.dynamics)
  for(const [k,v] of Object.entries(source))if(k in base||['camera','scale','measurements','customId','rig'].includes(k))s[k]=v
  if(engine==='epic'&&plain(source.fitTargets)){
    const entries=Object.entries(source.fitTargets).filter(([id,v])=>/^([0-9]|[12][0-9])$/.test(id)&&
      Number.isFinite(v)&&source.targets?.[id]===v)
    if(entries.length)s.fitTargets=Object.fromEntries(entries)
  }
  if(typeof source.hairHistoryId==='string'&&/^[a-f0-9-]{36}$/.test(source.hairHistoryId))s.hairHistoryId=source.hairHistoryId
  const viewpoint=readViewpoint(source.viewpoint)
  if(viewpoint)s.viewpoint=viewpoint
  for(const k of core)s[k]={...base[k],...(plain(source[k])?source[k]:{})}
  Object.assign(s.look,readFidelity(s.look))
  const posed=normalizePosed(s.look)
  for(const key of Object.keys(posedDefaults))if(Object.hasOwn(s.look,key))s.look[key]=posed[key]
  // Older projects carried an unused default donor even when no blend was applied.
  const donors=donorsFor(engine)
  const available=id=>donors.includes(id)||okKey(id)&&library?.get(id)
  if(!s.blend.raw&&!available(s.blend.key)){
    if(s.blend.amount)throw Error('This project references an unavailable preset for blending')
    // Rig signatures include the original serialized blend, even at zero weight.
    if(!source.rig)delete s.blend.key
  }
  // The short-lived multi-source picker included unweighted placeholders.
  // Drop unused slots on reopen. Never replace a weighted source with a different body.
  if(engine==='epic'&&Array.isArray(s.layers))for(const layer of s.layers){
    if(!Array.isArray(layer?.sources))continue
    for(const row of layer.sources){
      if(row?.key==='body:Cameron')row.key=athleticKey
      else if(row?.weight===0&&typeof row.key==='string'&&row.key.startsWith('body:'))row.key=athleticKey
    }
  }
  const canBlend=id=>available(id)||(engine==='epic'&&id===athleticKey)
  if(Array.isArray(s.layers)&&s.layers.some(layer=>layer?.sources?.some?.(row=>!canBlend(row?.key))))
    throw Error('This project references an unavailable preset for blending')
  // A development build used the numeric Reference contour sculpt's key.
  // Only migrate nested profiles. Keep existing custom leg sculpts intact.
  if(plain(s.detail.contour)){
    s.detail.localContours??=s.detail.contour
    delete s.detail.contour
  }
  if('localContours' in s.detail)checkContour(s.detail.localContours)
  if('proportions' in s.detail)checkProportions(s.detail.proportions)
  if('proportionVersion' in s.detail&&s.detail.proportionVersion!==2)throw Error('Unsupported body proportion version.')
  if('age' in s.detail){
    const {age}=s.detail
    if(!validAge(age))throw Error('Invalid adult age.')
    setAge(s,age)
  }
  if('muscleDefinition' in s.detail){
    const v=s.detail.muscleDefinition
    if(!Number.isFinite(v)||v<0||v>100)throw Error('Invalid muscle definition')
  }
  delete s.detail.definitionSource
  // Old drafts stored the preset cut exactly like an explicit selection.
  // Hide only an unchanged default, retaining it for one-click recovery.
  if(!['none','crop','bun','studio'].includes(s.look.hair))s.look.hair='none'
  if(typeof source.look?.showHair!=='boolean'){
    const oldCut=native?(native.values[28]>0?'bun':'crop'):
      key==='neutral'?'none':'bun'
    const automatic=engine==='epic'&&base.look.hair==='none'&&s.look.hair===oldCut&&oldCut!=='none'
      &&source.look?.hairColor===base.look.hairColor&&!s.look.groom
    s.look.showHair=!automatic
  }
  // Older saved looks were authored with the simple iris controls.
  if(source.look&&source.look.creatorEyes==null&&source.look.eyeColor!=null){
    delete s.look.creatorEyes;delete s.look.eyeSource
  }
  if(s.look.creatorEyes)s.look.creatorEyes=checkedPair(s.look.creatorEyes)
  if(s.look.eyeSides)s.look.eyeSides=checkedSides(s.look.eyeSides)
  validatePupilResponse(s.look)
  if(source.look&&source.look.creatorMakeup==null){
    delete s.look.creatorMakeup;delete s.look.makeupBase
  }
  if(s.look.creatorMakeup)s.look.creatorMakeup=checkedMakeup(s.look.creatorMakeup)
  if(s.look.creatorMaterials)s.look.creatorMaterials=checkedMaterialSet(s.look.creatorMaterials)
  // Missing on earlier project files. Don't silently replace a painted
  // material with a new default when reopening one of those files.
  if(source.look&&source.look.creatorSkin==null||engine!=='epic'){
    delete s.look.creatorSkin;delete s.look.skinSource;delete s.look.creatorFinish
  }
  s.look.skinLibrary=libraryId(s.look.skinLibrary)
  if(s.look.creatorSkin){
    s.look.creatorSkin=checkedSkin(s.look.creatorSkin)
    if(!['creator','studio'].includes(s.look.skinSource))throw Error('Invalid skin source.')
    if(s.look.creatorFinish!==undefined&&typeof s.look.creatorFinish!=='boolean')throw Error('Invalid skin finish.')
  }
  if(typeof s.look.makeupBase!=='string'||!/^#[0-9a-f]{6}$/i.test(s.look.makeupBase))delete s.look.makeupBase
  for(const [k,check] of [['creatorDental',dentalSettings],['creatorLashes',lashSettings]]){
    if(source.look&&source.look[k]==null)delete s.look[k]
    else if(s.look[k])s.look[k]=check(s.look[k])
  }
  s.head={...faceSettings(),...s.head}
  checkFaceSteps(s.head)
  if(!plain(s.head.teeth))s.head.teeth={}
  if(source.head&&source.head.teeth==null)s.head.teeth={}
  delete s.head.faceFidelity
  checkPerformanceValues(s.head)
  checkDentalIdentity(s.head)
  checkSmoothing(s.head.smoothing,s.head.localSmoothing)
  checkNeckFit(s.head.neckFit)
  if(source.head&&source.head.lashes==null)s.head.lashes='default'
  s.digits={...s.digits,left:{...s.digits.left},right:{...s.digits.right}}
  for(const side of ['left','right']){
    if(s.digits[side].relax!=null)s.digits[side].relax=restProfile(s.digits,side)
  }
  const sections=source.detail?.sections??source.sections
  if(engine==='epic'&&sections?.units!=null&&sections.units!==legacyDetail.sections.units){
    // Standalone profiles have their own coordinate system. Matching them
    // against the old drawing would silently replace the author's stations.
    validateSections(sections)
    s.detail.sections=sections
  }else if(engine==='epic'&&sections){
    s.detail={...structuredClone(legacyDetail),...s.detail}
    s.detail.sections=mergeSections(legacyDetail.sections,sections)
    // Keep old edits available, but never re-enable an automatic sculpt.
    if(!source.detail?.sections?.authored){
      s.custom=false
      s.clean=false
    }
    s.detail.sections.authored=true
    s.detail.survey={...legacyDetail.survey,...s.detail.survey}
    if(sections?.surface?.chestBlend==null&&s.detail.armCap===-18)s.detail.armCap=legacyDetail.armCap
  }
  if('seamTension' in s.look)s.look.seamTension=clamp(Number(s.look.seamTension)||0,0,100)
  if('tailored' in s.look)s.look.tailored=s.look.tailored===true
  for(const key of ['textureFullFrames','textureDirectX','textureOverrides'])if(key in s.look)s.look[key]=s.look[key]===true
  if('textureMaskSize' in s.look)s.look.textureMaskSize=s.look.textureMaskSize===2048?2048:1024
  if(source.poseGround!=null){
    if(!Number.isFinite(source.poseGround)||Math.abs(source.poseGround)>4)throw Error('Invalid pose ground height.')
    s.poseGround=source.poseGround
  }
  if(engine==='epic'&&source.fittedArms===true)s.fittedArms=true
  if(source.keepRootHeight===true&&s.poseOffsets)s.keepRootHeight=true
  if(engine==='epic'&&s.keepRootHeight&&source.footContact!=null){
    const support={}
    for(const [field,max] of [['compression',.01],['previousLoad',1]]){
      const {left,right}=source.footContact[field]??{}
      if(![left,right].every(x=>Number.isFinite(x)&&x>=0&&x<=max))throw Error('Invalid retained foot contact.')
      support[field]={left,right}
    }
    s.footContact=support
  }
  if(s.look.quality)s.look.quality=verifiedQuality(s.look.quality)
  normalizeCloseLights(s.look)
  if('footDetail' in s.look){
    const detail=checkedFootDetail(s.look.footDetail)
    if(engine==='epic'&&Object.keys(detail).length)s.look.footDetail=detail
    else delete s.look.footDetail
  }
  if('handDetail' in s.look){
    const detail=checkedHandDetail(s.look.handDetail)
    if(engine==='epic'&&Object.keys(detail).length)s.look.handDetail=detail
    else delete s.look.handDetail
  }
  for(const key of ['mapFaceStrength','mapFaceDetail','mapFaceScatter','mapFaceChromaStrength','mapBodyStrength'])if(key in s.look)s.look[key]=clamp(Number(s.look[key])||0,0,100)
  if('glutes' in s.detail){
    const validated=gluteSettings(s.detail.glutes)
    if(validated)s.detail.glutes=validated
    else delete s.detail.glutes
  }
  if('breasts' in s.detail){
    const validated=breastSettings(s.detail.breasts)
    if(validated)s.detail.breasts=validated
    else delete s.detail.breasts
  }
  if(!Array.isArray(s.layers))s.layers=[]
  if(engine==='momentum')s.layers=[]
  s.engine=engine;s.preset=key;s.version=3
  if(typeof s.name!=='string')s.name=base.name
  s.name=s.name.trim().slice(0,80)||base.name
  if(!Object.hasOwn(engine==='momentum'?momentumPoses:poses,s.pose))s.pose=base.pose
  if(!['nocturne','sand','daylight','graphite','softbox','none'].includes(s.look.light))s.look.light='nocturne'
  if(!['nocturne','sand','daylight','graphite','softbox'].includes(s.look.sceneRigPreset))delete s.look.sceneRigPreset
  if(s.look.environmentResolution!==undefined)s.look.environmentResolution=lightingResolution(s.look.environmentResolution)
  checkPipelines(s.look)
  for(const key of ['animeFace','drawingFit','calibrateDrawings','sideArmPose']){
    if(typeof s.look[key]!=='boolean')delete s.look[key]
  }
  if(source.clothing!==undefined)s.look.clothing=source.clothing!==false
  if(source.engine==null&&!source.ranges&&Object.hasOwn(presets,key)){
    // Legacy prototypes incorrectly used every preset input as a lock.
    s.targets=Object.fromEntries(Object.entries(s.targets).filter(([k,v])=>presets[key][k]!==v))
  }
  if(!plain(s.translations)||Object.entries(s.translations).some(([name,v])=>!/^\w{1,80}$/.test(name)||!Array.isArray(v)||v.length!==3||!v.every(x=>Number.isFinite(x)&&Math.abs(x)<=4)))throw Error('The saved pose contains invalid translations')
  for(const [name,v] of Object.entries(s.angles)){
    if(engine==='momentum'&&/^\d+$/.test(name)&&Number.isFinite(v))continue
    if(!Array.isArray(v)||v.length!==3||!v.every(x=>Number.isFinite(x)&&Math.abs(x)<=360))delete s.angles[name]
  }
  if(engine==='epic'){
    for(const layer of s.layers){
      if(!plain(layer))throw Error('Invalid body blend')
      if(layer.anchor!=null&&(!Array.isArray(layer.anchor)||layer.anchor.length!==429||!layer.anchor.every(x=>Number.isFinite(x)&&Math.abs(x)<500)))throw Error('Invalid blend origin')
      if(layer.pins!=null&&(!plain(layer.pins)||Object.entries(layer.pins).some(([id,v])=>!/^([0-9]|[12][0-9])$/.test(id)||[5,22].includes(+id)||!Number.isFinite(v)||Math.abs(v)>1000)))throw Error('Invalid blend pins')
    }
    for(const [k,v] of Object.entries(s.targets))if(!/^([0-9]|[12][0-9])$/.test(k)||[5,22].includes(+k)||!Number.isFinite(v)||Math.abs(v)>1000)delete s.targets[k]
    if(s.poseOffsets!=null&&(!plain(s.poseOffsets)||Object.entries(s.poseOffsets).some(([name,v])=>!/^\w{1,80}$/.test(name)||!Array.isArray(v)||v.length!==6||!v.every((x,i)=>Number.isFinite(x)&&Math.abs(x)<=4&&(i<3||x>-.99)))))throw Error('The saved pose contains invalid joint offsets')
    for(const [k,length] of [['prior',288],['solved',429],['sourceRaw',429]])if(s[k]!=null&&(!Array.isArray(s[k])||s[k].length!==length||!s[k].every(x=>Number.isFinite(x)&&Math.abs(x)<500)))throw Error('The '+k+' control vector is invalid')
    s.reference=true
  }
  s.ranges={...defaultRanges,...s.ranges}
  if('creatorFit' in s.ranges)s.ranges.creatorFit=s.ranges.creatorFit===true
  s.ranges.multiplier=clamp(+s.ranges.multiplier||2.5,1,5)
  if('globalScale' in source)s.globalScale=globalScale(source)
  s.bodyDelta=clamp(Number.isFinite(s.bodyDelta)?s.bodyDelta:1,0,1)
  s.amount=clamp(Number.isFinite(+s.amount)?+s.amount:100,0,100)
  const slots=['outer','head','bottom','body','face','groom',backgroundSlot,...paintSlots,...posedSlots,...legacyTextureSlots,...materialFiles,...referenceSlots,...rigSlots]
  for(const [slot,x] of Object.entries(s.attachments)){
    if(!plain(x)||typeof x.id!=='string'||!/^[0-9a-f]{64}$/.test(x.id))throw Error('Invalid attachment reference')
    if(voiceSlot(slot))checkVoice(slot,x)
    else if(performanceSlot(slot))checkPerformance(slot,x)
    else if(!slots.includes(slot))throw Error('Invalid attachment reference')
  }
  if(s.attachments[backgroundSlot])s.attachments[backgroundSlot]=checkedBackgroundAsset(s.attachments[backgroundSlot])
  const sceneBackground=checkedBackground(s.look.sceneBackground,s.attachments[backgroundSlot],{stored:true})
  if(sceneBackground)s.look.sceneBackground=sceneBackground
  else delete s.look.sceneBackground
  validatePoseCharts(s.attachments)
  if(s.attachments.mapFaceChroma)validateFaceChroma(s.attachments.mapFaceChroma)
  validateRig(s)
  for(const slot of referenceSlots)if(s.attachments[slot])validateReference(s.attachments[slot],slot)
  if(s.look.hair==='studio'||s.look.groom)validateGroom(s.look.groom,!!s.attachments.groom,{project:true})
  if(s.look.hair==='studio'&&retiredCut(s.look.groom.cut))s.look.hair='none'
  return s
}
export function legacyDraft(){return json(current)||json('forma.preview.3')||json('forma.preview.2')||json('forma.live')}
// Only remember the library selection here. Assistant recovery is tab-specific.
const selection='forma.savedProjectId'
export function lastSavedProject(records){
  const id=json(selection)??legacyDraft()?.resetPoint?.id
  return records.find(row=>row.id===id)
}
export function rememberSavedProject(id){
  try{localStorage.setItem(selection,JSON.stringify(id||''))}catch{}
}
export {pref,setPref} from './preferences.js'
function copyRecent(assets,from,id){
  const rows=assets.getAll(recentRange(from))
  rows.onsuccess=()=>{
    for(const row of rows.result)assets.add(row,recentPrefix(id)+row.recentId)
  }
  const outfits=assets.getAll(outfitRange(from))
  outfits.onsuccess=()=>{
    for(const row of outfits.result)assets.add(row,outfitPrefix(id)+row.id)
  }
  return rows
}
export function forkProjectHistory(from,id){
  return tx('assets','readwrite',assets=>copyRecent(assets,from,id))
}

export async function saveProject(state,thumb,id=crypto.randomUUID(),copyHistory=false,cloth=[]){
  // Use the same wardrobe version locally as in the portable project.
  if(state.accessories)encodeSet(state.accessories,state.attachments)
  if(state.wardrobe)state={...state,wardrobe:checkWardrobeSize(state.wardrobe).data}
  // Fork only the recipes, in the same transaction as the new project.
  await tx('projects','readwrite',(projects,t)=>{
    if(copyHistory){
      copyRecent(t.objectStore('assets'),state.hairHistoryId,id)
      state={...state,hairHistoryId:id}
    }
    return projects.put({id,updated:Date.now(),thumb,state,cloth},id)
  },copyHistory?['assets']:[])
  return id
}
// A completed preview can fill in the cache beside the saved settings.
// Check the revision inside the write transaction so a later save (even
// from another tab) or a deletion always wins. Preserve the save time.
export async function cacheClothPreview(project,id,drape){
  const fit=project?.cloth?.find(entry=>entry.id===id)
  if(!fit||fit.key!==drape.key||!samePose(fit.pose,drape.rotations))return
  await tx('projects','readwrite',projects=>{
    const read=projects.get(project.id)
    read.onsuccess=()=>{
      const row=read.result
      if(row?.updated!==project.updated)return
      const entry=row.cloth?.find(entry=>entry.id===id)
      if(!entry||entry.key!==drape.key||!samePose(entry.pose,drape.rotations))return
      entry.preview=drape
      projects.put(row,row.id)
    }
    return read
  })
  fit.preview=drape
}
export const removeProject=id=>tx('projects','readwrite',t=>t.delete(id))
// String keys with a prefix cannot collide with content-addressed assets.
// Store only a recipe, a thumbnail and a reference to the immutable wig.
export async function listHairstyles(){
  const rows=await tx('assets','readonly',t=>t.getAll(IDBKeyRange.bound('hair:','hair:~')))
  return rows.sort((a,b)=>b.updated-a.updated)
}
export async function saveHairstyle({name,thumb,groom,color,item}){
  if(!name.trim()||groom.pending||!/^#[0-9a-f]{6}$/i.test(color))throw Error('Choose a name and a finished hairstyle.')
  validateGroom(groom,!!item)
  if(item)await getAsset(item.id)
  const row={id:crypto.randomUUID(),updated:Date.now(),name:name.trim().slice(0,64),thumb,groom,color,item}
  await tx('assets','readwrite',t=>t.add(row,'hair:'+row.id))
  return row
}
export const removeHairstyle=id=>tx('assets','readwrite',t=>t.delete('hair:'+id))
// Recent recipes share the immutable asset with the applied and library copies.
// Keep this index outside the undo stack and project snapshots.
const recentPrefix=projectId=>'recent:'+projectId+':'
const recentRange=projectId=>IDBKeyRange.bound(recentPrefix(projectId),recentPrefix(projectId)+'~')
export async function listRecentHairstyles(projectId){
  const rows=await tx('assets','readonly',t=>t.getAll(recentRange(projectId)))
  return rows.sort((a,b)=>b.updated-a.updated)
}
export async function saveRecentHairstyle(projectId,{recentId,name,groom,item,color,thumb}){
  if(!projectId||!recentId||groom.pending||!item||!/^#[0-9a-f]{6}$/i.test(color))throw Error('Cannot keep an unfinished hairstyle.')
  validateGroom(groom,true)
  const row={recentId,name,groom:structuredClone(groom),item,color,thumb,updated:Date.now()}
  await tx('assets','readwrite',t=>t.put(row,recentPrefix(projectId)+recentId))
}
export const removeRecentHairstyle=(projectId,recentId)=>tx('assets','readwrite',t=>t.delete(recentPrefix(projectId)+recentId))
async function digest(bytes){
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('')
}
export async function saveAsset(bytes,name,metadata={}){
  return storeAsset(await digest(bytes),bytes,name,metadata)
}
async function storeAsset(id,bytes,name,metadata){
  await tx('assets','readwrite',t=>t.put(bytes,id))
  return {id,name:name.slice(0,144),...metadata}
}
export async function getAsset(id){
  const bytes=await tx('assets','readonly',t=>t.get(id))
  if(!bytes)throw Error('Missing source file. Open the bundled Humanoit project to restore it.')
  return bytes
}
// A shared project scope follows the existing hair history through Save As.
// Only the outfit travels between characters. No body or reference assets.
const outfitPrefix=scope=>scope?'outfit:project:'+scope+':':'outfit:library:'
const outfitRange=scope=>IDBKeyRange.bound(outfitPrefix(scope),outfitPrefix(scope)+'~')
// A new bake on a hidden alternative should refresh the same recent look.
// Keep the full stack in the stored snapshot, including both top bakes.
function recentOutfitKey(data){
  const items=data.items.map(({region,drape,...item})=>item.visible?{...item,drape}:item)
  return digest(strToU8(JSON.stringify({items,maps:data.maps})))
}
export async function listOutfits(scope){
  const rows=await tx('assets','readonly',t=>t.getAll(outfitRange(scope)))
  rows.sort((a,b)=>b.updated-a.updated)
  if(!scope)return rows
  const latest=new Map()
  for(const row of rows){
    const key=row.lookKey||await recentOutfitKey(row.data)
    const copy=latest.get(key)
    if(copy)copy.previous.push(row.id)
    else latest.set(key,{...row,previous:[]})
  }
  return [...latest.values()]
}
export async function saveOutfit(wardrobe,thumb,scope,name=outfitName(wardrobe)){
  if(!name.trim()||!outfitName(wardrobe))throw Error('Choose a name and a visible garment.')
  // The website keeps no wearer's body. The automatic recent list passes it by.
  if(web&&wardrobe.items.some(item=>item.geometry?.wearer)){
    if(scope)return null
    throw Error('A fitted garment carries the shape of its wearer and cannot be saved to the library on the website. Save the project instead.')
  }
  // The editor may keep editing these regions while the digest is running.
  const data=structuredClone(checkWardrobeSize(wardrobe).data)
  const id=scope?await recentOutfitKey(data):crypto.randomUUID()
  const row={id,name:name.trim().slice(0,64),thumb,updated:Date.now(),data}
  if(scope)row.lookKey=id
  await tx('assets','readwrite',t=>{
    const add=t.put(row,outfitPrefix(scope)+id)
    if(scope){
      const recent=t.getAll(outfitRange(scope))
      recent.onsuccess=()=>{
        const rows=recent.result.sort((a,b)=>b.updated-a.updated)
        for(const old of rows.slice(6))t.delete(outfitPrefix(scope)+old.id)
      }
    }
    return add
  })
  return row
}
export const removeOutfit=({id,previous=[]},scope)=>tx('assets','readwrite',t=>{
  for(const key of previous)t.delete(outfitPrefix(scope)+key)
  return t.delete(outfitPrefix(scope)+id)
})

// A private face collection travels in the project archive. The browser
// library holds independent copies and never stores the rest of the project.
export function checkedFace(row){
  if(!plain(row)||typeof row.id!=='string'||!/^[a-f0-9-]{36}$/.test(row.id)||
    typeof row.name!=='string'||!row.name.trim()||row.name.length>64||
    typeof row.thumb!=='string'||row.thumb.length>128000||!/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(row.thumb)||
    !plain(row.head)||!plain(row.look)||!plain(row.lighting)||typeof row.head.preset!=='string')
    throw Error('Invalid saved face.')
  return {id:row.id,name:row.name.trim(),thumb:row.thumb,...checkedRecipe(row)}
}
export function checkedRecipe(row){
  // Reuse the editor's existing decoders for controls and the fixed-size
  // pigment map. No recursive collections or attachment references.
  const face=captureFace(normalizeProject({engine:savedEngine(row),preset:'neutral',head:row.head,look:{...row.look,...row.lighting}}))
  if(row.recommendedFill===undefined)delete face.recommendedFill
  else{
    if(!isFillPipeline(row.recommendedFill))throw Error('Invalid face render pipeline.')
    face.recommendedFill=row.recommendedFill
  }
  return face
}
export async function listFaces(){
  const rows=await tx('assets','readonly',t=>t.getAll(IDBKeyRange.bound('face:','face:~')))
  return rows.filter(row=>knownEngine(row)==='epic').sort((a,b)=>b.updated-a.updated).map(checkedFace)
}
export async function saveFace(row){
  const face=checkedFace(row)
  await tx('assets','readwrite',t=>t.put({...face,updated:Date.now()},'face:'+face.id))
}
export const removeFace=id=>tx('assets','readwrite',t=>t.delete('face:'+id))

// Browser presets live alongside the face library. Only explicit copies
// made in This project are carried in the project archive.
export const maxLipPresets=32
const lipLibraryBudget=25e6
export async function listLipPresets(){
  const rows=await tx('assets','readonly',t=>t.getAll(IDBKeyRange.bound('lip:','lip:~')))
  return rows.sort((a,b)=>b.updated-a.updated).map(checkedLipPreset)
}
export async function saveLipPreset(row){
  const preset=checkedLipPreset(row)
  await tx('assets','readwrite',t=>t.put({...preset,updated:Date.now()},'lip:'+preset.id))
}
export const removeLipPreset=id=>tx('assets','readwrite',t=>t.delete('lip:'+id))

// Keep the ordinary JSON budget even for files with a personalized surface.
// The extra space only covers the fixed-size base64 chart and its key.
const projectBudget=2e6,lipBudget=700000
function projectLimit(doc){
  const chart=doc?.look?.lipMap
  const extra=typeof chart==='string'?Math.min(lipBudget,chart.length+32):0
  return projectBudget+extra
}
function checkProjectSize(doc,length){
  if(length>projectLimit(doc))throw Error('This archive exceeds the local project budget')
}
// A preview may offer an edit only if its project.json can be saved. Use
// the compact fallback from projectFiles. Detached files contribute just
// their SHA-256 strings, so this check never loads or hashes the wardrobe.
export function preflightProject(state){
  const {wardrobe,faceLibrary,lipLibrary,...doc}=state
  for(const layer of faceWraps(doc.head))checkWrap(layer)
  const hash='0'.repeat(64)
  if(faceLibrary?.length)doc.faceLibraryHash=hash
  if(lipLibrary?.length)doc.lipLibraryHash=hash
  if(wardrobe)doc.wardrobeHash=hash
  const bytes=strToU8(JSON.stringify(doc)).length
  checkProjectSize(doc,bytes)
  return {bytes,limit:projectLimit(doc)}
}
function readDocument(bytes){
  if(bytes.byteLength>projectBudget+lipBudget)throw Error('Choose a valid Humanoit file')
  const doc=JSON.parse(strFromU8(bytes))
  savedEngine(doc)
  checkProjectSize(doc,bytes.byteLength)
  return doc
}
export async function projectFiles(s){
  const {wardrobe,accessories,faceLibrary,lipLibrary,...doc}=s
  const files={}
  if(accessories?.length){
    const data=encodeSet(accessories,s.attachments)
    files['accessories.json']=data
    doc.accessoriesHash=await digest(data)
  }
  if(faceLibrary?.length){
    const data=strToU8(JSON.stringify(faceLibrary))
    if(data.length>48e6||faceLibrary.length>64)throw Error('Reduce the number of project faces before exporting.')
    files['faces.json']=data
    doc.faceLibraryHash=await digest(data)
  }
  if(lipLibrary?.length){
    if(lipLibrary.length>maxLipPresets)throw Error('Reduce the number of project lip presets before exporting.')
    const data=strToU8(JSON.stringify(lipLibrary.map(checkedLipPreset)))
    if(data.length>lipLibraryBudget)throw Error('The lip preset library exceeds the project budget.')
    files['lips.json']=data
    doc.lipLibraryHash=await digest(data)
  }
  if(wardrobe){
    const {bytes:data}=checkWardrobeSize(wardrobe)
    files['wardrobe.json']=data
    doc.wardrobeHash=await digest(data)
  }
  // Indenting every coordinate of a dense sculpt can exceed the project
  // budget on its own. Keep formatted files when they already fit.
  let json=strToU8(JSON.stringify(doc,null,2))
  if(json.length>projectLimit(doc))json=strToU8(JSON.stringify(doc))
  checkProjectSize(doc,json.length)
  files['project.json']=json
  return files
}
export function assemblyIncludesProject(s){
  // A hidden weighted layer can still contain the original wearer's shape
  // and references to private maps. Keep those in the editable project.
  if(s.wardrobe?.items?.some(item=>item.geometry?.skin))return false
  return !['body','face'].some(slot=>dnaAttachment(slot,s.attachments?.[slot]))
}

// An imported identity cannot be reopened faithfully without its source.
// In that case the assembly carries the fitted model and editing records only.
export async function assemblyProjectFiles(s,read=getAsset){
  if(!assemblyIncludesProject(s))return {}
  const copy=detachRig({...s,attachments:{...s.attachments}})
  const files=await projectFiles(copy)
  for(const item of Object.values(copy.attachments)){
    const bytes=new Uint8Array(await read(item.id))
    if(/\.dna$/i.test(item.name)||bytes[0]===68&&bytes[1]===78&&bytes[2]===65&&bytes[3]===0)return {}
    files['assets/'+item.id]=bytes
  }
  return files
}

// The stored garment maps which a wardrobe names, as files of an archive.
export async function garmentMapFiles(wardrobe){
  const ids=storedMapIds(wardrobe?.items)
  const list=await Promise.all(ids.map(async id=>new Uint8Array(await getAsset(id))))
  checkStoredMaps(new Map(ids.map((id,i)=>[id,list[i]])),wardrobe)
  return Object.fromEntries(ids.map((id,i)=>['assets/'+id,list[i]]))
}
export async function bundle(s,thumbnail){
  const files=await projectFiles(s)
  for(const item of Object.values(s.attachments||{})){
    const data=await getAsset(item.id)
    files['assets/'+item.id]=data instanceof Uint8Array?data:new Uint8Array(data)
  }
  Object.assign(files,await garmentMapFiles(s.wardrobe))
  if(thumbnail)files['thumbnail.jpg']=Uint8Array.from(atob(thumbnail.split(',')[1]),c=>c.charCodeAt(0))
  // Transfer the freshly serialized files and IndexedDB asset copies, but
  // leave any shared migration record buffers on the main thread.
  const transfer=Object.values(files).map(bytes=>bytes.buffer)
  if(web&&s.engine==='epic'&&(s.attachments?.body||s.attachments?.face)){
    const {includeMigration}=await import('../character/project-migration.js')
    await includeMigration(s,files)
  }
  if(typeof Worker==='undefined')return zipSync(files,{level:1})
  const worker=new Worker(new URL('./project-zip-worker.js',import.meta.url),{type:'module'})
  try{
    return await new Promise((resolve,reject)=>{
      worker.onmessage=event=>resolve(event.data)
      worker.onerror=worker.onmessageerror=()=>reject(Error('Could not compress this project.'))
      worker.postMessage(files,transfer)
    })
  }finally{worker.terminate()}
}
const migrations=new WeakSet()
export const needsPrivateCopy=state=>migrations.has(state)
async function prepareOlderProject(state,files,changed){
  if(import.meta.env?.HUMANOIT_PROFILE_ONLY&&await migratePartOffsets(state.head))changed=true
  const paint=paintSlots.some(k=>state.attachments[k]&&!state.attachments[k].chart)
  if(state.attachments.body||state.attachments.face||paint){
    const {prepareMigration}=await import('../character/project-migration.js')
    if(await prepareMigration(state,files,paint))changed=true
  }
  if(changed)migrations.add(state)
  return state
}

export async function readProject(bytes,library,{referencesOnly=false,faceOnly=false}={}){
  if(bytes.byteLength>projectArchiveLimit)throw Error('The project is too large to load in this browser')
  if(bytes[0]===80&&bytes[1]===75){
    const budget=projectArchiveBudget(bytes)
    const files=unzipSync(bytes,{filter:f=>{
      if(f.name!=='project.json'&&(faceOnly||!['faces.json','lips.json','wardrobe.json','accessories.json'].includes(f.name)&&!/^assets\/[a-f0-9]{64}$/.test(f.name)))return false
      budget(f)
      if(f.name==='lips.json'&&f.originalSize>lipLibraryBudget)throw Error('The lip preset library exceeds the project budget.')
      if(f.name==='accessories.json'&&f.originalSize>accessoryBudget||f.name==='faces.json'&&f.originalSize>48e6||f.name==='wardrobe.json'&&f.originalSize>wardrobeBudget||f.name==='project.json'&&f.originalSize>projectBudget+lipBudget)throw Error('This archive exceeds the local project budget')
      return true
    }})
    if(!files['project.json'])throw Error('The ZIP has no Humanoit project')
    let doc=readDocument(files['project.json'])
    const previous=doc.preset
    if(faceOnly)return normalizeSavedProject(doc,library,normalizeProject)
    if(doc?.faceLibraryHash!==undefined||files['faces.json']){
      const data=files['faces.json']
      if(!data||await digest(data)!==doc?.faceLibraryHash)throw Error('The face library is incomplete.')
      doc.faceLibrary=JSON.parse(strFromU8(data))
      delete doc.faceLibraryHash
    }
    if(doc?.lipLibraryHash!==undefined||files['lips.json']){
      const data=files['lips.json']
      if(!data||await digest(data)!==doc?.lipLibraryHash)throw Error('The lip library is incomplete.')
      doc.lipLibrary=JSON.parse(strFromU8(data))
      delete doc.lipLibraryHash
    }
    if(doc?.accessoriesHash!==undefined||files['accessories.json']){
      const data=files['accessories.json']
      if(!data||await digest(data)!==doc?.accessoriesHash)throw Error('The accessory set is incomplete.')
      doc.accessories=decodeSet(data,doc.attachments)
      delete doc.accessoriesHash
    }
    if(doc?.wardrobeHash!==undefined||files['wardrobe.json']){
      const data=files['wardrobe.json']
      if(!data||await digest(data)!==doc?.wardrobeHash)throw Error('The wardrobe is incomplete.')
      doc.wardrobe=JSON.parse(strFromU8(data))
      delete doc.wardrobeHash
    }
    if(web&&!referencesOnly&&doc.version===3&&doc.engine==='epic'&&!doc.rig&&
      /^ue:[a-zA-Z0-9_-]+$/.test(doc.preset)&&!library?.get(doc.preset)){
      const {recoverWithCopy}=await import('./project-recovery.js')
      doc=await recoverWithCopy(doc,files)
    }
    const s=await normalizeSavedProject(doc,library,normalizeProject)
    // Check every file before the first is stored.
    const wanted=[]
    const check=async(id,name)=>{
      const asset=files['assets/'+id]
      if(!asset||await digest(asset)!==id)throw Error('A project attachment is incomplete')
      wanted.push([id,asset,name])
    }
    for(const [slot,item] of Object.entries(s.attachments)){
      if(referencesOnly&&!referenceSlots.includes(slot))continue
      await check(item.id,item.name)
    }
    const maps=referencesOnly?[]:storedMapIds(s.wardrobe?.items)
    for(const id of maps)await check(id,'garment-map.png')
    checkStoredMaps(new Map(maps.map(id=>[id,files['assets/'+id]])),s.wardrobe)
    for(const file of wanted)await storeAsset(...file)
    if(web&&!referencesOnly&&s.engine==='epic')return prepareOlderProject(s,files,s.preset!==previous)
    return s
  }
  if(referencesOnly)throw Error('Choose a bundled project with reference images.')
  const doc=readDocument(bytes)
  const state=await normalizeSavedProject(doc,library,normalizeProject)
  return web&&!faceOnly&&state.engine==='epic'?prepareOlderProject(state,{},doc.preset!==state.preset):state
}
export const projectExtension='.humanoit'
export const projectTypes=projectExtension+',.ultrahuman,.forma'
export const projectFilename=s=>slug(s.name)+projectExtension
