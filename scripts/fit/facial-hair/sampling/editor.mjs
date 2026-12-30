import {PCFSoftShadowMap,WebGLRenderer} from 'three'
import {bindRuntime,engineFor} from '../../../../src/app/runtime.js'
import {readProject} from '../../../../src/app/storage.js'
import {prepareLocalFiles} from '../../../../src/character/compatibility.js'
import {reviewFrame,captureBranch} from '../../../../src/automation/review-capture.js'
import {comparisonSheet} from '../../../../src/wizard/comparison.js'
import {hashes,loadPacket,normalInvariant} from '../../render-lab/packet.mjs'
import {headCameras} from '../../render-lab/native.mjs'
import {groomTopology} from '../../../../src/portrait/fiber-recipe.js'
import {HEAD} from '../../../../src/head/archive.js'
import {acceptedRect} from './project.mjs'

export async function open(file){
  if(!import.meta.env?.DEV||!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||
     new URL(location.href).searchParams.get('qa')!=='1')throw Error('Use an isolated local development session.')
  await prepareLocalFiles()
  const {root,library}=await engineFor('epic')
  await root.enableReference();await root.enableHead()
  const ctx={},s=await readProject(new Uint8Array(await file.arrayBuffer()),library)
  if(s.rig||!s.look.faceFidelity||s.look.renderStyle==='anime')throw Error('Use an unrigged Realistic project with Face fidelity enabled.')
  bindRuntime(ctx)
  await ctx.openIdentity(s)
  ctx.model=ctx.fitIdentity()
  const frame=reviewFrame(ctx,'head')
  return {ctx,frame}
}

export async function check({ctx,frame},front,side,packet,original,baseline){
  const lab=await loadPacket(packet)
  acceptedRect(lab.front,lab.report?.alignment?.[0])
  const ids=await hashes(ctx,frame,front,side)
  const {report}=lab
  for(const key of ['front','left'])if(ids[key]!==report.hashes[key])throw Error('Different '+key+' reference.')
  if(baseline){
    // A saved density pass legitimately changes the groom portion of the
    // appearance hash. Require the exact recorded candidate in the CLI,
    // and compare this renderer's full geometry and fitted cameras here.
    if(ids.geometry!==baseline.ids.geometry||groomTopology(ctx.body)!==baseline.topology)
      throw Error('The measured groom no longer matches the registered topology.')
  }else if(await normalInvariant(ctx)!==report.normalBase?.invariant)throw Error('Recalibrate on this project before sampling density.')
  const web=!!ctx.body.nativeOnly
  const head=frame.positions.slice(0,3*HEAD)
  let replayMm=0
  if(original){
    if(!web||!Array.isArray(original)||original.length!==head.length||!original.every(Number.isFinite))
      throw Error('Missing original head for comparison.')
    for(let i=0;i<head.length;i+=3)replayMm=Math.max(replayMm,1000*Math.hypot(
      original[i]-head[i],original[i+1]-head[i+1],original[i+2]-head[i+2]))
    if(replayMm>.1)throw Error('Converted head differs from the calibrated head.')
  }else if(ids.geometry!==report.hashes.geometry)throw Error('Different geometry. Recalibrate the head.')
  for(const [k,camera] of headCameras(ctx.body,frame).entries()){
    const record=report.cameraFit?.[k]
    const measured=lab[k?'left':'front'].camera
    for(const key of ['matrixWorld','projectionMatrix']){
      const close=(a,b,e)=>b?.length===16&&a.every((x,i)=>Math.abs(x-b[i])<=e)
      if(!close(camera[key].elements,record?record.wizard[key]:measured[key].elements,web?1e-4:1e-8)||
        record&&!close(measured[key].elements,record.measured[key],1e-8))throw Error('Camera changed after registration.')
    }
  }
  const alignment=report.alignment.map(a=>({accepted:a.accepted,referenceRect:a.referenceRect,
    medianMm:a.medianMm,heldOutP75Mm:a.heldOutP75Mm}))
  if(baseline&&JSON.stringify(baseline.alignment)!==JSON.stringify(alignment))
    throw Error('The camera registration differs from the density pass.')
  return {lab,head,report:{ids,web,replayMm,topology:groomTopology(ctx.body),alignment}}
}

export async function sheet(ctx,front,side){
  const renderer=new WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance',preserveDrawingBuffer:true})
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=PCFSoftShadowMap
  renderer.shadowMap.autoUpdate=false
  const stage={model:ctx.model,renderer},signal=new AbortController().signal
  try{
    const result=await captureBranch({...ctx,stage},'head',{guard:()=>{},signal})
    return await comparisonSheet({nodeId:'head',reference:{front,side},result,draft:true,signal})
  }finally{renderer.dispose();renderer.forceContextLoss()}
}
