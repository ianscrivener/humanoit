import {savedEngine} from '../app/studio-presets.js'
import {checkNeckFit} from '../survey/neck.js'
import {checkDentalIdentity} from '../head/dental-identity.js'
import {materialPreset,readMaterialPreset,applyMaterialPreset} from '../portrait/eye-settings.js'
import {dentalSettings,lashSettings} from '../portrait/head-properties.js'
import {accents} from '../portrait/accents.js'
import {maxPoints} from '../head/precision.js'
import {checkSmoothing} from '../head/smoothing.js'
import {checkFaceSteps} from '../head/operations.js'
import {checkWrap} from '../head/wrap.js'
import {anatomy} from '../head/anatomy.js'
import {beardKeys,appearanceControls,defaults} from '../portrait/complexion.js'
import {checkPartOffsets,migratePartOffsets} from '../head/part-offsets.js'
import {checkPerformanceValues,fidelityFileKeys,readFidelity} from '../portrait/fidelity-file.js'
import {validateLipLook} from '../lips/map.js'
const lipKeys=appearanceControls.filter(c=>c.group==='Lips').map(c=>c.id)
export const sharedKey='forma.face.saved.1'
export const draftKey='forma.face.draft.1'
export const lookDefaults={...defaults,...Object.fromEntries(accents.map(c=>[c.id,0])),skin:'#e7bba8',hair:'none',hairColor:'#261e1d',frame:-.85,light:'daylight',portraitScatter:85,portraitContrast:0,portraitAngle:0}
export function faceDocument(head={},look={},name='Untitled face'){
  const copy=structuredClone(head)
  delete copy.faceFidelity
  if(copy.preset&&!copy.preset.includes(':')&&/^[A-Z]/.test(copy.preset))copy.preset='ue:'+copy.preset
  const vars=Object.fromEntries(Object.entries(lookDefaults).map(([k,v])=>[k,look[k]??v]))
  Object.assign(vars,readFidelity(look))
  if(look.lipMap!=null)vars.lipMap=look.lipMap
  if(look.creatorDental)vars.creatorDental=dentalSettings(look.creatorDental)
  if(look.creatorLashes)vars.creatorLashes=lashSettings(look.creatorLashes)
  return {version:1,name,eyeMaterial:materialPreset(look,name),head:{preset:'neutral',values:{},expression:{},precision:{version:1,strength:1,points:{}},...copy},look:vars}
}
const faceLimit=1.2e6 // Includes the optional lip chart.
const fileLimit=faceLimit+1024*1024
function checkFaceSize(doc,size,message='Face file too large'){
  if(size<=faceLimit)return
  if(size>fileLimit)throw Error(message)
  const {localSmoothing,wrap,...head}=doc?.head??{}
  const {faceGroom,...look}=doc?.look??{}
  // Share the bounded extra space between verified brush paths and
  // smoothing or scan offsets. Blend snapshots count toward the base limit.
  checkWrap(wrap)
  checkSmoothing(head.smoothing,localSmoothing)
  if(faceGroom!==undefined)readFidelity({faceGroom})
  if((!localSmoothing&&!wrap&&!faceGroom?.length)||new Blob([JSON.stringify({...doc,head,look})]).size>faceLimit)
    throw Error(message)
}

// Keep ordinary documents readable, but drop indentation before refusing
// an export. Measure the same UTF-8 bytes Face Studio will see on import.
export function faceJSON(doc){
  const compact=doc.head.localSmoothing||doc.head.blendFinishes?.length||doc.look?.faceGroom?.length||doc.look?.faceGroomPhoto?.locks?.length
  let text=JSON.stringify(doc,null,compact?0:2)
  let size=new Blob([text]).size
  if(!compact&&size>faceLimit){
    text=JSON.stringify(doc)
    size=new Blob([text]).size
  }
  checkFaceSize(doc,size,'Face file too large to reopen. Undo recent blends or brush edits and try again.')
  return text
}

export async function readFaceFile(file){
  if(file.size>fileLimit)throw Error('Face file too large')
  const doc=JSON.parse(await file.text())
  savedEngine(doc)
  checkFaceSize(doc,file.size)
  return doc
}

export async function openFaceDocument(obj,head){
  const doc=parseFace(obj,head)
  if(import.meta.env?.HUMANOIT_PROFILE_ONLY)await migratePartOffsets(doc.head)
  return doc
}

export function parseFace(obj,head){
  if(savedEngine(obj)!=='epic')throw Error('Choose a Humanoit face for this body.')
  if(obj?.version!==1||!head.hasIdentity(obj.head?.preset)||typeof obj.name!=='string'||obj.name.length>120)throw Error('Choose a compatible Humanoit face file')
  if(obj.look)validateLipLook(obj.look)
  const doc=faceDocument(obj.head,obj.look,obj.name)
  if(obj.eyeMaterial)doc.eyeMaterial=readMaterialPreset(obj.eyeMaterial)
  else delete doc.eyeMaterial
  if(obj.previewBody==='asian')doc.previewBody='asian'
  checkPartOffsets(doc.head.partOffsets)
  checkPerformanceValues(doc.head)
  checkDentalIdentity(doc.head)
  checkSmoothing(doc.head.smoothing,doc.head.localSmoothing)
  checkFaceSteps(doc.head)
  checkNeckFit(doc.head.neckFit)
  const compression=doc.head.smileCompression
  if(compression!==undefined&&(!Number.isFinite(compression)||compression<0||compression>100))throw Error('Invalid smile compression')
  if(doc.head.anatomy!=null){
    const allowed=new Set(Object.values(anatomy).flat().map(c=>c.id))
    for(const [side,values] of Object.entries(doc.head.anatomy)){
      if(!['left','right'].includes(side)||!values||typeof values!=='object'||Array.isArray(values))throw Error('Invalid side')
      for(const [id,v] of Object.entries(values)){
        if(!allowed.has(id)||!Number.isFinite(v)||Math.abs(v)>100)throw Error('Invalid facial adjustment')
      }
    }
  }
  const {points,version}=doc.head.precision
  if(version!==1||Object.keys(points).length>maxPoints)throw Error('Unsupported point set')
  for(const [key,v] of Object.entries(points)){
    if(!Number.isInteger(+key)||!head.canDetail(+key)||!Array.isArray(v)||v.length!==4||!v.every(Number.isFinite))throw Error('Invalid point')
  }
  for(const [k,v] of Object.entries(doc.look)){
    if(fidelityFileKeys.includes(k)||k==='creatorDental'||k==='creatorLashes'||k==='lipMap')continue
    if(typeof v!==typeof lookDefaults[k]||(typeof v==='number'&&!Number.isFinite(v)))throw Error('Invalid appearance')
    if(typeof v==='string'&&k!=='light'&&k!=='hair'&&!/^#[a-f0-9]{6}$/i.test(v))throw Error('Invalid color')
  }
  if(!['daylight','nocturne','sand','graphite','softbox'].includes(doc.look.light))doc.look.light='daylight'
  if(!['bun','none','crop'].includes(doc.look.hair))doc.look.hair='none'
  head.neutral(doc.head)
  return doc
}
export function applyFace(s,doc){
  s.head=structuredClone(doc.head)
  for(const k of ['creatorDental','creatorLashes']){
    if(doc.look[k])s.look[k]=structuredClone(doc.look[k])
    else if(doc.look.faceFidelity===true)delete s.look[k]
  }
  for(const k of ['eyeColor','eyeIris','eyePupil','eyeRing','eyeVeins','eyeVesselReach','eyeIrisDepth','eyeWetness','browColor','browDensity','browLength','browSoftness',...beardKeys,...lipKeys,...accents.map(c=>c.id)])s.look[k]=doc.look[k]??lookDefaults[k]
  for(const k of fidelityFileKeys){
    if(Object.hasOwn(doc.look,k))s.look[k]=structuredClone(doc.look[k])
    else delete s.look[k]
  }
  if(doc.look.lipMap==null)delete s.look.lipMap
  else s.look.lipMap=doc.look.lipMap
  if(doc.eyeMaterial)applyMaterialPreset(s.look,doc.eyeMaterial)
}
