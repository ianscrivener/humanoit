// Exercise the MCP proposal/apply handlers and Wizard cameras on a detached project.
import {chromium} from 'playwright-core'
import {existsSync,createReadStream} from 'node:fs'
import {createHash} from 'node:crypto'
import {mkdir,realpath,stat,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'

const [url,project,front,side,design,out,...extra]=process.argv.slice(2)
const masks=extra.length===1&&extra[0]==='--masks'
if(!out||(extra.length&&!masks)||!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(url)||!project.endsWith('.humanoit'))
  throw Error('Usage: node scripts/fit/review-guides.mjs LOCAL_DEV_URL PROJECT.humanoit FRONT.png PROFILE.png DESIGN.json|STYLE.hair|- NEW_PRIVATE_DIR [--masks]')
for(let d=await realpath(dirname(out));d!==dirname(d);d=dirname(d))
  if(existsSync(join(d,'.git')))throw Error('Choose a private directory outside Git.')
const files=[project,front,side]
if(design!=='-')files.push(design)
for(const [i,file] of files.entries())if((await stat(file)).size>[256e6,32e6,32e6,design.endsWith('.hair')?32e6:1e6][i])throw Error('Oversized input.')
// The original project is also the source revision for the editor's outfit.
// Stream it so a large wardrobe never has to be copied into a JSON record.
const source=await stat(project)
const hash=createHash('sha256')
for await(const chunk of createReadStream(project))hash.update(chunk)
const projectRevision=hash.digest('hex')
await mkdir(out,{mode:0o700})
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1450,height:980},reducedMotion:'reduce'})
  page.on('pageerror',e=>console.error(e.message))
  await page.goto(url+'/editor.html?qa=1&preset=asian&motion=off')
  await page.waitForFunction(()=>window.humanoit&&!humanoit.loading)
  const input=await page.evaluateHandle(()=>{
    const el=document.createElement('input')
    el.type='file'
    el.multiple=true
    return el
  })
  await input.asElement().setInputFiles(files)
  const result=await page.evaluate(async ({el,masks})=>{
    const [project,front,side,design]=el.files
    const {runEditorCommand}=await import('/src/automation/editor.js')
    const {comparisonSheet}=await import('/src/wizard/comparison.js')
    const {captureBranch}=await import('/src/automation/review-capture.js')
    const {reviewGuides}=await import('/src/automation/review-guides.js')
    const ctx=window.humanoit
    if(!await ctx.importDocument(project))throw Error('Could not open the bundled project.')
    const options={progress(){},guard(){},signal:new AbortController().signal,capture:true,files:true}
    const call=(name,args)=>runEditorCommand(ctx,'control','humanoit_'+name,args,options)
    if(design?.name.endsWith('.hair')){
      const {readHairFile,setHairStyle}=await import('/src/hair-studio/library.js')
      const state=ctx.snapshot()
      setHairStyle(state,await readHairFile(design))
      state.look.head=ctx.s.look.head
      if(!await ctx.task('Reopening strands…',()=>ctx.replace(state,{fit:false,keep:true,id:ctx.saveId})))
        throw Error('Could not reopen the hairstyle.')
    }else if(design){
      const plan=await call('design_hair',{design:JSON.parse(await design.text())})
      const applied=await call('apply_hair_design',{proposal:plan.proposal})
      // A hat can hide the editor groom. The isolated review removes it.
      if(!applied.visible&&(!ctx.s.look.head||ctx.s.look.head==='none'))throw Error('Applied groom is hidden.')
    }
    let samples
    const {look}=ctx.s
    if(design||masks||look.hair==='studio'&&look.groom?.strandOnly&&look.groom.lockGroups?.length)
      options.inspectHair=view=>{samples=reviewGuides(view,ctx,masks)}
    const result=await captureBranch(ctx,'hair',options)
    if(options.inspectHair&&!samples)throw Error('The local editor did not collect isolated hair guides.')
    const sheet=await comparisonSheet({nodeId:'hair',reference:{front,side},result})
    async function encode(blob){
      const reader=new FileReader()
      const done=new Promise((resolve,reject)=>{reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject})
      reader.readAsDataURL(blob)
      return done
    }
    const images={
      ['comparison.'+(sheet.type==='image/png'?'png':'jpg')]:await encode(sheet),
      'front.png':await encode(result.front),'profile.png':await encode(result.side)}
    for(const [angle,{mask,width,height}] of Object.entries(samples?.images??{})){
      const canvas=new OffscreenCanvas(width,height)
      const graphics=canvas.getContext('2d'),image=graphics.createImageData(width,height)
      for(let i=0;i<mask.length;i++){
        const j=4*i
        image.data[j]=image.data[j+1]=image.data[j+2]=mask[i]
        image.data[j+3]=255
      }
      graphics.putImageData(image,0,0)
      images[angle+'-mask.png']=await encode(await canvas.convertToBlob({type:'image/png'}))
    }
    return {...await samples?.revisions,project:ctx.s.name,images}
  },{el:input,masks})
  const current=await stat(project)
  if(current.ino!==source.ino||current.mtimeMs!==source.mtimeMs||current.size!==source.size)
    throw Error('The project file changed during review. Capture again.')
  for(const [file,data] of Object.entries(result.images))
    await writeFile(join(out,file),Buffer.from(data,'base64'),{flag:'wx',mode:0o600})
  for(const [name,measurement] of [['settled',result.isolated],['dressed',result.dressed]]){
    if(!measurement)continue
    measurement.revisions.project=projectRevision
    await writeFile(join(out,name+'.json'),JSON.stringify(measurement),{flag:'wx',mode:0o600})
  }
  console.log('Captured',result.project,result.isolated?.locks.length??'original','in',out)
}finally{await browser.close()}
