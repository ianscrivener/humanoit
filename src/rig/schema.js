// Version 1 stores two DNA files. Version 2 rebuilds the joint hierarchy
// from the signed neutral shape and stores only optional fitted expressions.
// Imported sources are independent of either rig and survive removal.
import {expressionNames} from '../character/expressions.js'
import {clips} from '../motion/clip.js'
import {digitControls} from '../extremities/controls.js'
import {isRigged} from './modes.js'
export {isRigged,modes,rigTypes} from './modes.js'
export const rigSlots=['rigBody','rigFace','rigShapes']

// The neutral signature and the 51-shape file format predate this option.
// Old attachments are legacy fits. Changing the look never rewrites them.
export function requiresRefit(s){
  const source=s.attachments?.rigShapes
  if(!source)return false
  return (source.faceFidelity===true)!==(s.look?.faceFidelity===true)
}

export function animationOptions(s){
  const options=s.rig?.options
  const face=s.look?.faceFidelity===true
  const poseMix=face&&options?.mixExport&&Object.values(options.poseMix??{}).some(Boolean)?options.poseMix:null
  return {multi:options?.multi,poseMix,poseSamples:face&&options?.poseSamples,refit:requiresRefit(s)}
}

export function rigSupport(body,model,kind,options){
  if(!body)return {status:'requires-package',reason:'Install the character package in Settings → Integrations → Packages.'}
  const count=body.jointNames?.length
  if(!count||body.parents?.length!==count||model?.joints?.length!==3*count||model.rotations?.length!==4*count)
    return {status:'unsupported',reason:'A rigged GLB needs a posed joint hierarchy.'}
  const skin=model.skin
  if(!(skin?skin.jointIds&&skin.weights&&skin.offsets:body.skinIndices&&body.skinWeights))
    return {status:'unsupported',reason:'A rigged GLB needs skin weights and joint indices.'}
  if(kind==='glb')return {status:'available',reason:'The character supplies a posed skin.'}
  if(body.rigSupport)return body.rigSupport(model,kind,options)
  if(kind==='animation'&&body.assemble)return {status:'available',reason:'The character assembles its own rig.'}
  return {status:'unsupported',reason:kind==='game'?'This character has no game rig.':'This character has no local rig builder.'}
}

const hex=/^[0-9a-f]{64}$/
export function validateRig(s){
  if(s.rig==null){
    if(rigSlots.some(k=>s.attachments[k]))throw Error('Unexpected generated rig attachment.')
    return
  }
  if(s.engine!=='epic'||!isRigged(s)||!hex.test(s.rig.signature))throw Error('Unsupported local rig settings.')
  for(const k of rigSlots){
    const expected=k==='rigShapes'?s.rig.mode==='shapes':s.rig.version===1
    const item=s.attachments[k]
    if(k==='rigShapes'&&item?.faceFidelity!=null&&typeof item.faceFidelity!=='boolean')throw Error('Invalid expression fit mode.')
    if(expected!==!!item||item&&(!hex.test(item.id)||!Number.isSafeInteger(item.bytes)||item.bytes<100||item.bytes>100e6))throw Error('Invalid generated rig attachment.')
  }
  const {version,mode,signature,options}=s.rig
  s.rig={version,mode,signature}
  if(options!=null){
    if(!options||typeof options!=='object'||Array.isArray(options))throw Error('Invalid animation rig settings.')
    const {multi=false,reel=false,clip=null}=options
    if(typeof multi!=='boolean'||typeof reel!=='boolean')throw Error('Invalid animation rig settings.')
    s.rig.options={multi,reel:mode==='shapes'&&reel,clip:null}
    const {poseMix,mixExport,poseSamples}=options
    if(poseMix!=null){
      if(typeof poseMix!=='object'||Array.isArray(poseMix)||Object.entries(poseMix).some(([name,w])=>
        !expressionNames.includes(name)||!Number.isFinite(w)||w<0||w>1))throw Error('Invalid expression mix.')
      if(Object.keys(poseMix).length)s.rig.options.poseMix={...poseMix}
    }
    if(mixExport!=null&&typeof mixExport!=='boolean')throw Error('Invalid expression mix export setting.')
    if(mixExport&&s.rig.options.poseMix)s.rig.options.mixExport=true
    if(poseSamples!=null){
      if(mode!=='shapes'||!Array.isArray(poseSamples)||!poseSamples.length||poseSamples.length>2||
        new Set(poseSamples).size!==poseSamples.length||poseSamples.some(name=>!expressionNames.includes(name)))
        throw Error('Invalid sampled expression selection.')
      s.rig.options.poseSamples=poseSamples.slice()
    }
    if(clip!=null){
      const {id,start,end}=clip
      if(typeof id!=='string'||!Object.hasOwn(clips,id)||!Number.isFinite(start)||!Number.isFinite(end)||
        start<0||end>clips[id].length+1e-6||end-start<1/clips[id].fps-1e-6)throw Error('Invalid saved animation range.')
      s.rig.options.clip={id,start,end}
    }
  }
}
export function detachRig(s){
  delete s.rig
  for(const key of rigSlots)delete s.attachments[key]
  return s
}
const poses=digitControls.filter(c=>c.kind!=='shape').map(c=>c.id)
function stripPose(d){
  if(!d)return
  delete d.relax
  for(const k of poses)delete d[k]
}
// An A-pose bind must have zero expression, finger curls, gestures, offsets
// and locomotion. All identity dimensions and imported sources survive.
export function neutralState(s){
  const out=detachRig(structuredClone(s))
  out.pose='a';out.amount=100;out.angles={};out.translations={};out.poseOffsets=null;out.correctives=true
  delete out.poseGround
  delete out.fittedArms
  delete out.keepRootHeight
  delete out.footContact
  out.head.expression={};out.head.rawExpression={}
  for(const d of [out.digits,out.digits?.left,out.digits?.right])stripPose(d)
  delete out.viewpoint
  return out
}
// Identity-only comparison for preventing stale attachments. A changed
// material, pose, camera, or garment is independent of neutral rig data.
export function identityKey(s){
  const {preset,targets,prior,detail,layers,bodyDelta,custom,clean,sourceRaw,reference,blend,head,digits,attachments}=neutralState(s)
  for(const k of ['markerSize','markerSpeed','hideDuringDrag','pins','added','removed','symmetry','bounds','tissue'])delete head[k]
  if(head.teeth)delete head.teeth.jawOpen
  return JSON.stringify({preset,targets,prior,detail,layers,bodyDelta,custom,clean,sourceRaw,reference,blend,head,digits,
    creatorFit:Number.isFinite(targets?.[27])&&s.ranges?.creatorFit===true||undefined,
    body:attachments.body?.id,face:attachments.face?.id},(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)
      ?Object.fromEntries(Object.keys(item).sort().map(k=>[k,item[k]])):item)
}
export const blocksRigEdit=(s,tab,sub)=>isRigged(s)&&(
  tab==='Body'&&sub!=='Measure'||
  tab==='Face'&&!['Expression','Measure','Features'].includes(sub)||
  tab==='Eyes'&&sub==='Shape'||
  (tab==='Hands'||tab==='Feet')&&sub==='Shape'
)
export const lockMessage='Remove the rig in Pose → Rigging before changing the neutral shape.'
export async function rigSignature(s){
  const text=JSON.stringify([s.rig.version??1,s.rig.mode,identityKey(s),...rigSlots.map(k=>s.attachments[k]?.id)])
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))
  return Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('')
}
export async function checkRig(s,read){
  validateRig(s)
  if(!isRigged(s))return
  if(s.rig.signature!==await rigSignature(s))throw Error('This rig belongs to a different neutral shape. Reopen its original project.')
  for(const slot of rigSlots){
    const entry=s.attachments[slot]
    if(!entry)continue
    if((await read(entry.id)).byteLength!==entry.bytes)throw Error('This rig is incomplete. Reopen the bundled project.')
  }
}
