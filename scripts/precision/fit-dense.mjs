// Fit only the selected skin of an existing, unrigged project. Exit 0 for a
// preview or accepted proposal, 1 for a withheld proposal, 2 for input/setup
// errors. A proposal is a local review copy, never a wizard approval.
import {existsSync,mkdirSync,readFileSync,realpathSync,statSync,writeFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {readGLB,readOBJ} from '../../src/conform/geometry.js'
import {faceJSON,parseFace,readFaceFile} from '../../src/precision/document.js'
import {anchors,featureMarks,prepare,register,targetSurface} from '../../src/precision/solve/surface.js'
import {readMarks,markHistory} from '../../src/precision/solve/marks.js'
import {readDenseRegistration} from '../../src/precision/solve/dense-registration.js'
import {scanGrid} from '../../src/precision/solve/head-volume.js'
import {png} from '../../src/hair-studio/locks/game-glb.js'
import {digest,loadWearer,neutral,privateProject,replayError} from './dense-project.mjs'

const usage=`node scripts/precision/fit-dense.mjs source.humanoit [scan.glb] --out NEW_PRIVATE_DIR
  --preview                    Inspect the current face and mask without fitting.
  --marks marks.json           Seven landmarks and optional feature marks on the scan.
  --registration saved.json    Reuse a frozen registration instead of marks.
  --turn 0|90|180|270          Default to the saved orientation or 0.
  --options recipe.json        weights, strokes, pins, start, featherMm, lips,
                               strength, maxDistanceMm or offsetsMm.
  --offsets offsets.json       Supply flat XYZ offsets in mm instead of a scan.
  --keep-references            Retain original photos only in the private .humanoit copy.
Use GLB or OBJ with marks or a registration. Omit the scan for a mask preview
or supplied offsets. Open candidate.humanoit for review after a successful fit.`
const json=value=>JSON.stringify(value,null,2)+'\n'
const say=message=>console.error(message)
function read(path,limit){
  const info=statSync(path)
  if(!info.isFile()||info.size>limit)throw Error('Choose a file up to '+limit/1e6+' MB.')
  return readFileSync(path)
}
const readJSON=path=>JSON.parse(read(path,16e6).toString('utf8'))

function outputFolder(out){
  const path=resolve(out)
  if(existsSync(path))throw Error('Choose a new --out directory. The specified directory already exists.')
  let parent=dirname(path)
  while(!existsSync(parent))parent=dirname(parent)
  for(let p=realpathSync(parent);;p=dirname(p)){
    if(existsSync(join(p,'.git')))throw Error('Choose a private directory outside Git.')
    if(p===dirname(p))break
  }
  return ()=>{
    mkdirSync(dirname(path),{recursive:true,mode:0o700})
    mkdirSync(path,{mode:0o700})
    return (name,bytes)=>writeFileSync(join(path,name),bytes,{flag:'wx',mode:0o600})
  }
}

export function savedMarks(input,context){
  let marks=input?.marks??input
  if(Array.isArray(marks)){
    const ids=[...anchors,...featureMarks]
    if(![anchors.length,ids.length].includes(marks.length))
      throw Error('Supply seven marks or seven plus six feature marks.')
    marks=Object.fromEntries(marks.map((xy,i)=>[ids[i][0],xy]))
  }
  const valid=readMarks({marks,turn:input?.turn??context.turn,sha256:input?.sha256},context)
  markHistory().replace(valid)
  return valid
}

export function denseInputs(args){
  const text={type:'string'},flag={type:'boolean'}
  const {values,positionals}=parseArgs({args,allowPositionals:true,options:{
    out:text,marks:text,registration:text,turn:text,options:text,offsets:text,preview:flag,help:flag,
    'keep-references':flag
  }})
  if(values.help)return null
  const [source,scan]=positionals,{out,marks,registration,preview=false}=values
  if(!out||!source||positionals.length>2||!source.toLowerCase().endsWith('.humanoit'))throw Error(usage)
  const create=outputFolder(out)
  const options=values.options?readJSON(values.options):{}
  if(!options||typeof options!=='object'||Array.isArray(options))throw Error('Expected a JSON options object.')
  if(values.offsets){
    if(Object.hasOwn(options,'offsetsMm'))throw Error('Supply offsets once.')
    const offsets=readJSON(values.offsets)
    if(!Array.isArray(offsets)&&(!Array.isArray(offsets?.offsetsMm)||Object.keys(offsets).length!==1))
      throw Error('Use a flat XYZ array or an object with only offsetsMm.')
    options.offsetsMm=offsets.offsetsMm??offsets
  }
  const spec={source,preview,options,out,create,keepReferences:!!values['keep-references']}
  if(!scan){
    if(marks||registration||values.turn!==undefined||(!preview&&!Object.hasOwn(options,'offsetsMm')))throw Error(usage)
    return spec
  }
  if(Object.hasOwn(options,'offsetsMm'))throw Error('Choose either a scan or supplied offsets.')
  if(!/\.(glb|obj)$/i.test(scan)||!!marks===!!registration)throw Error(usage)
  const saved=readJSON(marks||registration)
  const turn=values.turn===undefined?saved?.turn??saved?.registration?.turn??0:Number(values.turn)
  if(![0,90,180,270].includes(turn)||values.turn==='')throw Error('Use 0, 90, 180 or 270 degrees.')
  const bytes=read(scan,320e6),frame={sha256:digest(bytes),turn}
  if(marks)frame.marks=savedMarks(saved,frame)
  else frame.registration=readDenseRegistration(saved,frame)
  if(!saved?.sha256&&!saved?.registration?.sha256)say('No saved scan digest. Verify the original mesh and turn.')
  let geometry=prepare(/\.glb$/i.test(scan)?readGLB(bytes,{scan:true}):readOBJ(bytes))
  // Match the editor's successive Turn 90° operations exactly.
  for(let t=0;t<turn;t+=90)
    geometry=prepare({positions:geometry.attributes.position.array,triangles:geometry.index.array},90)
  return {...spec,geometry,frame}
}

async function replayFace(output,rig,pose,expected){
  const reopened=parseFace(await readFaceFile(new Blob([output])),rig)
  return replayError(expected,pose(neutral(reopened.head)))
}

export async function runDense(spec,load=loadWearer){
  const {readDenseOptions,denseMaskOptions,reviewDense}=await import('../../src/precision/solve/dense-review.js')
  const {denseMask,denseMaskView}=await import('../../src/precision/solve/dense-mask.js')
  const {geometry,frame,source,preview}=spec
  const options=readDenseOptions(spec.options)
  const bytes=read(source,256e6),archive=privateProject(bytes)
  say('Loading the saved wearer…')
  const {data,rig,pose,doc,offset,replay,body,age,restPositions,wearerReplayMm}=await load(archive)
  const {head}=doc,base=neutral(head),initial=pose(base).slice()
  const baseline=faceJSON(doc)
  const baselineReplayMm=await replayFace(baseline,rig,pose,initial)
  if(frame){
    const registration=frame.registration??await register(geometry,initial,frame.marks)
    frame.registration=readDenseRegistration(registration,{...frame,offset})
  }
  const mask=denseMask({data,rig,head:base,positions:initial,...denseMaskOptions(rig,head,options)})
  const write=spec.create()
  const views=['front','left','right','under']
  const draw=(h,positions,prefix,mask)=>{
    for(const view of views){
      const {width,rgba}=denseMaskView({data,rig,head:h,positions,view,size:900,mask})
      write(prefix+(prefix==='mask'&&view==='front'?'':'-'+view)+'.png',png(width,rgba))
    }
  }
  write('baseline.face.json',baseline)
  // This file is also the strict MCP frame. The original pixel marks are
  // supplied separately so the editor can verify them against its overview.
  if(frame)write('registration.json',json({sha256:frame.sha256,turn:frame.turn,registration:frame.registration}))
  draw(base,initial,'mask',mask)
  draw(base,initial,'before')
  const report={preview,body,projectSha256:digest(bytes),baselineSha256:digest(baseline),baselineReplayMm,wearerReplayMm,
    optionsSha256:digest(JSON.stringify(spec.options)),omittedPhotos:archive.photoCount,...frame,
    mask:{vertices:mask.length,active:mask.reduce((count,w)=>count+(w>0),0),size:900,views}}
  if(!preview){
    const args={data,rig,pose,head,restPositions,age,fidelity:doc.look?.faceFidelity===true}
    if(geometry){
      say('Indexing the scan in the frozen frame…')
      args.grid=scanGrid(geometry,frame.registration)
      args.bvh=targetSurface(geometry,frame.registration,true)
    }
    const {head:candidate,report:fit,review,flags,accepted}=reviewDense(args,options,say)
    Object.assign(report,{fit,review,flags,accepted})
    if(accepted){
      if(!candidate?.wrap)throw Error('The fit returned no displacement field.')
      const expected=pose(neutral(candidate)).slice()
      const face=faceJSON({...doc,head:candidate}),project=archive.encode(candidate.wrap,spec)
      const faceReplayMm=await replayFace(face,rig,pose,expected)
      const projectReplayMm=replayError(expected,await replay(project,spec))
      if(spec.keepReferences)Object.assign(report,{omittedPhotos:0,retainedPhotos:archive.photoCount})
      Object.assign(report,{faceReplayMm,projectReplayMm,peakReplayMm:Math.max(faceReplayMm,projectReplayMm),
        faceSha256:digest(face),candidateSha256:digest(project)})
      draw(neutral(candidate),expected,'after')
      write('candidate.face.json',face)
      write('candidate.humanoit',project)
    }
  }
  write('report.json',json(report))
  return report
}

async function main(){
  const spec=denseInputs(process.argv.slice(2))
  if(!spec){console.log(usage);return}
  const {preview,accepted,fit,flags,mask,peakReplayMm}=await runDense(spec)
  console.log(json({preview,accepted,flags,reason:fit?.reason,frameCheck:fit?.frameCheck,before:fit?.before,
    after:fit?.after,mask,peakReplayMm,out:resolve(spec.out)}))
  if(!preview&&!accepted)process.exitCode=1
}

if(process.argv[1]&&import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href){
  main().catch(error=>{console.error(error.message);process.exitCode=2})
}
