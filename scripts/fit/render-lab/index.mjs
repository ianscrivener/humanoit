import {existsSync} from 'node:fs'
import {open,readFile,realpath,stat,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {parseArgs} from 'node:util'
import {chromium} from 'playwright-core'
import {isolate,loopbackOrigin,prepare} from '../drawing.mjs'

const string={type:'string'},flag={type:'boolean',default:false}
const {values:v,positionals}=parseArgs({allowPositionals:true,options:{
  front:string,left:string,out:string,landmarks:string,replay:string,diagnostics:flag,'fit-camera':flag,
  'geometry-approved':flag,'self-test':flag,'lip-study':flag,'chroma-study':flag,'portrait-shadows':flag
}})
const self=v['self-test']
if(v['lip-study']&&!v.replay)throw Error('Use --lip-study with a fixed --replay REPORT.json')
if(v['chroma-study']&&(!v.replay||v['lip-study']))throw Error('Use --chroma-study with a fixed --replay REPORT.json and no --lip-study')
const inputs=[positionals[0],v.front,v.left]
if(self?positionals.length||Object.keys(v).some(k=>v[k]&&k!=='self-test'):
  positionals.length!==1||!inputs[0]?.endsWith('.humanoit')||!v.front||!v.left||!v.out)
  throw Error('Use PROJECT.humanoit --front FRONT.png --left LEFT.png --out NEW_PRIVATE_DIR [--landmarks FILE] [--fit-camera] [--portrait-shadows] [--geometry-approved] [--diagnostics] [--replay REPORT.json [--lip-study | --chroma-study]], or --self-test')
const origin=loopbackOrigin(process.env.HUMANOIT_URL)
async function privateInput(file,max){
  const path=await realpath(file)
  for(let p=dirname(path);p!==dirname(p);p=dirname(p))
    if(existsSync(join(p,'.git')))throw Error('Keep study inputs outside Git')
  const info=await stat(path)
  if(!info.isFile()||!info.size||info.size>max)throw Error('Invalid private input size')
  return path
}
const landmarks=v.landmarks?JSON.parse(await readFile(await privateInput(v.landmarks,256*1024),'utf8')):{}
if(!landmarks||Array.isArray(landmarks)||typeof landmarks!=='object'||
  Object.keys(landmarks).some(k=>!['front','left'].includes(k)))throw Error('Use front and left landmark arrays')
const files=self?[]:await Promise.all(inputs.map((f,k)=>privateInput(f,k?32e6:256e6)))
if(!self&&existsSync(v.out))throw Error('Choose a fresh private output directory')
let baseline
if(v.replay){
  if(v.landmarks||v['fit-camera']||v['portrait-shadows']||v['geometry-approved'])throw Error('Fixed-light replay uses the original registration and never authorizes skin transfer')
  const path=await privateInput(v.replay,1024*1024)
  baseline=JSON.parse(await readFile(path,'utf8'))
  files.push(await privateInput(join(dirname(path),'lab.packet'),128*1024*1024))
}
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1450,height:980},reducedMotion:'reduce'})
  const errors=await isolate(page,origin)
  page.on('console',m=>{if(m.text().startsWith('lab: '))console.error(m.text().slice(5))})
  await page.goto(origin+'/editor.html?qa=1&preset=asian&motion=off',{waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>window.humanoit?.model&&!window.humanoit.loading,null,{timeout:90000})
  const input=await page.evaluateHandle(()=>{
    const f=document.createElement('input')
    f.type='file';f.multiple=true
    return f
  })
  if(files.length)await input.asElement().setInputFiles(files)
  const output=await page.evaluateHandle(async({input,landmarks,geometryApproved,diagnostics,self,baseline,fitCamera,lipStudy,chromaStudy,portraitShadows})=>{
    const {calibrate,savePacket,loadPacket}=await import('/scripts/fit/render-lab/lab.mjs')
    const ctx=window.humanoit
    let [project,front,side]=input.files
    if(self){
      const {selfTest}=await import('/scripts/fit/render-lab/self-test.mjs')
      return {summary:await selfTest(ctx,{calibrate,savePacket,loadPacket})}
    }
    if(!await ctx.importDocument(project))throw Error('Could not load the private project')
    if(baseline){
      if(chromaStudy){
        const {replayChroma}=await import('/scripts/fit/render-lab/chroma-check.mjs')
        const {report,sheets}=await replayChroma(ctx,{front,side,baseline,packet:input.files[3],diagnostics,
          progress:m=>console.log('lab: '+m)})
        const {baselineParity,daylightParity,summary}=report
        return {report,blobs:sheets,summary:{diagnosticOnly:true,baselineParity,daylightParity,summary}}
      }
      if(lipStudy){
        const {measureLipColor}=await import('/scripts/fit/lip-color/study.mjs')
        const report=await measureLipColor(ctx,{front,side,baseline,packet:input.files[3]})
        return {report,summary:{diagnosticOnly:true,measured:report.measured,validation:report.validation}}
      }
      const {replayNormals}=await import('/scripts/fit/render-lab/replay.mjs')
      const {report,sheets}=await replayNormals(ctx,{front,side,baseline,packet:input.files[3],
        diagnostics,progress:m=>console.log('lab: '+m)})
      const {scores,normal,daylightParity}=report
      return {summary:{diagnosticOnly:true,normal,daylightParity,
        front:scores.front.visible,left:scores.left.visible,mouth:scores.left.mouthCorner},report,blobs:sheets}
    }
    const data=await calibrate(ctx,{front,side,landmarks,fitCamera,portraitShadows,geometryApproved,diagnostics,progress:m=>console.log('lab: '+m)})
    const packet=await savePacket(data)
    const masks={}
    for(const name of ['front','left']){
      const {width,height,exclude,confidence}=data[name]
      const g=new OffscreenCanvas(width,height).getContext('2d')
      for(const field of ['confidence','exclude']){
        const map=new ImageData(width,height)
        for(let i=0;i<width*height;i++){
          const value=field==='exclude'?exclude[i]:exclude[i]?0:confidence[i]
          map.data[4*i]=map.data[4*i+1]=map.data[4*i+2]=value
          map.data[4*i+3]=255
        }
        g.putImageData(map,0,0)
        masks[name+'-'+field+'.png']=await g.canvas.convertToBlob()
      }
    }
    const {ready,gates,coverage}=data.report
    return {summary:{ready,gates,reliable:coverage.map(v=>v.reliable)},report:data.report,
      blobs:{'lab.packet':packet,...masks,...data.sheets}}
  },{input,landmarks,self,baseline,fitCamera:v['fit-camera'],lipStudy:v['lip-study'],chromaStudy:v['chroma-study'],portraitShadows:v['portrait-shadows'],
    diagnostics:v.diagnostics,geometryApproved:v['geometry-approved']})
  if(errors.length)throw Error('Local rendering errors interrupted the lab. Check the QA editor.')
  const {summary,report,lengths}=await output.evaluate(o=>({summary:o.summary,report:o.report,
    lengths:Object.entries(o.blobs??{}).map(([name,blob])=>[name,blob.size])}))
  if(!self){
    const out=await prepare(resolve(v.out))
    for(const [name,size] of lengths){
      if(!/^(?:lab\.packet|control-(?:daylight|calibrated)\.(?:png|jpg)|study-(?:daylight|calibrated|key-left|key-right|profile-top)\.(?:png|jpg)|(?:front|left)-(?:confidence|exclude)\.png)$/.test(name))throw Error('Invalid file name')
      const file=await open(join(out,name),'wx',0o600)
      try{
        for(let offset=0;offset<size;offset+=1024*1024){
          const data=await output.evaluate(async(o,{name,offset})=>{
            const blob=o.blobs[name].slice(offset,offset+1024*1024)
            const reader=new FileReader()
            return new Promise((resolve,reject)=>{
              reader.onerror=()=>reject(reader.error)
              reader.onload=()=>resolve(reader.result.split(',')[1])
              reader.readAsDataURL(blob)
            })
          },{name,offset})
          await file.writeFile(Buffer.from(data,'base64'))
        }
        if((await file.stat()).size!==size)throw Error('Incomplete lab export')
      }finally{await file.close()}
    }
    await writeFile(join(out,'report.json'),JSON.stringify(report,null,2),{mode:0o600,flag:'wx'})
  }
  console.log(JSON.stringify(summary))
}finally{await browser.close()}
