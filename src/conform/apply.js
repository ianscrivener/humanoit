import {replacePartOffsets} from '../head/part-offsets.js'
import {EYE} from '../head/archive.js'
// A template operation commits exactly once. Read, validate, fit and
// round-trip each attachment first. A bad part cannot replace an open character.
import {calculate,faceSettings} from '../app/models.js'
import {fittedSettings,replaceOptionalParts} from './face-settings.js'
import {isRigged,lockMessage} from '../rig/schema.js'
import {digitControls} from '../extremities/index.js'
import {templatePackage,layout,slots} from './topology.js'
import {usesCharacterPackage} from '../character/export-source.js'
import {matchTemplate} from './match.js'
import {conformFace,bakeFace} from './face.js'
import {conformBody,bakeBody,rigFromFile} from './body.js'

export function neutralFrame(ctx){
  const s=ctx.snapshot()
  s.head.expression={};s.head.rawExpression={}
  s.pose='a';s.amount=100;s.angles={};s.translations={};s.poseOffsets=null
  const body=ctx.activeFile?{...ctx.runtime.root,evaluate:ctx.activeFile.evaluate}:ctx.runtime.root
  const m=calculate(body,s)
  return {s,restPositions:m.restPositions.slice(),restJoints:m.restJoints.slice(),restRotations:m.restRotations.slice()}
}
export async function templates(ctx){
  const {s,restPositions}=neutralFrame(ctx)
  const body=ctx.runtime.root
  return templatePackage(restPositions,body.head.neutral(s.head),usesCharacterPackage(body,s,'templates'))
}
const bounds=(p,k)=>{
  let lo=Infinity,hi=-Infinity
  for(let i=k;i<p.length;i+=3){lo=Math.min(lo,p[i]);hi=Math.max(hi,p[i])}
  return [lo,hi]
}
function dimensions(p){
  return [0,1,2].map(k=>{const [a,b]=bounds(p,k);return b-a})
}
export function units(mesh,slot,mode='auto'){
  if(mesh.format==='GLB')return 1
  if(mode!=='auto')return {cm:1,m:100,mm:.1}[mode]
  const target={combined:166,body:144,head:29,eyeLeft:2.5,eyeRight:2.5,teeth:7.8}[slot]
  const span=Math.max(...dimensions(mesh.positions))
  return [1,.1,100].sort((a,b)=>Math.abs(Math.log(a*span/target))-Math.abs(Math.log(b*span/target)))[0]
}
export async function preparePart(b,mesh,slot,options={}){
  const t=await layout(slot,mesh.triangles.length/3)
  const factor=units(mesh,slot,options.units)
  const p=factor===1?mesh.positions:mesh.positions.map(x=>x*factor)
  const input={...mesh,positions:p}
  let matched,legacyEye=false
  try{
    matched=matchTemplate(input,t,options)
  }catch(error){
    const eye=t.proceduralEye&&b.head?.migrateEye
    if(!t.nativeSurface&&!eye||mesh.triangles.length!==3*t.triangleCount||p.length<3*t.count)throw error
    const fallbacks=t.nativeSurface
      ?[{previousFlow:true},{subdivision:true},{legacySurface:true}]:[{legacyEye:true}]
    for(const revision of fallbacks){
      const old=await layout(slot,t.triangleCount,revision)
      if(!old)continue
      try{matched=matchTemplate(input,old,options);break}catch{ /* try the next verified chart */ }
    }
    if(!matched)throw error
    legacyEye=!!eye
  }
  const spans=dimensions(matched.positions)
  const body=slot==='body'||slot==='combined'
  if(!spans.every(x=>x>.01&&Number.isFinite(x)))throw Error('This mesh is flat or has no size.')
  if(body&&(spans[1]<30||spans[1]>380))throw Error('Check the OBJ units. The body should be upright along Y.')
  const rig=body&&rigFromFile(b,mesh)
  let {positions}=matched
  if(legacyEye)positions=await b.head.migrateEye(slot,positions)
  if(slot==='teeth'&&t.legacyDental&&b.head?.migrateDental)positions=await b.head.migrateDental(positions,{sculpt:true})
  return {...matched,positions,mesh,factor,spans,rig:!!rig,count:t.count}
}
export async function inferSlot(mesh,name=''){
  const n=mesh.triangles.length/3
  // Recognize a globe without requesting any of the unrelated body records.
  const eye=/right|_r\b/i.test(name+' '+mesh.name)?'eyeRight':'eyeLeft'
  if(n===2*(EYE-2))return eye
  for(const slot of Object.keys(slots)){
    if((await layout(slot)).triangleCount!==n)continue
    return slot==='eyeLeft'?eye:slot
  }
  // Try the older dental topology only after all current parts, including eyes.
  if((await layout('teeth',n)).triangleCount===n)return 'teeth'
  throw Error('This mesh has '+n.toLocaleString('en-US')+' triangles. Select a Creator LOD 0 template or download the template set.')
}
function applyBodyState(s,source,metadata){
  for(const key of ['preset','scale','prior','targets','solved','sourceRaw','blend','layers','bodyDelta','custom','clean','detail','parametric'])s[key]=structuredClone(source[key])
  s.reference=true;s.parametric=true
  for(const side of [s.digits,s.digits.left,s.digits.right]){
    if(!side)continue
    for(const control of digitControls)if(control.kind==='shape')delete side[control.id]
  }
  s.attachments.body=metadata
}
export async function buildConform(ctx,parts,options={},progress=()=>{}){
  if(isRigged(ctx.s))throw Error(lockMessage)
  const b=ctx.runtime.root,s=ctx.snapshot()
  const fidelity=s.look?.faceFidelity===true
  const bodyPart=!options.isolate&&(parts.combined||parts.body)
  if(!bodyPart&&!['head','teeth','eyeLeft','eyeRight'].some(key=>parts[key]))throw Error('Choose a template to fit.')
  if(parts.combined&&parts.body)throw Error('Use a full character or a separate body.')
  // An isolated face pass never needs to evaluate (or disturb) the body.
  const now=bodyPart?neutralFrame(ctx):null
  const currentHead=now?.s.head??{...s.head,expression:{},rawExpression:{}}
  const {saveAsset}=await import('../app/storage.js')
  const report={name:s.name,source:Object.keys(parts)}
  let body,face
  if(bodyPart){
    progress(options.fitPose?'Recovering the neutral pose…':'Fitting the body…')
    body=bodyPart.customFit??await conformBody(b,bodyPart,options)
    report.body=body.diagnostics
  }
  let input={}
  for(const id of ['head','teeth','eyeLeft','eyeRight'])if(parts[id]?.positions)input[id]=parts[id].positions
  // A welded head is expressed in body space. Align its neutral vertices
  // into the rig calibration frame before choosing a facial identity.
  if(body&&parts.combined&&options.fitCombinedHead&&!input.head&&options.replaceMesh!==false){
    input.head=body.restPositionsCm.slice(0,24049*3)
  }
  if(fidelity&&!input.head&&!body?.face&&!parts.head?.customFace&&Object.keys(input).length){
    progress('Aligning face parts…')
    face=await replaceOptionalParts(b.head,currentHead,input,{...options,alignLoose:true})
    report.alignment=face.transforms
    s.head={...face.head,expression:s.head.expression,rawExpression:s.head.rawExpression}
  }else if(body?.face||parts.head?.customFace||Object.keys(input).length){
    progress(input.head?'Fitting 22 facial regions…':'Aligning face parts…')
    const fit=body?.face??parts.head?.customFace??await conformFace(b,currentHead,input,options)
    report.face=fit.diagnostics;report.alignment=fit.transforms
    progress('Checking fitted face…')
    // Store measured teeth relative to the predicted jaw, just like a
    // standalone teeth import. This keeps their local sculpt separate from
    // the fitted neutral and avoids applying the jaw placement twice.
    const base=fidelity&&fit.predictedTeeth?{...fit,snapshot:{...fit.snapshot,teeth:fit.predictedTeeth}}:fit
    face=await bakeFace(b,base,s.name+' · Face')
    const head={...faceSettings(),...face.head}
    s.head=fidelity?fittedSettings(s.head,head,options.neckInfluence,options.headScale)
      :{...head,expression:s.head.expression,rawExpression:s.head.rawExpression}
    if(base!==fit){
      const offsets=replacePartOffsets(undefined,base.snapshot,{teeth:fit.snapshot.teeth},!!b.head.migrateDental)
      if(offsets)s.head.partOffsets=offsets
      const checked=b.head.neutral({...s.head,faceFidelity:true})
      if(!checked.teeth.every((x,i)=>checked.teethMask?.[Math.floor(i/3)]===0||Math.abs(x-fit.snapshot.teeth[i])<.001))throw Error('Could not verify the fitted teeth.')
    }
    s.attachments.face=face.format
      ?await saveAsset(face.bytes,face.name+'.hfit',{format:face.format})
      :await saveAsset(face.bytes,face.name+'.dna')
  }
  if(body){
    progress('Checking fitted body…')
    const head=parts.combined&&!parts.head?{...s.head,expression:{},rawExpression:{}}:now.s.head
    const result=await bakeBody(b,body,s.name,now,{...options,head})
    const meta=result.format
      ?await saveAsset(result.bytes,s.name+' · Body.body',{format:result.format})
      :await saveAsset(result.bytes,s.name+' · Body.dna')
    applyBodyState(s,result.state,meta)
    if(bodyPart.customFit)s.bodyDelta=options.bodyDelta??1
    report.scale=body.scale
  }
  return {state:s,report,body:!!body,face:!!face}
}
// A whole-body scan may still be fitted without its face. In that case,
// omit the face vertices from DNA when committing from the dialog or MCP.
export function commitCustomBody(ctx,fit,bodyDelta,progress,beforeCommit,neckInfluence){
  const body=fit.face?fit:{...fit,variant:'body'}
  const part={customFit:body,slot:body.variant}
  return commitConform(ctx,{[part.slot]:part},{replaceMesh:true,fitCombinedHead:false,joints:'fit',bodyDelta,neckInfluence},progress,beforeCommit)
}
export async function commitConform(ctx,parts,options,progress,beforeCommit){
  const original=ctx.s,id=ctx.saveId
  const {state,report,body,face}=await buildConform(ctx,parts,options,progress)
  progress?.('Restoring pose and wardrobe…')
  beforeCommit?.()
  if(original!==ctx.s||id!==ctx.saveId)throw Error('The active project changed. Run the fit again.')
  if(isRigged(ctx.s))throw Error(lockMessage)
  const committed=await ctx.replace(state,{id:ctx.saveId,keep:true,fit:body||face,tab:body?'Body':'Face',sub:body?'Params':'Shape'})
  if(committed===false)throw Error('Fit cancelled. Your character is unchanged.')
  ctx.marker=null;ctx.gauge=null;ctx.lastConform=report
  ctx.drawer(null)
  const description=body&&face?'Body and face':body?'Body':'Face'
  ctx.notify(description+' fitted · Undo to restore the previous shape.')
  return report
}
