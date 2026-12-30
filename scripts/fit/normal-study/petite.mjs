import {isDeepStrictEqual,parseArgs} from 'node:util'
import {existsSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {strToU8,zipSync} from 'fflate'
import {chromium} from 'playwright-core'
import {textureSlots} from '../../../src/studio/overrides.js'
import {isolate,loopbackOrigin,prepare} from '../drawing.mjs'
import {readBundle,sha256,verifyGroomTarget} from './project.mjs'
import {decodeNormal} from './normal.mjs'
import {discrepancy} from './directions.mjs'
import {privatePath,read,save} from './private.mjs'

const text={type:'string'}
const {values:v,positionals}=parseArgs({allowPositionals:true,
  options:{out:text,original:text,web:text,fitted:{type:'boolean',default:false}}})
const [source]=positionals
if(positionals.length!==1||!source.endsWith('.humanoit')||!v.out||!v.original||!v.web)
  throw Error('Usage: node scripts/fit/normal-study/petite.mjs PROJECT.humanoit --original ORIGINAL_URL --web WEB_URL --out NEW_PRIVATE_DIR [--fitted]')
const output=resolve(v.out)
if(existsSync(output))throw Error('Choose a new output folder.')
const parent=await privatePath(dirname(output))
const bytes=await read(source,256e6),sourceSha256=sha256(bytes)
const {doc,files}=readBundle(bytes)
const old=doc.attachments.mapFaceNormal
if(!old||old.chart||!doc.head.wrap||!doc.look.textureOverrides||
   textureSlots.some(k=>k!=='mapFaceNormal'&&doc.attachments[k]))
  throw Error('Use a wrapped study with just the original face normal enabled.')
const sourceRgb=decodeNormal(files['assets/'+old.id])
if(sourceRgb.size<512)throw Error('Use a 512–4096 px scan bake. Smaller images rescale on migration.')
const sourceHash=sha256(sourceRgb.rgb)
const wrapHash=sha256(JSON.stringify(doc.head.wrap))

async function inspect(browser,url,file,projectHash,mode){
  const origin=loopbackOrigin(url)
  const page=await browser.newPage({serviceWorkers:'block'})
  try{
    const errors=await isolate(page,origin)
    // A new session with no local migration inventory must also read
    // the tagged copy, just like a hosted editor without Companion.
    if(mode==='reopen'){
      await page.route(origin+'/character/local/**',r=>r.fulfill({status:404}))
      await page.route(origin+'/character/import/**',r=>r.fulfill({status:404}))
    }
    await page.route(origin+'/normal-study',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><input type=file>'}))
    await page.goto(origin+'/normal-study')
    await page.locator('input').setInputFiles(file)
    const data=await page.evaluate(async options=>{
      const {inspect}=await import('/scripts/fit/normal-study/petite-frame.mjs')
      const file=document.querySelector('input').files[0]
      return inspect(new Uint8Array(await file.arrayBuffer()),options)
    },{mode,projectHash,fitted:v.fitted})
    if(errors.length)throw Error('Editor error: '+errors[0])
    if(data.info.wrapHash!==wrapHash)throw Error('Wrap changed while reopening the study.')
    return data
  }finally{await page.close()}
}

const delta=({rest,initial})=>rest.map((x,i)=>x-initial[i])
const browser=await chromium.launch({channel:'chrome'})
try{
  const a=await inspect(browser,v.original,source,sourceSha256,'original')
  if(a.info.rgbSha256!==sourceHash||a.info.meta.id!==old.id)throw Error('Source normal changed in the editor.')
  if(Math.abs(a.info.scatter-(doc.look.mapFaceScatter??0)/100)>1e-6)
    throw Error('Original editor did not apply the requested face scatter.')
  const b=await inspect(browser,v.web,source,sourceSha256,'convert')
  verifyGroomTarget(doc.look,a.info.groomTopology,b.info.groomTopology)
  const restMm=discrepancy(a.rest,b.rest),wrapDifferenceMm=discrepancy(delta(a),delta(b))
  const displacementMm=discrepancy(b.rest,b.initial)
  if(restMm.max>.1||wrapDifferenceMm.max>.01||!displacementMm.max)
    throw Error('The converted head changed by too much for this normal study.')
  const signs=b.fittedDirections??b.directions
  if(!(signs.signedDegrees.p95<2&&signs.signedDegrees.samples>1000&&
    signs.signedDegrees.mean<Math.min(signs.invertedGreenDegrees.mean,signs.invertedRedDegrees.mean)))
    throw Error('Insufficient evidence for the signed normal conversion.')
  const png=Buffer.from(b.png,'base64'),id=sha256(png)
  if(v.fitted){
    if(sha256(decodeNormal(png).rgb)!==b.fittedRgbHash)throw Error('Fitted normal data did not round-trip.')
  }else if(id!==b.info.meta.id)throw Error('Migrated asset changed before bundling.')
  doc.attachments.mapFaceNormal={...b.info.meta,id}
  files['assets/'+id]=png
  if(!Object.values(doc.attachments).some(m=>m.id===old.id))delete files['assets/'+old.id]
  files['project.json']=strToU8(JSON.stringify(doc))
  const candidate=zipSync(files,{level:1,mtime:new Date(2000,0,1)}),candidateSha256=sha256(candidate)
  if(!isDeepStrictEqual(readBundle(candidate).doc,doc))throw Error('New bundle document changed.')
  const stage=await mkdtemp(join(parent,'.normal-replay-'))
  let c
  try{
    const file=join(stage,'trial.humanoit')
    await save(file,candidate)
    c=await inspect(browser,v.web,file,candidateSha256,'reopen')
  }finally{await rm(stage,{recursive:true,force:true})}
  const replayMm=discrepancy(b.rest,c.rest)
  if(c.info.groomTopology!==b.info.groomTopology||c.info.revision!==b.info.revision||c.info.meta.id!==id||c.info.rgbSha256!==(b.fittedRgbHash??b.info.rgbSha256)||
     replayMm.max>.001||['strength','green','detail','scatter'].some(k=>a.info[k]!==b.info[k]||a.info[k]!==c.info[k]))
    throw Error('New study changed while reopening without the original chart.')
  const report={sourceSha256,candidateSha256,rotation:v.fitted?'fitted':'bind',
    original:a.info,automatic:b.info,reopened:c.info,restMm,wrapDifferenceMm,displacementMm,replayMm,
    automaticDirections:b.directions,fittedDirections:b.fittedDirections}
  const dest=await prepare(output)
  await save(join(dest,'candidate.humanoit'),candidate)
  await save(join(dest,'report.json'),JSON.stringify(report,null,2)+'\n')
  console.log(JSON.stringify({candidateSha256,restMm,wrapDifferenceMm,replayMm,signedDegrees:signs.signedDegrees}))
}finally{await browser.close()}
