// Fit a local head scan without generating new references or touching a project.
// Use a new private --out directory for each candidate. Top-left image origin.
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,realpathSync,statSync,writeFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {readGLB,readOBJ} from '../../src/conform/geometry.js'
import {anchors,centerSkull,prepare,register,targetSurface,measureSurface,point} from '../../src/precision/solve/surface.js'
import {readMarks} from '../../src/precision/solve/marks.js'
import {overview} from '../../src/precision/solve/overview.js'
import {fitSurface,fitSamples,validationStats} from '../../src/precision/solve/fit.js'
import {faceDocument,faceJSON,parseFace,readFaceFile} from '../../src/precision/document.js'
import {faceSettings} from '../../src/head/catalog.js'
import {stateType} from '../../src/state/binary.js'
import {sweep} from './expression-sweep.mjs'

const usage='node scripts/precision/fit-reference.mjs head.glb --out private-dir [--turn 90] [--marks marks.json [--baseline prior.face.json] [--edited edited.face.json] [--guard-motion] [--refine] [--intensive | --inspect-edit]]'
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const json=obj=>JSON.stringify(obj,null,2)+'\n'
async function loadRig(){
  const {loadEpic}=await import('../../src/epic/index.js')
  try{
    const data=await loadEpic({native:true})
    const rig=await data.enableHead()
    await rig.enableCreator()
    return {data,rig}
  }catch(e){
    throw Error('Check character packages in Settings → Integrations → Packages. '+e.message)
  }
}

async function baseline(rig,bytes){
  if(!bytes)return faceDocument(faceSettings(),{},'Surface fit')
  if(stateType(bytes)==='face'){
    const {importCreatorFace}=await import('../../src/state/face.js')
    const {head}=await importCreatorFace({head:rig},bytes)
    return faceDocument(head)
  }
  return parseFace(await readFaceFile(new Blob([bytes])),rig)
}

async function main(){
  const {values,positionals}=parseArgs({allowPositionals:true,options:{
    out:{type:'string'},marks:{type:'string'},turn:{type:'string'},baseline:{type:'string'},edited:{type:'string'},
    'guard-motion':{type:'boolean'},refine:{type:'boolean'},intensive:{type:'boolean'},'inspect-edit':{type:'boolean'}
  }})
  const [file]=positionals,{out,intensive}=values
  const guard=intensive||values['guard-motion'],refine=intensive||values.refine
  if(!out||positionals.length!==1||!values.marks&&(values.baseline||values.edited||refine||guard))throw Error(usage)
  const inspect=values['inspect-edit']
  if(inspect&&(!values.edited||!values.baseline||refine||guard))throw Error('Use --inspect-edit with --baseline and --edited and no fitting flags.')
  const saved=values.marks?JSON.parse(readFileSync(values.marks,'utf8')):null
  if(values.marks&&!saved)throw Error('Choose a face fit report or marks file.')
  const turn=values.turn===undefined?saved?.turn??0:Number(values.turn)
  if(![0,90,180,270].includes(turn))throw Error('Use 0, 90, 180 or 270 degrees.')
  if(!/\.(glb|obj)$/i.test(file)||statSync(file).size>320e6)throw Error('Choose OBJ or GLB up to 320 MB.')
  let parent=resolve(out)
  while(!existsSync(parent))parent=dirname(parent)
  for(let p=realpathSync(parent);p!==dirname(p);p=dirname(p))
    if(existsSync(join(p,'.git')))throw Error('Choose a private directory outside Git.')
  mkdirSync(out,{recursive:true,mode:0o700})
  const write=(name,data)=>writeFileSync(join(out,name),data,{flag:'wx',mode:0o600})
  for(const name of saved?['candidate.face.json','candidate.face','report.json']:['overview.png','marks.json']){
    if(existsSync(join(out,name)))throw Error('Choose a new --out folder. Already exists: '+name)
  }
  const timingsMs={}
  let start=performance.now()
  const time=stage=>{
    const now=performance.now()
    timingsMs[stage]=Math.round(now-start)
    start=now
  }
  const bytes=readFileSync(file),sha256=digest(bytes)
  // Legacy UI reports carry no rotation. The operator can supply it explicitly.
  const marks=saved?readMarks({turn,...saved},{sha256,turn}):null
  if(saved&&!saved.sha256)console.error('Older marks without a scan digest. Check the mesh and orientation.')
  let g=prepare(/\.glb$/i.test(file)?readGLB(bytes,{scan:true}):readOBJ(bytes))
  // Use the same successive quarter turns as the editor's Turn 90° button.
  for(let t=0;t<turn;t+=90)g=prepare({positions:g.attributes.position.array,triangles:g.index.array},90)
  time('mesh')
  if(!marks){
    const {png}=await import('../../src/hair-studio/locks/game-glb.js')
    write('overview.png',png(900,overview(g)))
    write('marks.json',json({sha256,turn,labels:Object.fromEntries(anchors),
      marks:Object.fromEntries(anchors.map(([id])=>[id,[null,null]]))}))
    time('overview')
    console.log('Fill marks.json using [x,y] pixels from the top left of overview.png. Repeat with --marks and the file path.',timingsMs)
    return
  }
  const {data,rig}=await loadRig()
  const source=values.baseline?readFileSync(values.baseline):null
  const doc=await baseline(rig,source)
  const {stateFor}=await import('../../src/app/runtime.js')
  const {calculate}=await import('../../src/app/models.js')
  const starter=stateFor('asian','epic')
  starter.head=doc.head
  const positions=calculate(data,starter).restBodyPositions.slice()
  const pose=head=>rig.apply({positions},head).positions
  time('baseline')
  const initial=pose(doc.head).slice()
  let registration=await register(g,initial,marks)
  if(intensive)registration=centerSkull(g,initial,registration)
  const bvh=targetSurface(g.clone(),registration,intensive||inspect)
  time('registration')
  const args={data,pose,rig,bvh,head:doc.head,landmarks:registration.landmarks}
  const edited=values.edited?readFileSync(values.edited):null
  let fit,outputDoc=doc
  if(edited){
    if(source&&stateType(source)==='face'||stateType(edited)==='face')
      throw Error('Use JSON face documents for an edited comparison.')
    outputDoc=await baseline(rig,edited)
    const {head}=outputDoc
    if(['length','width'].some(id=>(head.neckFit?.[id]??0)!==(doc.head.neckFit?.[id]??0)))
      throw Error('The edited neck placement differs. Match it on the baseline before comparison.')
    const {editedEyes}=await import('./guard-motion.mjs')
    const nearest=measureSurface(bvh)
    const {samples,excludedSamples}=fitSamples(data,initial,nearest)
    if(samples.length<1200||!samples.some(s=>s.hold))throw Error('Insufficient matching facial surface.')
    const held=samples.filter(s=>s.hold)
    const history=[initial,pose(head)].map((p,iteration)=>({iteration,validation:validationStats(
      held.map(s=>({...s,distance:nearest(point(p,s.i)).distance}))
    )}))
    fit={head,report:{history,samples:samples.length,excludedSamples,editedSha256:digest(edited),
      changes:editedEyes(doc.head,head),stop:'Existing edited face. Slider fit skipped.'}}
    time('edited')
  }else{
    const {vaultSamples}=await import('../../src/precision/solve/head-detail.js')
    fit=fitSurface({...args,skull:intensive?vaultSamples(data):[]})
    time('sliders')
  }
  let {head}=fit,points,guardMotionReport
  if(guard){
    const {guardMotion}=await import('./guard-motion.mjs')
    const result=guardMotion({...args,head,sampleHead:doc.head,changes:fit.report.changes})
    head=result.head;guardMotionReport=result.report
    time('guardMotion')
  }
  if(refine){
    const {refinePoints}=await import('./refine-points.mjs')
    const result=refinePoints({...args,head,sampleHead:doc.head})
    head=result.head;points=result.report
    time('points')
  }
  let detail
  if(intensive||inspect){
    const {detailFit,triangleChecks}=await import('../../src/precision/solve/head-detail.js')
    const {scanGrid}=await import('../../src/precision/solve/head-volume.js')
    const result=detailFit({...args,head,sampleHead:doc.head,inspect},scanGrid(g,registration))
    head=result.head
    const nearest=measureSurface(bvh),{samples}=fitSamples(data,initial,nearest)
    const measure=triangleChecks(data,samples,nearest)
    detail={passes:result.passes,before:result.before,after:result.after,triangles:{before:measure(initial),after:measure(pose(head))}}
    time('intensive')
  }
  let filename='candidate.face.json',output
  if(source&&stateType(source)==='face'){
    // Binary identities are keyed by their archive. A JSON document alone
    // cannot recreate one in a fresh editor, so write a new native archive.
    const {exportCreatorFace}=await import('../../src/state/face.js')
    filename='candidate.face'
    output=await exportCreatorFace(data,head,pose(head),source)
  }else output=faceJSON({...outputDoc,head})
  const expected=pose(head).slice()
  const replay=await baseline(rig,Buffer.from(output))
  const actual=pose(replay.head).slice()
  let peakReplayMm=0
  for(let i=0;i<actual.length;i+=3)peakReplayMm=Math.max(peakReplayMm,
    1000*Math.hypot(actual[i]-expected[i],actual[i+1]-expected[i+1],actual[i+2]-expected[i+2]))
  if(!Number.isFinite(peakReplayMm)||peakReplayMm>.01)
    throw Error('Reopened geometry differs from the fitted head by '+peakReplayMm+' mm. Check the baseline and file format.')
  const nearest=measureSurface(bvh)
  const {samples}=fitSamples(data,initial,nearest)
  const candidate=validationStats(samples.filter(s=>s.hold).map(s=>({
    ...s,distance:nearest(point(actual,s.i)).distance
  })))
  time('serialize')
  const {headSampler,coverageProbes}=await import('./head-coverage.mjs')
  const measure=headSampler({data,scan:g,registration})
  const coverage=measure(actual)
  const probes=coverageProbes({data,head:replay.head,pose,measure,positions:actual})
  time('coverage')
  const motion=sweep(data.triangles,h=>rig.apply({positions:data.anchor},h).head.anchor,doc.head,replay.head)
  time('motion')
  const sliders=fit.report.history.at(-1).validation
  const report={sha256,turn,marks,body:starter.preset,baselineSha256:source?digest(source):null,alignmentRms:registration.rms,
    registration,...fit.report,detail,guardMotion:guardMotionReport,points,motion,timingsMs,peakReplayMm,coverage,probes,candidate}
  write(filename,output)
  write('report.json',json(report))
  console.log(json({filename,scope:'Private scan fit on Petite. Inspect the likeness, eyes, bite and neck in the editor.',
    body:starter.preset,peakReplayMm,coverage,timingsMs,alignmentRms:registration.rms,sliders:sliders.All,
    guardMotion:guardMotionReport?.reason,restored:guardMotionReport?.restored,candidate:candidate.All,
    largestTails:Object.entries(candidate).filter(([key])=>key!=='All').sort((a,b)=>b[1].p90-a[1].p90)
      .slice(0,3).map(([region,row])=>({region,p90Mm:row.p90,n:row.n})),
    points:points?.reason,motionFlags:motion.flags.length}))
  if(motion.flags.length)process.exitCode=1
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(error=>{console.error(error.message);process.exitCode=2})
}
