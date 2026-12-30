import {savedEngine} from './studio-presets.js'
import {identityKey,rigSignature,validateRig} from '../rig/schema.js'
import {referenceSlots} from './reference-data.js'

const retired=id=>typeof id==='string'&&/^ue:[a-zA-Z0-9_-]+$/.test(id)

async function verifiedRig(doc){
  if(doc.rig.signature!==await rigSignature(doc))throw Error('The saved rig does not match this character.')
  const copy=structuredClone(doc)
  const opts=copy.rig.options
  // Old full-face exports already requested an expression review reel.
  // Do not translate partial or unknown animation ranges.
  if(opts?.clip?.id==='FaceROM'&&opts.reel===true&&copy.rig.mode==='shapes'&&
     opts.clip.start===0&&opts.clip.end===8)opts.clip=null
  validateRig(copy)
  return copy
}

// A fitted rig is a snapshot of the user's actual character. Preserve its
// sources after unlocking the rig. Never guess an identity from the label.
export async function recoverSources(project,donor){
  savedEngine(project)
  savedEngine(donor)
  if(project.version!==3||project.engine!=='epic'||!retired(project.preset)||
    donor.version!==3||donor.engine!==project.engine||donor.rig?.version!==1||
    project.attachments.body||project.attachments.face||
    project.scale!==donor.scale||project.parametric!==donor.parametric||
    JSON.stringify(project.solved)!==JSON.stringify(donor.solved)||identityKey(project)!==identityKey(donor))throw Error('Choose a rigged copy of the same character with identical shape settings.')
  const copy=await verifiedRig(donor)
  const doc=project===donor?copy:structuredClone(project)
  doc.preset='neutral'
  const {rigBody,rigFace}=donor.attachments
  doc.attachments.body={id:rigBody.id,name:'Saved body.dna'}
  if(retired(doc.head.preset)){
    doc.head.preset='dna:'+rigFace.id
    doc.attachments.face={id:rigFace.id,name:'Saved face.dna'}
  }
  return doc
}

export async function normalizeSavedProject(doc,library,normalize){
  if(doc?.version!==3||doc.engine!=='epic')return normalize(doc,library)
  const retiredBody=retired(doc.preset)&&!library?.get(doc.preset)
  const legacyRig=doc.rig?.version===1&&(retiredBody||doc.preset==='petite')
  if(legacyRig){
    // Verify the unmodified identity before changing any signed fields.
    doc=retiredBody?await recoverSources(doc,doc):await verifiedRig(doc)
  }else if(retiredBody&&!doc.rig){
    throw Error('This project needs its original character. Use projects:recover with a rigged copy of the same shape.')
  }
  for(const slot of referenceSlots){
    const item=doc.attachments?.[slot],c=item?.camera
    // Older orthographic records implicitly pivoted at the local origin.
    // Frame affects only perspective projection.
    if(c?.ortho===true&&c.pivot===undefined&&c.frame===undefined)
      item.camera={...c,pivot:0,frame:Math.max(.05,item.height)}
  }
  const state=normalize(doc,library)
  if(legacyRig)state.rig.signature=await rigSignature(state)
  return state
}
