import {reviewFrame} from '../../../src/automation/review-capture.js'
import {hashes,loadPacket,normalInvariant} from '../render-lab/packet.mjs'
import {nativeScene} from '../render-lab/native.mjs'
import {normalStatus,sameReplayInputs} from '../render-lab/normal-score.mjs'
import {confidenceMap,parityStats} from '../render-lab/confidence.mjs'
import {probes} from '../render-lab/response.mjs'
import {registeredPhoto} from '../render-lab/alignment.mjs'
import {meshFromFrame} from './mesh.mjs'
import {observeColors,calibratedBlush,checkObservation} from './color-observations.mjs'
import {checkCalibration} from './analysis.mjs'
import {verify} from './study.mjs'
import {sheet} from './sheet.mjs'
import {illuminants} from './illuminants.mjs'
import {rasterize} from './projection.mjs'
import {faceTile} from '../normal-study/uv.mjs'

const names=['front','left']
async function digest(file){
  const data=await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
  return [...new Uint8Array(data)].map(v=>v.toString(16).padStart(2,'0')).join('')
}

// Source-image detections only remove support. Reuse the exact photo
// registration, including its isotropic scale and both translations.
async function veto(v,source,rect,ids,entries){
  if(!entries.length)return {files:[],count:0}
  const original=await createImageBitmap(source)
  const {width,height}=original
  original.close()
  const mask=new Uint8Array(v.width*v.height),files=[]
  for(const {image,report} of entries){
    const meta=JSON.parse(await report.text())
    const hash=await digest(image)
    if(meta.sourceSha256!==ids||meta.width!==width||meta.height!==height||
      meta.files?.['veto.png']?.sha256&&meta.files['veto.png'].sha256!==hash)
      throw Error('Groom evidence and reference differ.')
    if(!Array.isArray(rect)||rect.length!==4||!rect.every(Number.isFinite))throw Error('Missing measured source rectangle.')
    const reference=await createImageBitmap(image,{colorSpaceConversion:'none'})
    try{
      if(reference.width!==width||reference.height!==height)throw Error('Groom mask must match the source PNG.')
      const data=registeredPhoto({reference,rect},v)
      for(let i=0;i<mask.length;i++)if(data[4*i]>5)mask[i]=1
      files.push(hash)
    }finally{reference.close()}
  }
  return {mask,files,count:mask.reduce((a,b)=>a+b,0)}
}

export const observe=(ctx,options)=>measure(ctx,options,false)
export const proposeBlush=(ctx,options)=>measure(ctx,options,true)
export const measureChroma=(ctx,options,solve)=>measure(ctx,options,false,solve)

async function measure(ctx,{front,side,packet,detectors={},normalStudy,strength},blush,solve){
  if(!import.meta.env?.DEV||!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||
     new URL(location.href).searchParams.get('qa')!=='1')throw Error('Use an isolated local QA editor.')
  const lab=await loadPacket(packet)
  const ids=await hashes(ctx,reviewFrame(ctx,'head'),front,side)
  checkObservation(lab,ids)
  if(blush||solve){
    checkCalibration(lab,ids)
    if(normalStudy)throw Error('Recalibrate the exact normal project before fitting colour.')
    const {look,attachments}=ctx.s
    if(look.textureOverrides&&attachments.mapFaceBaseColor&&(look.mapFaceStrength??100)>0)
      throw Error('An active Face base colour overrides the procedural response.')
    if(blush&&(look.skinSaturation??100)!==100)
      throw Error('This native colour solver requires skin saturation at 100.')
    if(solve&&attachments.mapFaceChroma)throw Error('Use the original pre-transfer project. An existing chroma layer must not be replaced.')
  }
  if(normalStudy){
    if(!lab.report.normalBase?.invariant||lab.report.normalBase.hasMap||
      lab.report.normalBase.invariant!==await normalInvariant(ctx))throw Error('The normal study needs an exact unmodified baseline.')
    if(!await ctx.importDocument(normalStudy))throw Error('Could not open the normal comparison project.')
  }
  const {body,s,model}=ctx,frame=reviewFrame(ctx,'head')
  function stable(){
    if(body!==ctx.body||s!==ctx.s||model!==ctx.model||ctx.loading||ctx.pending||ctx.motion?.active||ctx.comparing)
      throw Error('The neutral study must remain fixed.')
  }
  stable()
  const actual=normalStudy?await hashes(ctx,frame,front,side):ids
  const {settings,relights,alignment}=lab.report
  if(!settings||relights?.length!==2||lab.front.width!==lab.left.width||lab.front.height!==lab.left.height)
    throw Error('Supply matching frames, the measured rig and two extra light directions.')
  const masks={},inputs={}
  for(const [i,key] of names.entries()){
    const {mask,...info}=await veto(lab[key],i?side:front,alignment?.[i]?.referenceRect,ids[key],detectors[key]??[])
    masks[key]=mask
    inputs[key]=info
  }
  const scene=await nativeScene(ctx,frame)
  try{
    const cameras=[lab.front.camera,lab.left.camera]
    const draw=(rig,size,opts)=>scene.draw(rig,size,{...opts,cameras})
    if(normalStudy)sameReplayInputs(lab.report,lab,actual,scene.cameras,await normalInvariant(ctx))
    const normal=normalStudy||s.attachments.mapFaceNormal?normalStatus(scene.overrides,s,scene.scatterPass):null
    const channels=probes(draw,settings,lab.front)
    const control=normalStudy?draw(settings,lab.front,{withoutNormal:true}):channels.lit
    const replay=names.map((name,k)=>parityStats(control[k],lab[name].render))
    if(replay.some(r=>r.meanByte>.35||r.changedFraction>.005))
      throw Error('Replay differs from the measured rig. Rebuild the render lab packet. '+JSON.stringify(replay))
    channels.pigment=draw(settings,lab.front,{channel:1})
    const shifted=relights.map(rig=>draw(rig,lab.front))
    const variants=blush||solve?null:illuminants(draw,settings,lab.front)
    const mesh=meshFromFrame(body,frame)
    const passes=Object.fromEntries(names.map((k,i)=>[k,{
      ...Object.fromEntries(Object.keys(channels).map(c=>[c,channels[c][i]])),relights:shifted.map(p=>p[i]),
      alternatives:variants&&Object.fromEntries(Object.keys(variants).map(c=>[c,variants[c][i]]))
    }]))
    if(normalStudy){
      const extra=new Set(lab.report.extraProbes??['shadow','scatter','reflection'])
      const possible={
        shadow:extra.has('shadow')?draw({...settings,keyShadow:100,shadowDiffusion:0},lab.front):null,
        scatter:extra.has('scatter')?draw({...settings,scatter:1,transmission:1,shadowDiffusion:1},lab.front):null,
        reflection:extra.has('reflection')?draw({...settings,specular:.8,roughness:.42},lab.front,{channel:7}):null
      }
      const bare=draw(settings,lab.front,{withoutGroom:true})
      for(const [i,k] of names.entries()){
        const {photo,width,height,camera}=lab[k],p=passes[k]
        p.bare=bare[i]
        p.risk=confidenceMap({...p,mesh,ray:rasterize(mesh,camera,width,height),photo,render:p.lit,
          alignment:alignment[i],spanMm:1000*(camera.top-camera.bottom),
          possible:Object.fromEntries(Object.entries(possible).map(([name,data])=>[name,data?.[i]]))})
      }
    }
    if(solve){
      stable()
      mesh.tile=faceTile(body)
      const output=await solve({ctx,frame,lab,mesh,ids,passes,draw,masks,replay,normal,detectors:inputs})
      stable()
      checkCalibration(lab,await hashes(ctx,reviewFrame(ctx,'head'),front,side))
      return output
    }
    const result=(blush?calibratedBlush:observeColors)(mesh,lab,ids,passes,masks,s.look)
    const report={...result.report,hashes:ids,normalHashes:normalStudy?actual:undefined,
      gates:lab.report.gates,normal,detectors:inputs,replay}
    let candidate
    if(blush){
      stable()
      checkCalibration(lab,await hashes(ctx,reviewFrame(ctx,'head'),front,side))
      const offer=result.propose(strength)
      report.purpose='calibrated two-channel blush review'
      report.proposal=offer.stats
      report.notes.push('The first of five spatial folds is withheld from the fit. Only this fold is scored by the native renderer before a proposal can be written.')
      if(offer.document){
        report.heldOut=await verify(ctx,frame,lab,result,offer.document.skin)
        if(report.heldOut.pass)candidate=offer.document
      }
    }
    stable()
    const now=await hashes(ctx,reviewFrame(ctx,'head'),front,side)
    if(Object.keys(actual).some(k=>now[k]!==actual[k]))throw Error('The diagnostic project changed during measurement.')
    if(blush)checkCalibration(lab,now)
    const display=Object.fromEntries(names.map((k,i)=>[k,{...lab[k],render:channels.lit[i]}]))
    return {report,images:{'observations.png':sheet(display,result)},...(candidate&&{candidate})}
  }finally{scene.dispose()}
}
