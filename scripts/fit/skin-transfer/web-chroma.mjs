import {existsSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {isolate,loopbackOrigin,prepare} from '../drawing.mjs'
import {privatePath,read,save} from '../normal-study/private.mjs'
import {sha256} from '../normal-study/project.mjs'
import {stageChroma,verifySiblings} from './chroma-project.mjs'

const [url,source,web,lab,study,out,...rest]=process.argv.slice(2)
if(!out||rest.length||![source,web].every(k=>k.endsWith('.humanoit')))
  throw Error('Usage: node scripts/fit/skin-transfer/web-chroma.mjs LOCAL_WEB_URL ORIGINAL.humanoit WEB.humanoit LAB.packet VERIFIED_STUDY NEW_PRIVATE_DIR')
const origin=loopbackOrigin(url),dest=resolve(out)
const parent=await privatePath(dirname(dest))
if(existsSync(out))throw Error('Use a fresh Web output directory.')
const original=await read(source,256e6),target=await read(web,256e6)
const manifest=JSON.parse(await read(join(study,'report.json'),8e6))
const atlas=join(study,'chroma.png'),image=await read(atlas,40e6)
await privatePath(lab)
if(!manifest.validation?.pass||!manifest.preflight||manifest.atlas.chart!=='original'||
   manifest.files?.project!==sha256(original)||manifest.files?.png!==sha256(image)||
   manifest.files?.candidate!==sha256(await read(join(study,'candidate.humanoit'),256e6)))
  throw Error('Use the matching original project and a verified chroma proposal.')
verifySiblings(original,target)
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1450,height:980},reducedMotion:'reduce'})
  const errors=await isolate(page,origin)
  await page.route(origin+'/chroma-study?qa=1',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(origin+'/chroma-study?qa=1')
  const input=await page.evaluateHandle(()=>{
    const el=document.createElement('input')
    el.type='file';el.multiple=true
    return el
  })
  await input.asElement().setInputFiles([web,atlas,lab])
  const result=await page.evaluateHandle(async({input,manifest})=>{
    const {convert,openWeb}=await import('/scripts/fit/skin-transfer/chroma-web-frame.mjs')
    const [project,atlas,packet]=input.files
    const ctx=await openWeb(project)
    try{return await convert(ctx,{atlas,packet},manifest)}
    finally{ctx.stage.renderer.dispose();ctx.stage.renderer.forceContextLoss()}
  },{input,manifest})
  const first=await result.evaluate(({report,png})=>({report,png}))
  const bytes=Buffer.from(first.png,'base64')
  const trial=stageChroma(target,bytes,first.report)
  const stage=await mkdtemp(join(parent,'.web-chroma-readback-'))
  try{
    const file=join(stage,'candidate.humanoit')
    await save(file,trial.bytes)
    await input.asElement().setInputFiles([file])
    const report=await page.evaluate(async({input,result,id})=>{
      const {openWeb}=await import('/scripts/fit/skin-transfer/chroma-web-frame.mjs')
      const ctx=await openWeb(input.files[0])
      try{return await result.verify(ctx,id)}
      finally{ctx.stage.renderer.dispose();ctx.stage.renderer.forceContextLoss()}
    },{input,result,id:trial.id})
    if(errors.length)throw Error(errors.join('\n'))
    report.files=trial.hashes
    report.original=manifest.files
    const output=await prepare(out)
    await save(join(output,'report.json'),JSON.stringify(report,null,2)+'\n')
    if(report.pass){
      await save(join(output,'chroma.png'),bytes)
      await save(join(output,'candidate.humanoit'),trial.bytes)
    }
    console.log(JSON.stringify({pass:report.pass,measurement:report.measurement,disabled:report.disabled}))
  }finally{await rm(stage,{recursive:true,force:true})}
}finally{await browser.close()}
