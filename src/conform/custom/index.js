import {attachPack} from '../../platform/pack-reader.js'
import {readRuntime} from '../../epic/package-reader.js'
import {deform} from '../../epic/shape.js'
import {updateHelpers} from '../../epic/bind.js'
import {packModel} from '../fit-runtime.js'
import {prepareFit,pins,geometry} from './config.js'
import {scanMasks,decodeScanPasses} from './regions.js'
import {buildScanPasses} from '../../character/scan-program.js'
import {faceVertexCount,maskNames} from './presets.js'
import {packViews} from './camera.js'
import {instantiateCustom} from './runtime.js'
import {seatScanMouth} from './dental.js'
export {alignCustom,customDefaults,refinementDefaults,scheduleKeys,faceDefaults,faceScheduleKeys,cameraScheduleKeys} from './config.js'
export {cameraForScan,projectScanPoint} from './camera.js'
export {exportPosedBodyDNA} from './posed.js'
export {customKeypoints,customFaceLandmarks,customFaceCurves} from './presets.js'

const running=new WeakMap()
async function background(init){
  const worker=attachPack(new Worker(new URL('./worker.js',import.meta.url),{type:'module',name:'Custom mesh fit'}))
  let seq=0,error=null
  const tasks=new Map()
  function close(reason){
    error=reason||Error('The custom fit worker was released.')
    worker.terminate()
    for(const t of tasks.values())t.reject(error)
    tasks.clear()
  }
  worker.onerror=e=>close(Error(e.message||'The custom fit worker stopped.'))
  worker.onmessage=({data})=>{
    const task=tasks.get(data.id)
    if(!task)return
    if(data.progress){
      try{task.progress?.(data.progress)}
      catch(e){close(e)}
      return
    }
    tasks.delete(data.id)
    if(data.error)task.reject(Error(data.error))
    else task.resolve(data.value)
  }
  const request=(params,progress,transfer=[])=>new Promise((resolve,reject)=>{
    if(error){reject(error);return}
    const id=++seq
    tasks.set(id,{resolve,reject,progress})
    try{worker.postMessage({id,...params},transfer)}
    catch(e){tasks.delete(id);reject(e)}
  })
  const transfer=[init.masks.buffer,...Object.values(init.model).filter(ArrayBuffer.isView).map(a=>a.buffer)]
  init.root=new URL(import.meta.env?.BASE_URL||'./',document.baseURI).href
  try{await request({init},null,transfer)}
  catch(e){close(e);throw e}
  return {close,
    align:align=>request({align},null,[align.keypoints,align.views.values,align.surface?.positions,align.surface?.triangles].filter(Boolean).map(a=>a.buffer)),
    run:(run,progress)=>request({run},progress,[run.target,run.second].filter(Boolean).flatMap(x=>[x.positions.buffer,x.triangles.buffer])),
    estimate:(...estimate)=>request({estimate})}
}
async function create(b){
  let masks
  if(b.scanProgram===1)masks=buildScanPasses(b,faceVertexCount,maskNames)
  else if(import.meta.env?.HUMANOIT_PROFILE_ONLY){
    const {inventory,converted}=await import('../../character/compatibility.js')
    masks=(await inventory()).passes?new Uint8Array(decodeScanPasses(await converted('passes'),b.vertexCount,maskNames).buffer)
      :scanMasks(b,faceVertexCount,maskNames)
  }else masks=await readRuntime('epic/custom-masks.bin')
  const init={masks,model:packModel(b)}
  return typeof window!=='undefined'&&typeof Worker==='function'?background(init):instantiateCustom(init)
}
export async function releaseCustomFit(b){
  const state=running.get(b)
  if(!state)return
  running.delete(b)
  state.closed=true
  const app=await state.app
  app?.close?.()
}
function jointsFor(b,raw,scale,translation,positions){
  const joints=new Float32Array(342*3)
  for(let i=0,n=0;i<joints.length;++i){
    let x=b.jointBase[i]
    for(let j=b.shapeCount;j<raw.length;++j)x+=b.jointBasis[n++]*raw[j]
    joints[i]=scale*(x+translation[i%3])
  }
  if(b.native?.updateBind)b.native.updateBind(positions,joints)
  else updateHelpers(b,positions,joints)
  joints.fill(0,0,3)
  return joints
}
async function run(b,cfg,options,app){
  const {signal,onProgress,estimateJoints=false}=options
  signal?.throwIfAborted()
  const solved=await app.run(cfg,progress=>{signal?.throwIfAborted();onProgress?.(progress)})
  signal?.throwIfAborted()
  const {raw,scale,gui,fittedPositionsCm,vertexDeltasCm,seamDeltasCm,faceDeltaCm,reconstructedPositionsCm,names,info}=solved
  if(!(scale>0.05&&scale<10)||!raw.every(Number.isFinite))throw Error('Unexpected fitted scale or body controls. Check units and pose.')
  const prior=Array.from(b.fitter.fitter.fromRaw(raw))
  const translationCm=Float32Array.from(gui.subarray(444,447),x=>100*x)
  const restPositionsCm=deform(b,raw)
  for(let i=0;i<restPositionsCm.length;++i)
    restPositionsCm[i]=scale*(restPositionsCm[i]+translationCm[i%3]+vertexDeltasCm[i]+seamDeltasCm[i]+(faceDeltaCm?.[i]??0))
  const fittedJointsCm=jointsFor(b,raw,scale,translationCm,restPositionsCm)
  const restJointsCm=fittedJointsCm.slice()
  let restRotations=b.jointRotation.slice(),jointDeltasCm=null
  if(estimateJoints){
    const reference=restPositionsCm.map((v,i)=>v-scale*(vertexDeltasCm[i]+seamDeltasCm[i]))
    const base=jointsFor(b,raw,scale,translationCm,reference)
    const estimated=await app.estimate(restPositionsCm,restJointsCm,restRotations,scale,reference,base)
    restJointsCm.set(estimated.positions);restRotations=estimated.rotations;jointDeltasCm=estimated.deltas
  }
  signal?.throwIfAborted()
  const positions=restPositionsCm.map(x=>x*0.01),centres=restJointsCm.map(x=>x*0.01)
  const floor=options.ground===false?0:positions[3*b.contours[0].vertex[0]+1]
  for(let j=1;j<positions.length;j+=3)positions[j]-=floor
  for(let j=4;j<centres.length;j+=3)centres[j]-=floor
  const pose=Object.fromEntries(names.slice(444).map((name,i)=>[name,gui[i+444]]))
  const stats=i=>({samples:info[i],rmsMm:info[i+1],maxMm:info[i+2],pinRmsMm:info[0]?info[i+3]:null})
  const diagnostics={solver:'js',pipeline:cfg.pipeline,autoSolve:cfg.autoSolve,estimateJoints:!!estimateJoints,faceSolved:false,rotationsSupplied:!!cfg.angles,
    passes:solved.passes,targets:solved.targets,elapsedMs:solved.elapsed,
    keypoints:info[0],alignmentPins:info[9],iterations:info[4],neckSeam:!!info[10],rbfSolvers:info[11],twistSwingSetups:info[12],
    initial:stats(16),fit:stats(20),reconstructed:stats(24),
    rmsMm:info[21],maxMm:info[22],samples:info[20],refined:!!info[5],refineMatches:info[6],rejectedDistance:info[7],rejectedTopology:info[8]}
  let face=null
  if(solved.camera){
    const c=solved.camera
    const report=i=>({curveSamples:c[12+i/2],curveRmsPixels:c[12+i/2]?c[13+i/2]:null,projected:c[i],rmsNdc:c[i]?c[i+1]:null,landmarks:c[i+2],rmsPixels:c[i+2]?c[i+3]:null})
    diagnostics.camera={rayHits:info[13],curves:cfg.views.curveCount,initial:report(0),fit:report(4),reconstructed:report(8)}
  }
  if(cfg.solveFace){
    face=await faceFit(b,solved,cfg)
    diagnostics.faceSolved=true;diagnostics.face=face.diagnostics;diagnostics.faceResumed=!!cfg.faceSeed
    signal?.throwIfAborted()
  }else if(cfg.priorFace&&options.initial?.face){
    const old=options.initial
    face=structuredClone(old.face)
    const p=face.snapshot.head
    // The canonical snapshot already contains the old per-vertex detail.
    // Replace it while retaining the original eyes and 22 regions.
    for(let j=0;j<p.length;++j)
      p[j]+=(vertexDeltasCm[j]-old.vertexDeltasCm[j])+(seamDeltasCm[j]-old.seamDeltasCm[j])
    // Refine can resume a snapshot made before the dental check existed.
    if(!b.head)await b.enableHead()
    if(seatScanMouth(b.head,b.head.binding(),face.snapshot))face.diagnostics.dentalReseated=true
    diagnostics.faceSolved=true;diagnostics.faceRetained=true;diagnostics.face=face.diagnostics
  }
  return {variant:cfg.variant,prior,raw,scale,translationCm,gui,pose,diagnostics,face,faceDeltaCm,
    fittedPositionsCm,vertexDeltasCm,seamDeltasCm,restPositionsCm,reconstructedPositionsCm,
    posedPositionsCm:reconstructedPositionsCm,posedJointsCm:solved.posedJointsCm,posedRotations:solved.posedRotations,
    posedLinear:solved.posedLinear,posedLocalScales:solved.posedLocalScales,
    posedDefinition:solved.posedDefinition,posedTargets:solved.posedTargets,posedActivations:solved.posedActivations,
    fittedJointsCm,jointDeltasCm,restJointsCm,restRotations,
    positions,centres,rotations:estimateJoints?restRotations:null}
}
async function faceFit(b,solved,cfg){
  const {faceData:data,vertexDeltasCm,seamDeltasCm,info}=solved
  if(!b.head){
    if(!b.enableHead)throw Error('The custom face pass requires the matching head archive.')
    await b.enableHead()
  }
  const base=b.head.binding(),snapshot={},templateFit=[]
  let offset=0
  for(const [part,count] of [['joints',870],['head',24049],['teeth',4246],['eyeLeft',770],['eyeRight',770]]){
    const out=new Float32Array(3*count)
    for(let j=0;j<out.length;++j)
      out[j]=base[part][j]+data[offset+j]+(part==='head'?seamDeltasCm[j]+vertexDeltasCm[j]:0)
    offset+=out.length
    snapshot[part]=out
  }
  while(offset<data.length){
    const n=data[offset+8]
    if(!Number.isInteger(n)||n<1||n>128||data[offset]<0.1||data[offset]>5)throw Error('A fitted face region is out of range. Check the target and pins.')
    const row=[...data.subarray(offset,offset+8),...data.subarray(offset+9,offset+9+n)]
    if(!row.every(x=>Number.isFinite(x)&&Math.abs(x)<500))throw Error('The custom face fit diverged.')
    templateFit.push(row);offset+=n+9
  }
  if(templateFit.length!==22||offset!==data.length)throw Error('Invalid fitted face parameter layout.')
  const pins=cfg.keypoints.length/4
  let keypoints=0
  for(let i=0;i<pins;++i)if(cfg.keypoints[4*i]<24049)++keypoints
  const diagnostics={regions:22,modes:1198,keypoints,iterations:solved.passes.find(p=>p.stage==='Face')?.iterations??0,
    initialMm:info[28],initialPinMm:keypoints?info[29]:null,fitMm:info[30],pinMm:keypoints?info[31]:null}
  if(seatScanMouth(b.head,base,snapshot))diagnostics.dentalReseated=true
  return {snapshot,templateFit,diagnostics}
}
/**
 * Fit an arbitrary Y-up indexed surface, in centimetres. Input arrays remain
 * untouched. Pins are {index,position:[x,y,z]} in combined LOD0 order.
 * Use 'combined' for a whole person or 'body' for a body without the head.
 * Optional head:{positionsCm,triangles} routes the two surfaces separately.
 * fitFace:true adds the 22-region facial patch stage.
 * variant:'head' uses calibrated image rays, 3D pins or aligned:true.
 * Bake only the face of an isolated head fit.
 */
export async function fitCustom(b,positionsCm,triangles,options={}){
  const {signal}=options
  signal?.throwIfAborted()
  const cfg=prepareFit(b,positionsCm,triangles,options)
  return enqueue(b,signal,app=>run(b,cfg,options,app))
}
/** Head-only prealignment from matched marker pairs or calibrated scan rays. Returns the full rig
 * in scan coordinates. Draw only the first 24,049 vertices for a head. */
export async function alignCustomHead(b,keypoints,{signal,viewports,positionsCm,triangles,lockScale=false,fitRotation=true}={}){
  signal?.throwIfAborted()
  const p=pins(keypoints),views=packViews(viewports,true)
  checkHeadPins(p,views.points+views.curveRays)
  const surface=views.points+views.curveRays?geometry(positionsCm,triangles):null
  return enqueue(b,signal,app=>app.align({keypoints:p,views,surface,headAlignment:{lockScale,fitRotation}}))
}
function checkHeadPins(p,markers){
  if(p.length/4+markers<3)throw Error('Place at least 3 matched points on the head.')
  for(let i=0;i<p.length;i+=4)if(p[i]>=24049)throw Error('Place all pins on the head for a single head scan.')
}
function enqueue(b,signal,task){
  let state=running.get(b)
  if(!state){state={tail:Promise.resolve(),app:null,closed:false};running.set(b,state)}
  // Serialize access. Abort can terminate the active solver without
  // invalidating another request or detaching any caller-owned buffers.
  const execute=async()=>{
    signal?.throwIfAborted()
    if(state.closed)throw Error('The custom fit worker was released.')
    if(!state.app)state.app=create(b)
    let app
    try{app=await state.app}
    catch(e){state.app=null;throw e}
    signal?.throwIfAborted()
    const cancel=()=>{state.app=null;app.close?.(signal.reason)}
    signal?.addEventListener('abort',cancel,{once:true})
    try{return await task(app)}
    catch(e){app.close?.(e);state.app=null;throw e}
    finally{signal?.removeEventListener('abort',cancel)}
  }
  const result=state.tail.then(execute)
  state.tail=result.catch(()=>{})
  return result
}
/** Manual Refine Vertices action. Retains the fitted shape, pose and scale,
 * clears prior vertex offsets, and uses the body or combined refinement mask. */
export function refineCustom(b,positionsCm,triangles,initial,options={}){
  if(!initial?.gui)throw Error('Run a body fit before refining vertices.')
  return fitCustom(b,positionsCm,triangles,{
    variant:initial.variant,estimateJoints:initial.diagnostics?.estimateJoints,...options,
    autoSolve:false,align:false,refine:true,fitFace:false,initial,settings:{iterations:0,applyNeckSeamSmoothing:false}
  })
}
