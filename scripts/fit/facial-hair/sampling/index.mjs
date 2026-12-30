import {isDeepStrictEqual,parseArgs} from 'node:util'
import {existsSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {chromium} from 'playwright-core'
import {strToU8,zipSync} from 'fflate'
import {isolate,loopbackOrigin,prepare} from '../../drawing.mjs'
import {privatePath,read,save} from '../../normal-study/private.mjs'
import {readBundle,sha256} from '../../normal-study/project.mjs'

const text={type:'string'}
const {values:v,positionals}=parseArgs({allowPositionals:true,options:{
  front:text,left:text,lab:text,brow:text,beard:text,out:text,url:text,'web-project':text,'web-url':text,
  diagnostics:{type:'boolean'},
  measure:{type:'boolean'},length:text,factor:text
}})
const [project]=positionals
if(positionals.length!==1||!project.endsWith('.humanoit')||!v.front||!v.left||!v.lab||!v.out||
   !v.brow&&!v.beard||!!v['web-project']!==!!v['web-url'])
  throw Error('Use PROJECT.humanoit --url LOCAL_EDITOR --front FRONT.png --left LEFT.png --lab LAB_DIR --out NEW_DIR [--brow FIELD_DIR] [--beard FIELD_DIR] [--web-project SOURCE.humanoit --web-url LOCAL_WEB_EDITOR] [--diagnostics] [--measure | --length density --factor SCALE]')
const factor=Number(v.factor??1.8)
const length=v.length&&{mode:v.length,factor,mustache:false}
if(v.length!==undefined&&(v.length!=='density'||!(factor>0&&factor<=2))||
   v.measure&&length||!length&&v.factor!==undefined)
  throw Error('Measure or apply length separately on a saved density pass. Use a multiplier in (0, 2].')
if(existsSync(v.out))throw Error('Use a fresh private output directory.')
const layers=['brow','beard'].filter(k=>v[k])
const references=[await privatePath(v.front),await privatePath(v.left),await privatePath(join(v.lab,'lab.packet'))]
const front=await read(v.front,32e6),fingerprint=sha256(front)
await read(v.left,32e6);await read(references[2],128*1024*1024)
const metadata={}
for(const name of layers){
  const info=JSON.parse(await read(join(v[name],'report.json'),1e6))
  if(info.sourceSha256!==fingerprint||info.width!==front.readUInt32BE(16)||info.height!==front.readUInt32BE(20))
    throw Error('The '+name+' map does not match the approved front PNG.')
  const keys={sourceSha256:fingerprint}
  for(const channel of ['density','confidence']){
    const file=await privatePath(join(v[name],channel+'.png')),data=await read(file,32e6)
    if(data.readUInt32BE(0)!==0x89504e47||data.readUInt32BE(16)!==info.width||data.readUInt32BE(20)!==info.height)
      throw Error('Invalid '+channel+' PNG dimensions.')
    const entry=info.files?.[channel+'.png'],hash=sha256(data)
    if((entry?.sha256??entry)!==hash)throw Error('The '+name+' '+channel+' field differs from its report.')
    references.push(file)
    keys[channel+'Sha256']=hash
  }
  metadata[name]=keys
}

async function bytesOf(handle,key){
  const data=await handle.evaluate(async(o,k)=>{
    const r=new FileReader()
    return new Promise((resolve,reject)=>{
      r.onerror=()=>reject(r.error);r.onload=()=>resolve(r.result.split(',')[1]);r.readAsDataURL(o[k])
    })
  },key)
  return Buffer.from(data,'base64')
}

async function run(browser,url,source,dest,original){
  const origin=loopbackOrigin(url)
  const file=await privatePath(source),bytes=await read(file,256e6)
  const {files,doc}=readBundle(bytes)
  const baseline=(v.measure||length)&&JSON.parse(await read(join(dirname(file),'report.json'),1e6))
  if(baseline){
    if(baseline.candidateSha256!==sha256(bytes)||!isDeepStrictEqual(Object.keys(baseline.metadata).sort(),[...layers].sort())||
       layers.some(name=>Object.entries(metadata[name]).some(([k,h])=>baseline.metadata[name][k]!==h)))
      throw Error('Use the recorded density candidate and its original measurement maps.')
  }
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1450,height:980}})
  try{
    const errors=await isolate(page,origin)
    await page.route(origin+'/hair-study*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><input type=file multiple>'}))
    await page.goto(origin+'/hair-study?qa=1')
    const input=page.locator('input')
    await input.setInputFiles([file,...references])
    const output=await page.evaluateHandle(async options=>{
      const {study}=await import('/scripts/fit/facial-hair/sampling/study.mjs')
      return study(document.querySelector('input'),options)
    },{layers,original,baseline,length})
    const {head,result,patch}=await output.evaluate(({head,result,patch})=>({head,result,patch}))
    if(result.web!==!!original)throw Error('Use the local original editor first and its matching Web editor second.')
    if(v.measure){
      if(errors.length)throw Error('Local editor error '+errors[0])
      await save(join(dest,'roots.json'),await bytesOf(output,'observations'))
      await save(join(dest,'report.json'),JSON.stringify({...result,metadata,sourceSha256:sha256(bytes)},null,2)+'\n')
      return head
    }
    if(length){
      const {lengths,...base}=patch.faceGroomPhoto
      if(Object.keys(patch).length!==1||!isDeepStrictEqual(base,doc.look.faceGroomPhoto)||!lengths)
        throw Error('Length-only pass changed a pre-existing groom field.')
      // Keep the document's original key order even if the editor
      // normalizes the photo grid and lock fields in a different order.
      patch.faceGroomPhoto={...doc.look.faceGroomPhoto,lengths}
    }
    Object.assign(doc.look,patch)
    files['project.json']=strToU8(JSON.stringify(doc))
    const proposal=zipSync(files,{level:1,mtime:new Date(2000,0,1)})
    if(!isDeepStrictEqual(readBundle(proposal).doc,doc))throw Error('Saved project differs from the sampled result.')
    const candidate=join(dest,'candidate.humanoit')
    await input.setInputFiles({name:'study.humanoit',mimeType:'application/octet-stream',buffer:Buffer.from(proposal)})
    const verified=await page.evaluateHandle(async({o,diagnostics})=>{
      const {verify}=await import('/scripts/fit/facial-hair/sampling/study.mjs')
      return verify(document.querySelector('input'),o,diagnostics)
    },{o:output,diagnostics:!!v.diagnostics||!!length})
    const {bindings:reopened,checks}=await verified.evaluate(({bindings,checks})=>({bindings,checks}))
    if(errors.length)throw Error('Local editor error '+errors[0])
    const report={...result,reopened,...checks,length,metadata,sourceSha256:sha256(bytes),candidateSha256:sha256(proposal)}
    if(v.diagnostics||length)await save(join(dest,'roots.json'),await bytesOf(verified,'observations'))
    await save(join(dest,'before.png'),await bytesOf(output,'before'))
    await save(join(dest,'after.png'),await bytesOf(verified,'after'))
    await save(join(dest,'report.json'),JSON.stringify(report,null,2)+'\n')
    await save(candidate,proposal)
    console.log(JSON.stringify({topology:report.topology,reopened,summary:result.summary}))
    return head
  }finally{await page.close()}
}
const browser=await chromium.launch({channel:'chrome'})
try{
  const dest=await prepare(resolve(v.out))
  const original=await run(browser,v.url??process.env.HUMANOIT_URL,project,dest)
  if(v['web-url'])await run(browser,v['web-url'],v['web-project'],await prepare(join(dest,'web')),original)
}finally{await browser.close()}
