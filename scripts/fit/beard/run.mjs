import {shadowInputs,verifyShadow,collectHair} from './shadow.mjs'
import {chromium} from 'playwright-core'
import fs from 'node:fs'
import {parseArgs} from 'node:util'
import {resolve,dirname,join,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {homedir} from 'node:os'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {models} from '../../../services/package-catalog.mjs'

const dir=dirname(fileURLToPath(import.meta.url))
const options=Object.fromEntries(['project','photo','mask','weights','face','out','python','url'].map(k=>[k,{type:'string'}]))
const {values:args}=parseArgs({options:{...options,shadow:{type:'boolean'},'grid-only':{type:'boolean'},help:{type:'boolean'}}})
if(args.help||!args.project||!args.photo||!args.out||!!args.mask===!!args.weights){
 console.log('node scripts/fit/beard/run.mjs --project source.humanoit --photo pair.png (--mask mask.png | --weights local.pt) --out NEW_DIR [--shadow] [--grid-only] [--python python3] [--face face.task] [--url http://127.0.0.1:5173]')
 process.exit(args.help?0:1)
}
const url=new URL(args.url??'http://127.0.0.1:5173')
if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('Use a local Humanoit dev server.')
const base=url.origin
const repo=fs.realpathSync(resolve(dir,'../../..'))
function privatePath(path){
 if(path===repo||path.startsWith(repo+sep))throw Error('Keep inputs and output outside the checkout.')
 return path
}
const file=path=>privatePath(fs.realpathSync(path))
const source=file(args.project),input=file(args.photo),detector=file(args.mask??args.weights)
const face=file(args.face??join(homedir(),'Humanoit/PrivateAssets/Packages/face.task'))
if(fs.statSync(face).size!==models.face.bytes||createHash('sha256').update(fs.readFileSync(face)).digest('hex')!==models.face.sha256)
 throw Error('Install Face landmarks in Settings → Integrations → Packages.')
const python=args.python?.includes(sep)?resolve(args.python):args.python??'python3'
const out=resolve(args.out)
privatePath(fs.realpathSync(dirname(out)))
fs.mkdirSync(out,{mode:0o700})
process.chdir(out)
const py=(step,...params)=>execFileSync(python,['-B',join(dir,step+'.py'),...params],{stdio:'inherit'})
fs.copyFileSync(input,'input.png')
fs.copyFileSync(source,'source.humanoit')
if(args.mask)fs.copyFileSync(detector,'votes.png')
else py('segment',detector)
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-timer-throttling']})
const ctx=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block',locale:'en-US'})
await ctx.routeWebSocket('**/*',()=>{})
await ctx.route('**/*',async r=>{
 const req=r.request(),u=new URL(req.url()),p=u.pathname
 if(u.origin!==base||!['GET','HEAD'].includes(req.method()))return r.abort()
 if(p==='/source.humanoit')return r.fulfill({body:fs.readFileSync('source.humanoit')})
 if(p.startsWith('/api/')&&(p.includes('projects')||p.includes('mcp')))return r.fulfill({json:{projects:[],hairstyles:[]}})
 if(p==='/trial.humanoit')return r.fulfill({body:fs.readFileSync('trial.humanoit')})
 return r.continue()
})
const page=await ctx.newPage()
page.on('console',m=>{if(['warning','error'].includes(m.type())&&!m.text().includes('WebSocket'))console.log(m.text().slice(0,210))})
page.on('pageerror',e=>console.log(e.stack?.slice(0,500)))
try{
 await page.goto(base+'/editor.html?qa=1&preset=neutral&motion=off',{waitUntil:'domcontentloaded'})
 await page.waitForFunction(()=>window.humanoit?.stage?.model&&document.documentElement.dataset.ready==='true',null,{timeout:80000})
 await page.evaluate(async()=>{
  window.lab=window.humanoit
  const {readProject}=await import('/src/app/storage.js')
  const {beardCut,beardPatch,retainedStrokes}=await import('/src/portrait/beard-fit.js')
  const {upperLipLoop}=await import('/src/portrait/pigment.js')
  window.upper=upperLipLoop
  window.loadFile=async(name)=>{
   const s=await readProject(new Uint8Array(await (await fetch('/'+name+'.humanoit')).arrayBuffer()),lab.library)
   if(!await lab.replace(s,{}))throw Error("Cannot load")
   return lab.s.name
  }
  await loadFile('source')
  if(lab.s.engine!=='epic'||!lab.body?.head)throw Error('Use a character with a fitted face.')
  const original=lab.s.look
  window.settings={cut:beardCut,budget:256-retainedStrokes(original).length}
  window.useData=changes=>{
   const patch=beardPatch(original,changes,lab.body)
   lab.s.look={...original,...patch}
   lab.draw()
   return patch
  }
  const {captureViews,projectionKey}=await import('/src/automation/controls.js')
  const {photo}=await import('/src/app/photo.js')
  const {plantFacialRoots,rootCoverage}=await import('/src/portrait/facial-roots.js')
  window.plant=(extended=false)=>plantFacialRoots(lab.body,false,extended)
  window.coverage=rootCoverage
  globalThis.snap=(angle,n=1050)=>{
    let result
    captureViews(lab,{angle,width:n,height:n,focus:'head',side:'both'},()=>{
     const canvas=photo(lab)
     const {camera,figure}=lab.stage
     const mat=camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse).multiply(figure.group.matrixWorld)
     result={png:canvas.toDataURL().split(',')[1],key:projectionKey(camera,n,n),matrix:mat.toArray(),eye:camera.position.clone().applyMatrix4(figure.group.matrixWorld.clone().invert()).toArray(),n}
    })
    return result
  }
 })
 const save=async (label,angle,n)=>{
  const {png,...meta}=await page.evaluate(([a,n])=>snap(a,n),[angle,n])
  fs.writeFileSync(label+'-'+angle+'.png',Buffer.from(png,'base64'))
  fs.writeFileSync(label+'-'+angle+'.json',JSON.stringify(meta))
 }
 await new Promise(r=>setTimeout(r,1200))
 for(let a of ['front','left','45']){await save('original',a,1280);console.log('captured',a)}
 fs.writeFileSync('settings.json',JSON.stringify({...await page.evaluate(()=>window.settings),shadow:!!args.shadow}))
 const grab=async name=>{
  fs.writeFileSync(name+'-fibers.json',JSON.stringify(await page.evaluate(()=>{
   const o=lab.stage.figure.group.getObjectByName('Mustache'),f=o?.userData.faceFibers
   if(!f?.roots?.length)throw Error('No mustache fibers. Check alignment and face fidelity settings.')
   return {ids:f.roots.map(r=>r.id),mat:o.matrixWorld.toArray(),points:[...f.points],segments:f.segments}
  })))
 }
 const apply=async (file,name)=>{
  const settings=JSON.parse(fs.readFileSync(file+'.json'))
  fs.writeFileSync('bound.json',JSON.stringify(await page.evaluate(d=>useData(d),settings)))
  await save(name,'front',1280)
  await grab(name)
 }
 // Only hide the headset temporarily for automatic landmark matching.
 await page.evaluate(()=>{
  window.hidden=[]
  lab.stage.figure.group.traverse(o=>{
   if(o.visible&&o.name.includes('headphones')){hidden.push(o);o.visible=false}
  })
  lab.stage.renderer.shadowMap.needsUpdate=true
 })
 for(const v of ['front','left'])await save('clean',v,1280)
 await page.evaluate(()=>{for(const o of hidden)o.visible=true;lab.stage.renderer.shadowMap.needsUpdate=true})
 py('landmarks',face)
 py('measure')
 py('plots')
 py('center')
 const fill=JSON.parse(fs.readFileSync('center.json'))
 const dat=await page.evaluate(center=>{
  const candidates=plant()
  const row=(q,index)=>[q.id,q.j/3,q.k/3,q.l/3,q.u,q.v,index,coverage(q.field,center),q.rank,1-.88*(q.field.zones?.[2]??0)]
  const ids=new Set(candidates.beard.map(q=>q.id))
  const extra=plant(true).beard.filter(q=>!ids.has(q.id)).map(q=>row(q,0))
  return {upper,extra,positions:[...lab.model.positions.slice(0,24049*3)],anchor:[...lab.body.anchor.slice(0,24049*3)],
   triangles:[...lab.body.triangles],roots:['beard','mustache'].flatMap((layer,index)=>
    candidates[layer].filter(q=>coverage(q.field,center)>0)
     .map(q=>row(q,index)))}
 },fill)
 const {extra,...stock}=dat
 fs.writeFileSync('stock.json',JSON.stringify(stock))
 py('project')
 py('fit')
 fs.copyFileSync('data.json','pass.json')
 await apply('pass','pass')
 py('refine','pass','corrected')
 py('contrast','pass','corrected')
 if(args['grid-only'])await apply('corrected','preview')
 else{
   // Keep the flow solver on its original sites. Extend the jaw for the
   // density passes only. The IDs and random thresholds are deterministic.
   stock.roots=stock.roots.concat(extra)
   fs.writeFileSync('stock.json',JSON.stringify(stock))
   py('project')
   for(const stage of ['pilot','profile']){
     py('sites',stage)
     await apply(stage,stage)
     const isFirst=stage==='pilot'
     if(args.shadow){
       await save('preview','front',1280)
       await shadowInputs(page,save)
       py('shadow')
       py('package','source.humanoit','--shadow')
       await page.evaluate(()=>loadFile('trial'))
     }else if(isFirst)await collectHair(page)
     if(isFirst){
       fs.renameSync('hair.json','pilot-hair.json')
       await save('pilot','front',1280)
     }else await save('calibrated','left',1280)
     if(args.shadow){
       await page.evaluate(()=>loadFile('source'))
       fs.unlinkSync('trial.humanoit')
     }
   }
   py('sites','resolved')
   await apply('resolved','preview')
   py('sites','clearance')
   if(fs.existsSync('clearance.json'))await apply('clearance','preview')
 }

 if(args.shadow){
   await shadowInputs(page,save)
   py('shadow')
 }else if(!args['grid-only'])await collectHair(page)
 py('package','source.humanoit',...(args.shadow?['--shadow']:[]))
 await page.evaluate(async()=>{await loadFile('source');return loadFile('trial')})
 await new Promise(r=>setTimeout(r,900))
 for(const v of ['front','left','45'])await save('recheck',v,1280)
 await grab('recheck')
 py('lipmeasure','recheck')
 if(args.shadow)await verifyShadow(page)
 if(!args['grid-only']){
   const metrics=JSON.parse(fs.readFileSync('recheck-metrics.json'))
   if(metrics.upper_lip_tip_crossings||metrics.roots_on_lip)throw Error('Lip intrusions after fitting. Check alignment.')
   await collectHair(page,'reopened-hair.json')
   py('review')
 }
 console.log('Review',join(out,'trial.humanoit'))
}catch(e){console.log(e);process.exitCode=1}finally{await browser.close()}
