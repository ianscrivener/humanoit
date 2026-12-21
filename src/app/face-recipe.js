import {localLights} from '../studio/rig-light.js'
import {keyFlagControls} from '../studio/key-flag.js'
import {fidelityKeys} from '../portrait/fidelity-settings.js'
import {eyeKeys} from '../portrait/eye-settings.js'
import {appearanceControls} from '../portrait/complexion.js'
import {accents} from '../portrait/accents.js'
import {skinControls} from '../skin/parameters.js'
import {faceCards,faceSettings} from '../head/catalog.js'
import {fillPipeline} from '../studio/preview-pipelines.js'
import {applyRecommendedFill} from './preview-styles.js'

// Explicit ownership prevents a face from changing hair, fabric, a reference
// camera or a body attachment when another editor feature gains a setting.
const keys=[...new Set([
  ...fidelityKeys,...eyeKeys,...appearanceControls.filter(c=>c.group!=='Nails').map(c=>c.id),
  ...skinControls.filter(c=>!c.id.startsWith('skinPatch')&&!['skinJoint','skinBodySpots','skinBodyDefinition','skinBodyTexture'].includes(c.id)).map(c=>c.id),
  ...accents.map(c=>c.id),'skin','skinLibrary','skinSource','creatorSkin','creatorFinish','faceMap','lipMap',
  'creatorLashes','creatorDental','creatorMakeup','makeupBase','animeFace'
])]
const lights=['light','lightAngle','keyElevation','keyPower','keyShadow','keyWarmth','fillPower','edgePower','ambientPower','exposure',
  'keySpot','keyTarget','keyDistance','keyDiameter','keyCone','keyFeather','keyColor','ambientColor',
  'keyFlag','keyFlagColor',...keyFlagControls.map(c=>c.id),
  'rimIndependent','rimAngle','rimElevation','rimPower','rimColor',
  'fillSpot','fillTarget','fillAngle','fillElevation','fillDistance','fillCone','fillFeather','fillColor',
  'polishPower','polishAngle','polishElevation','polishSize','polishStrip',
  ...localLights.flatMap(({color,controls})=>[color,...controls.map(c=>c.id)])]
const pick=(source,fields)=>Object.fromEntries(fields.filter(k=>Object.hasOwn(source,k)).map(k=>[k,source[k]]))
function replace(target,fields,source){
  for(const k of fields){
    if(Object.hasOwn(source,k))target[k]=structuredClone(source[k])
    else delete target[k]
  }
}

// Resetting the source identity keeps the current expression and scale.
// The illustrated rig is separate from its underlying Creator shape.
export function setFaceIdentity(s,id,recommendedFill=faceCards[id]?.recommendedFill){
  const card=faceCards[id]
  s.head=faceSettings(id,s.head)
  if(!id.startsWith('dna:'))delete s.attachments.face
  if(card?.animeFace)s.look.animeFace=true
  else delete s.look.animeFace
  applyRecommendedFill(s.look,recommendedFill)
}

export function captureFace(s){
  if(s.engine!=='epic'||!s.head)throw Error('Choose an editable Creator face.')
  if(s.attachments?.face)throw Error('This face depends on an imported DNA or face asset. Keep it in its original project.')
  const head=structuredClone(s.head)
  delete head.expression
  delete head.rawExpression
  if(head.teeth)delete head.teeth.jawOpen
  const look=structuredClone(pick(s.look,keys))
  if(look.animeFace!==true)delete look.animeFace
  return {head,look,lighting:structuredClone(pick(s.look,lights)),recommendedFill:fillPipeline(s.look).id}
}
export function useFace(s,card,withLight=false){
  const {expression,rawExpression,teeth}=s.head
  s.head={...structuredClone(card.head),expression,rawExpression}
  if(teeth?.jawOpen!=null)(s.head.teeth??={}).jawOpen=teeth.jawOpen
  replace(s.look,keys,card.look)
  if(withLight)replace(s.look,lights,card.lighting)
  applyRecommendedFill(s.look,card.recommendedFill)
  delete s.attachments.face
}
export function sameFace(s,card,withLight=false){
  if(s.attachments?.face)return false
  return matches(captureFace(s),card,withLight)
}
function matches(a,card,withLight){
  return equal(a.head,card.head)&&equal(a.look,card.look)&&(!withLight||equal(a.lighting,card.lighting))
}
function equal(a,b){
  if(a===b)return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
  const list=Object.keys(a)
  return list.length===Object.keys(b).length&&list.every(k=>Object.hasOwn(b,k)&&equal(a[k],b[k]))
}

// A project can carry its own copy of a personal preset. Display it once
// while retaining the two independent IDs for rename and removal.
export function presetCards(builtins,project,library){
  const cards=builtins.map(row=>({row}))
  // A different recommendation doesn't change identity, but loading it
  // does have a different effect. Keep both choices accessible.
  const sameRecipe=(a,b)=>a.recommendedFill===b.recommendedFill&&matches(a,b,true)
  // Earlier project copies predate fill recommendations. An exact match
  // can share its realistic package card while keeping the saved IDs.
  const samePackage=({row:pack},row)=>pack.packageId&&pack.name===row.name&&
    (pack.recommendedFill===row.recommendedFill||pack.recommendedFill==='realistic'&&row.recommendedFill===undefined)&&
    matches(pack,row,true)
  for(const row of library){
    const copy=cards.find(c=>!c.personal&&samePackage(c,row))
    if(copy)copy.personal=row
    else cards.push({row,personal:row})
  }
  for(const row of project){
    const copy=cards.find(c=>!c.project&&(c.personal&&sameRecipe(c.personal,row)||samePackage(c,row)))
    if(copy)copy.project=row
    else cards.push({row,project:row})
  }
  return cards
}

export function selectedFace(s,cards,withLight){
  if(s.attachments?.face)return -1
  const current=captureFace(s)
  // An override keeps the face selected. When two cards have the same
  // identity, prefer the one whose recommendation matches the current fill.
  let fallback=-1
  for(const [index,{row}] of cards.entries()){
    if(!matches(current,row,withLight))continue
    if(row.recommendedFill===current.recommendedFill)return index
    if(fallback<0)fallback=index
  }
  return fallback
}
