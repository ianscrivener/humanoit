import {existsSync} from 'node:fs'
import {mkdtemp,readFile,realpath,rm,stat,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {isolate,loopbackOrigin,prepare} from '../drawing.mjs'

const args=process.argv.slice(2)
const self=args.length===1&&args[0]==='--self-test'
const propose=args.at(-1)==='--propose'
const observe=args.at(-1)==='--observe'
const blush=args.at(-1)==='--propose-blush'
const measureOnly=args.at(-1)==='--check-chroma'
const chroma=measureOnly||args.at(-1)==='--propose-chroma'
if(propose||observe||blush||chroma)args.pop()
if(args.some(s=>s.startsWith('--'))&&!self)throw Error('Observations and proposals are separate runs.')
const [url,project,front,side,packet,out,config,...extra]=args
if(!self&&(!out||extra.length||!project.endsWith('.humanoit')))
  throw Error('Usage: node scripts/fit/skin-transfer/run.mjs LOCAL_DEV_URL PROJECT.humanoit FRONT.png LEFT.png LAB.packet NEW_PRIVATE_DIR [config.json] [--observe | --propose | --propose-blush | --check-chroma | --propose-chroma], or --self-test')
const origin=loopbackOrigin(self?process.env.HUMANOIT_URL:url)

async function outsideGit(path){
  for(let d=await realpath(path);d!==dirname(d);d=dirname(d))
    if(existsSync(join(d,'.git')))throw Error('Keep all private inputs and outputs outside Git.')
}
const files={project,front,side,packet}
const options={propose,observe,blush,chroma,measureOnly,detectors:{}}
if(!self){
  await outsideGit(dirname(out))
  if(existsSync(out))throw Error('Use a new private output folder.')
  if(config){
    await outsideGit(config)
    const {frontMask,leftMask,probes,strength,detectors,normalStudy,lips,skin,pairedOnly}=JSON.parse(await readFile(config,'utf8'))
    for(const [k,v] of Object.entries({lips,skin,pairedOnly}))if(v!==undefined){
      if(!chroma||typeof v!=='boolean')throw Error('Use boolean chroma options only for a chroma run.')
      options[k]=v
    }
    if(normalStudy!==undefined){
      if(!observe||typeof normalStudy!=='string'||!normalStudy.endsWith('.humanoit'))
        throw Error('A second normal study project is only valid for --observe.')
      files.normalStudy=resolve(dirname(config),normalStudy)
    }
    if((observe||blush||chroma)&&(frontMask||leftMask||probes||observe&&strength!==undefined))
      throw Error('Use automatic groom vetoes only. Strength is available for proposals.')
    if(detectors){
      if(!(observe||blush||chroma))throw Error('Use detector directories for calibrated colour measurements.')
      for(const [view,dirs] of Object.entries(detectors)){
        if(!['front','left'].includes(view)||!Array.isArray(dirs)||dirs.length>4)throw Error('Invalid detector group.')
        options.detectors[view]=dirs.map((dir,i)=>{
          const id=view+i
          files[id+'Mask']=resolve(dirname(config),dir,'veto.png')
          files[id+'Report']=resolve(dirname(config),dir,'report.json')
          return id
        })
      }
    }
    Object.assign(options,{probes,strength})
    if(frontMask)files.frontMask=resolve(dirname(config),frontMask)
    if(leftMask)files.leftMask=resolve(dirname(config),leftMask)
  }
  for(const [name,file] of Object.entries(files)){
    await outsideGit(file)
    const info=await stat(file)
    if(!info.isFile()||!info.size||info.size>({project:256e6,normalStudy:256e6,packet:128*1024*1024}[name]??32e6))
      throw Error('Invalid input size: '+name)
  }
}
async function run(page){
  if(self)return page.evaluate(async()=>{
    const {selfTest}=await import('/scripts/fit/skin-transfer/native-smoke.mjs')
    return selfTest(window.humanoit)
  })
  const input=await page.evaluateHandle(()=>{
    const el=document.createElement('input')
    el.type='file';el.multiple=true
    return el
  })
  await input.asElement().setInputFiles(Object.values(files))
  const handle=await page.evaluateHandle(async({input,keys,options})=>{
    const {study}=await import('/scripts/fit/skin-transfer/study.mjs')
    const {project,...bundle}=Object.fromEntries(keys.map((k,i)=>[k,input.files[i]]))
    const ctx=window.humanoit
    if(!await ctx.importDocument(project))throw Error('Could not open the private project copy.')
    if(options.observe||options.blush||options.chroma){
      const {observe,proposeBlush}=await import('/scripts/fit/skin-transfer/observe.mjs')
      const detectors={}
      for(const [view,labels] of Object.entries(options.detectors))
        detectors[view]=labels.map(k=>({image:bundle[k+'Mask'],report:bundle[k+'Report']}))
      if(options.chroma){
        const {calibratedChroma}=await import('/scripts/fit/skin-transfer/chroma-session.mjs')
        return calibratedChroma(ctx,{...bundle,detectors},options)
      }
      return (options.blush?proposeBlush:observe)(ctx,{...bundle,detectors,strength:options.strength})
    }
    return study(ctx,{...bundle,...options})
  },{input,keys:Object.keys(files),options})
  if(!chroma)return handle.jsonValue()
  const {report,png}=await handle.evaluate(({report,png})=>({report,png}))
  if(!png||measureOnly||!report.preflight)return {report,images:{}}
  const {stageChroma}=await import('./chroma-project.mjs')
  const bytes=Buffer.from(png,'base64'),trial=stageChroma(await readFile(project),bytes,report.atlas)
  const stage=await mkdtemp(join(dirname(out),'.chroma-readback-'))
  try{
    const file=join(stage,'candidate.humanoit')
    await writeFile(file,trial.bytes,{mode:0o600,flag:'wx'})
    await input.asElement().setInputFiles([file])
    const {report:actual,proof}=await page.evaluate(async({handle,input,id})=>{
      const ctx=window.humanoit
      if(!await ctx.importDocument(input.files[0]))throw Error('Unable to reopen staged chroma.')
      return handle.verify(ctx,id)
    },{handle,input,id:trial.id})
    actual.files=trial.hashes
    return actual.validation.pass?{report:actual,images:{'chroma.png':png,'comparison.png':proof},bundle:trial.bytes}:{report:actual,images:{}}
  }finally{await rm(stage,{recursive:true,force:true})}
}
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1450,height:980},reducedMotion:'reduce'})
  const errors=await isolate(page,origin)
  await page.goto(origin+'/editor.html?qa=1&preset=asian&motion=off',{waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>window.humanoit?.model&&!window.humanoit.loading,null,{timeout:90000})
  const result=await run(page)
  if(errors.length)throw Error(errors.join('\n'))
  if(self)console.log(JSON.stringify(result))
  else{
    const dest=await prepare(out)
    const put=(name,data)=>writeFile(join(dest,name),data,{mode:0o600,flag:'wx'})
    await put('report.json',JSON.stringify(result.report,null,2))
    for(const [name,data] of Object.entries(result.images))await put(name,Buffer.from(data,'base64'))
    if((propose||blush)&&result.candidate)await put('candidate.skin.json',JSON.stringify(result.candidate))
    if(chroma&&result.bundle)await put('candidate.humanoit',result.bundle)
    console.log(JSON.stringify({atlas:result.report.atlas,proposal:result.report.proposal,
      unresolved:result.report.unresolved,pairedCells:result.report.validation?.pairedCells,skinWritten:!!result.candidate,
      preflight:result.report.preflight,chromaWritten:!!result.bundle}))
  }
}finally{await browser.close()}
