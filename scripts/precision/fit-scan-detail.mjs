// One offline scan study. Keep each memory-heavy stage in its own process.
// Exit 0 for a review copy, 1 for a withheld fit and 2 for setup or integrity
// failures. No stage applies changes to the editor, wizard or source file.
import {spawnSync} from 'node:child_process'
import {existsSync,realpathSync} from 'node:fs'
import {mkdir,mkdtemp,rename,rm} from 'node:fs/promises'
import {basename,dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {isDeepStrictEqual,parseArgs} from 'node:util'
import {referenceSlots} from '../../src/app/reference-data.js'
import {readBundle,sha256} from '../fit/normal-study/project.mjs'
import {privatePath,read,save} from '../fit/normal-study/private.mjs'

const usage=`node scripts/precision/fit-scan-detail.mjs SOURCE.humanoit SCAN.glb
  (--marks MARKS.json | --registration FROZEN.json) --out NEW_PRIVATE_FOLDER
  [--turn 0|90|180|270] [--options RECIPE.json] [--keep-references]
  [--size 2048] [--normal-strength 1] [--reach 2.25] [--scatter 0]
  [--verify-url ORIGINAL_LOCAL_URL [--web-url WEB_LOCAL_URL]]

Use a clean unrigged project without a face normal. GLB and OBJ are supported.
Use --marks to register saved scan landmarks or --registration for a frozen fit.
Set geometry strength and brush masks in the fit-dense recipe. The normal bake
uses the same mask recipe, size 512/1024/2048/4096, strength (0,1] and ray
reach (0,6] mm. Optional scatter 0–100 controls diffuse detail only.
Reference images are omitted unless --keep-references is set.
Offline by default. Local URL flags opt into editor verification and a separate
Web chart conversion. A Web editor may need Companion for the original chart.
Open candidate.humanoit after success. Geometry evidence is under geometry/,
the residual map under bake/ and the optional Web copy under web/.`

const tools={geometry:'./fit-dense.mjs',bake:'./normal-detail/bake.mjs',
  attach:'../fit/normal-study/attach.mjs',web:'../fit/normal-study/petite.mjs'}
const json=value=>JSON.stringify(value,null,2)+'\n'
const load=async (path,limit=16e6)=>JSON.parse(await read(path,limit))
const reportAt=dir=>load(join(dir,'report.json'))
const same=(a,b)=>isDeepStrictEqual(a,b)
const nonnegative=v=>Number.isFinite(v)&&v>=0

export function runStage(stage,args){
  const script=fileURLToPath(new URL(tools[stage],import.meta.url))
  const child=spawnSync(process.execPath,[script,...args],{stdio:['ignore','ignore','inherit']})
  if(child.error)throw child.error
  if(child.signal)throw Error(stage+' interrupted by '+child.signal+'.')
  return child.status
}

function options(args){
  const t={type:'string'},flag={type:'boolean'}
  const {positionals,values:v}=parseArgs({args,allowPositionals:true,options:{
    out:t,marks:t,registration:t,options:t,turn:t,size:t,'normal-strength':t,reach:t,scatter:t,
    'verify-url':t,'web-url':t,'keep-references':flag,help:flag
  }})
  if(v.help)return null
  const [source,scan]=positionals
  if(positionals.length!==2||!source.endsWith('.humanoit')||!/[.](glb|obj)$/i.test(scan)||
    !v.out||!!v.marks===!!v.registration||Object.values(v).some(x=>typeof x==='string'&&!x.trim())||
    v.turn!==undefined&&!['0','90','180','270'].includes(v.turn))throw Error(usage)
  const size=Number(v.size??2048),strength=Number(v['normal-strength']??1),reach=Number(v.reach??2.25)
  if(![512,1024,2048,4096].includes(size)||!(strength>0&&strength<=1)||!(reach>0&&reach<=6)||
    v.scatter!==undefined&&!(+v.scatter>=0&&+v.scatter<=100))throw Error(usage)
  if(v['web-url']&&!v['verify-url'])throw Error('Use --web-url together with --verify-url for the original chart.')
  return {source:resolve(source),scan:resolve(scan),out:resolve(v.out),size,strength,reach,v}
}

function checkFit(fit,frame,sourceHash,optionsHash){
  if(!fit.accepted||fit.preview!==false||fit.fit?.mode!=='scan'||fit.fit.applied!==true||
    fit.fit.frameCheck?.status!=='pass'||fit.fit.guard?.clean!==true||fit.flags?.length!==0||fit.review?.safetyFlags?.length!==0||
    !nonnegative(fit.peakReplayMm)||fit.peakReplayMm>.01)
    throw Error('Geometry did not pass all fit, motion and reopen checks.')
  if(fit.projectSha256!==sourceHash||fit.optionsSha256!==optionsHash||
    !frame.sha256||frame.sha256!==fit.sha256||frame.turn!==fit.turn||
    !frame.registration?.matrix||!same(fit.registration,frame.registration))
    throw Error('The source, recipe or frozen registration changed during the fit.')
}

function checkBake(bake,fit,{size,strength,reach}){
  if(bake.projectSha256!==fit.candidateSha256||bake.scanSha256!==fit.sha256||
    bake.turn!==fit.turn||!same(bake.registration,fit.registration)||
    bake.size!==size||bake.strength!==strength||bake.reachMm!==reach)
    throw Error('The normal bake belongs to a different geometry, scan, registration or recipe.')
  if(!(bake.matched>0&&bake.coverage>=.2&&bake.coverage<=1&&
    nonnegative(bake.meanBeforeDeg)&&nonnegative(bake.meanEncodedDeg)&&bake.meanEncodedDeg<bake.meanBeforeDeg))
    throw Error('The encoded face normal did not improve the measured surface or lacked coverage.')
}

function inspectProject(bytes,source,keep,head,id){
  const {doc}=readBundle(bytes)
  if(!same(doc.head,head)||doc.attachments.mapFaceNormal?.id!==id)
    throw Error('The fitted head or face normal changed during attachment.')
  for(const slot of referenceSlots)
    if(!same(doc.attachments[slot],keep?source.attachments?.[slot]:undefined))
      throw Error('Unexpected reference photo change.')
  for(const key of ['wardrobeHash','lipLibraryHash','faceLibraryHash'])
    if(source[key]!==doc[key])throw Error('A project library changed during the fit.')
}

export async function fitScanDetail(args,run=runStage){
  const spec=options(args)
  if(!spec)return null
  const {source,scan,out,size,strength,reach,v}=spec
  if(existsSync(out))throw Error('Choose a new private output folder.')
  let verify,web
  if(v['verify-url']){
    const {loopbackOrigin}=await import('../fit/drawing.mjs')
    verify=loopbackOrigin(v['verify-url'])
    if(v['web-url'])web=loopbackOrigin(v['web-url'])
  }
  const parent=await privatePath(dirname(out)),dir=join(parent,basename(out))
  const bytes=await read(source,256e6),sourceHash=sha256(bytes)
  const original=bytes[0]===80&&bytes[1]===75?readBundle(bytes).doc:JSON.parse(bytes)
  if(original.rig||original.attachments?.mapFaceNormal)
    throw Error('Start from an unrigged source without a previous face normal. This prevents stacking detail from an older fit.')
  const scanFile=await privatePath(scan),registration=await privatePath(v.marks||v.registration)
  const recipe=v.options?await load(v.options):{}
  if(!recipe||typeof recipe!=='object'||Array.isArray(recipe)||Object.hasOwn(recipe,'offsetsMm'))
    throw Error('Supply a scan mask recipe without explicit offsets.')
  const recipeText=JSON.stringify(recipe),optionsHash=sha256(recipeText)
  await mkdir(dir,{mode:0o700})
  const geometry=join(dir,'geometry'),bakeDir=join(dir,'bake'),recipeFile=join(dir,'options.json')
  const fitted=join(geometry,'candidate.humanoit'),frozen=join(geometry,'registration.json')
  const keep=!!v['keep-references'],summary=join(dir,'report.json')
  await save(recipeFile,recipeText)
  const flags=[source,scanFile,v.marks?'--marks':'--registration',registration,'--options',recipeFile,'--out',geometry]
  if(keep)flags.push('--keep-references')
  if(v.turn!==undefined)flags.push('--turn',v.turn)
  const status=run('geometry',flags)
  if(status!==0&&status!==1)throw Error('The geometry fit could not run.')
  const fit=await reportAt(geometry)
  if(status===1||!fit.accepted){
    const result={accepted:false,stage:'geometry',flags:fit.flags,reason:fit.fit?.reason,report:'geometry/report.json'}
    await save(summary,json(result))
    return result
  }
  checkFit(fit,await load(frozen),sourceHash,optionsHash)
  const model=await read(fitted,256e6)
  if(sha256(model)!==fit.candidateSha256)throw Error('The fitted project changed after geometry validation.')
  const head=readBundle(model).doc.head
  if(!head.wrap)throw Error('Missing fitted displacement layer.')
  const unchanged=async()=>{
    if(sha256(await read(recipeFile,16e6))!==optionsHash)throw Error('The mask recipe changed during the bake.')
  }
  await unchanged()
  if(run('bake',[fitted,scanFile,'--registration',frozen,'--options',recipeFile,'--out',bakeDir,
    '--size',String(size),'--strength',String(strength),'--reach',String(reach)])!==0)
    throw Error('No reliable normal bake was produced. Inspect geometry/report.json.')
  await unchanged()
  const bake=await reportAt(bakeDir)
  checkBake(bake,fit,spec)
  const stage=await mkdtemp(join(dir,'.attachment-'))
  try{
    const attached=join(stage,'original'),file=join(attached,'candidate.humanoit')
    const attachArgs=[fitted,bakeDir,'--out',attached]
    if(verify)attachArgs.push('--verify-url',verify)
    if(v.scatter!==undefined)attachArgs.push('--scatter',v.scatter)
    if(run('attach',attachArgs)!==0)throw Error('The face normal could not be attached and verified.')
    const result=await reportAt(attached),candidate=await read(file,256e6)
    if(result.sourceSha256!==fit.candidateSha256||result.normalSha256!==bake.normalSha256||
      result.candidateSha256!==sha256(candidate)||result.chart!==bake.chart||result.combinedWith!==null||
      !result.assetSha256||verify&&result.render?.rgbSha256!==result.rgbSha256)
      throw Error('The attached normal differs from the verified geometry or bake.')
    inspectProject(candidate,original,keep,head,result.assetSha256)
    if(web){
      const converted=join(stage,'web')
      if(run('web',[file,'--original',verify,'--web',web,'--fitted','--out',converted])!==0)
        throw Error('The local Web chart conversion did not pass verification.')
      const info=await reportAt(converted),copy=await read(join(converted,'candidate.humanoit'),256e6)
      if(info.sourceSha256!==result.candidateSha256||info.candidateSha256!==sha256(copy)||
        info.rotation!=='fitted'||info.reopened?.chart!=='petite-v1'||!info.reopened?.meta?.id)
        throw Error('The reopened Web copy differs from the fitted project.')
      inspectProject(copy,original,keep,head,info.reopened.meta.id)
      result.web={path:'web/candidate.humanoit',sha256:info.candidateSha256,chart:info.reopened.chart,
        replayMm:info.replayMm,signedDegrees:info.fittedDirections.signedDegrees}
      await rename(converted,join(dir,'web'))
    }
    Object.assign(result,{accepted:true,projectSha256:sourceHash,scanSha256:fit.sha256,optionsSha256:optionsHash,
      geometry:{path:'geometry/candidate.humanoit',registration:'geometry/registration.json',views:fit.mask.views,frameCheck:fit.fit.frameCheck,
        before:fit.fit.before,after:fit.fit.after,peakReplayMm:fit.peakReplayMm},
      bake:{path:'bake/normal.png',size,reachMm:reach,strength,coverage:bake.coverage,
        beforeDeg:bake.meanBeforeDeg,encodedDeg:bake.meanEncodedDeg,relief:bake.relief?.overall??null}})
    await save(summary,json(result))
    await rename(file,join(dir,'candidate.humanoit'))
    return result
  }finally{await rm(stage,{recursive:true,force:true})}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href){
  fitScanDetail(process.argv.slice(2)).then(result=>{
    if(!result){console.log(usage);return}
    console.log(json(result))
    if(!result.accepted)process.exitCode=1
  }).catch(error=>{console.error(error.message);process.exitCode=2})
}
