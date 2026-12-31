import {conversionPin} from './compatibility.js'
import {voiceSlot} from '../motion/voice.js'
import {dnaAttachment} from './identity-format.js'

// The earlier local converter and the replacement atlases use the same
// slot names. Identify the retired normal/cavity pairs by content only.
const legacyRelief=new Set([
  '72aeeac27f5539be323fef786e2dbf7e002e8c8afa451335557402d3904cd9ca',
  'adf9b245bf6dff55217fb93332f62f39d5a9f9af138a3553e4b5e12cfd9cae26',
  '27a25946121f7a1c8e86b7c11edcdaf25edbdd5319d9d295f281e5aba256590c',
  '0f3226b78d432b6d5e1bd8ef35bb487b72ed37efbf0bf0a9b7d97c86915bb35f',
  '0b4fae4dc894615f14504f5e3ef715d872ed6a4285dc98dd17a50677e7f15645',
  '8d3b66e0b8d1349a381932658a0a62e0044d0c9d1b650dd889ceb7b3e32cd427',
  '2f50477dc8de1b88b0025d2a70d38e4a987e41dc43164c545e353151c506e155',
  'a63c4618b0772f8dc929cb2c2e261ba5d22803ca98905a5fd914fba7d7dda44d',
  'b634e7e6fe8eab37dcdb965c33da25e57ffdd8ff632b0efd0dca7f747210477c'
])

// The engine name also appears in old project files. It cannot distinguish
// a reconstructed profile from the installed character package. Use the
// loaded model, then account for sources attached to this particular save.
export function characterNotice(body,state,kind,lookup=conversionPin){
  // The optional Companion speech solver has its own models. A captured
  // performance or a still posed GLB does not use a saved speech take.
  if(kind==='voice')return 'voice'
  if((kind==='project'||kind==='assembly')&&Object.keys(state?.attachments??{}).some(voiceSlot))return 'speechTake'
  if(kind==='csv'||state?.engine!=='epic')return null
  // Package imports use the same editable formats as native scans. Keep the
  // source on each attachment so replacing one cannot hide the rest.
  if(Object.values(state.attachments??{}).some(file=>file?.origin==='mhpkg'))return 'metaHumanPackage'
  if(body?.fittedControls!==true)return kind||'character'
  const {body:source,face,rigBody,rigFace}=state.attachments??{}
  if(dnaAttachment('body',source)||dnaAttachment('face',face)||rigBody||rigFace||state.rig?.version===1)return 'attachedIdentity'
  // Old optional records can be installed alongside a newer model. Only
  // the binary face writer and its enclosing assembly use these levels.
  if(kind==='faceState'||kind==='assembly'){
    const normals=lookup('normals')
    if(normals&&normals.version!==3)return 'legacyNormals'
  }
  if(['obj','templates','faceMaps','faceCurves','faceState','bodyState','motion'].includes(kind))return null
  if(state.look?.skinBodyDefinition===0)return null
  const index=state.look?.skinBodyTexture
  const slot=Number.isFinite(index)?Math.max(0,Math.min(8,Math.round(index))):2
  return legacyRelief.has(lookup('native-relief-'+slot)?.sha256)?'legacyRelief':null
}

export function usesCharacterPackage(body,state,kind,lookup){
  return characterNotice(body,state,kind,lookup)!==null
}
