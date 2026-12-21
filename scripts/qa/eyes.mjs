import {studio} from './material-mode.mjs'
import {chromium} from 'playwright-core'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {eyePresets,checkedPair,eyePatterns,eyeLimits,defaultEyes} from '../../src/portrait/creator-eyes.js'
const port=process.env.PORT||5848,out='output/qa/eyes-'+port+'/'
const origin='http://127.0.0.1:'+port+'/editor'
const url=origin+'?preset=asian&tool=Eyes&tab=Style&motion=off&qa=1'
await mkdir(out,{recursive:true})
const b=await chromium.launch({channel:'chrome',headless:true})
const context=await b.newContext({acceptDownloads:true,viewport:{width:1496,height:948}})
const results={errors:[],patterns:[],stock:[],controls:{},times:[]}
const open=async()=>{
 const page=await context.newPage()
 page.setDefaultTimeout(20000)
 page.on('request',r=>{
   if(/\/(?:iris-\d+\.bin|pattern-\d+\.webp|preset-\d+\.webp|sclera\.bin)$/.test(new URL(r.url()).pathname))results.errors.push(r.url())
 })
 page.on('pageerror',e=>{results.errors.push(e.message);console.error(e)})
 page.on('console',m=>{if(m.type()==='error'){results.errors.push(m.text());console.error(m.text().slice(0,300))}})
 return page
}
const p=await open()
const root=p.locator('.creator-eye-panel')
const button=(name,base=root)=>base.getByRole('button',{name,exact:true})
const wait=async(page=p)=>{
 await page.waitForFunction(()=>window.forma?.model&&!forma.loading&&document.documentElement.dataset.ready==='true')
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(r)))
}
const shot=async id=>p.screenshot({path:out+id+'.jpg',quality:94})
const state=async(page=p)=>page.evaluate(()=>forma.s.look.creatorEyes)
const digest=async(page=p)=>page.evaluate(async()=>{
 const hash=async a=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',a))].map(y=>y.toString(16).padStart(2,'0')).join('')
 const x=forma.stage.figure.portrait.group
 return Promise.all(['Left eye','Right eye'].map(name=>hash(x.getObjectByName(name).material.map.image.data)))
})
const tool=async name=>{await button(name,p.getByRole('group',{name:'Eyes tools'})).click();await wait()}
const click=async name=>{await button(name).click();await wait()}
const travel=async forward=>{await button(forward?'Redo (⇧⌘Z)':'Undo (⌘Z)',p).click();await wait()}
const receive=async(fn,key)=>{
 const next=p.waitForEvent('download');await fn()
 const item=await next,file=out+key+item.suggestedFilename()
 await item.saveAs(file);return file
}
const upload=async(page,name,source,file)=>{
 const next=page.waitForEvent('filechooser')
 await button(name,source).click();await (await next).setFiles(file)
 await wait(page)
}
try{
 await p.goto(url);await wait();await studio(p);await root.waitFor()
 await tool('Iris');await click('Creator')
 assert.deepEqual(await state(),checkedPair(defaultEyes))
 await shot('default')
 await tool('Presets')
 for(const [i,preset] of eyePresets.entries()){
   const start=performance.now()
   await button(preset.label).dblclick();await wait()
   assert.deepEqual(await state(),checkedPair(preset))
   results.stock.push((await digest())[0]);results.times.push(+(performance.now()-start).toFixed(1))
   await shot('stock-'+(i+1))
 }
 assert.equal(new Set(results.stock).size,12)
 await tool('Iris')
 await click('Left')
 const reference=(await state()).EyeRight
 const right=(await digest())[1]

 for(const key of eyePatterns){
   await click(key)
   const pair=await state(),ids=await digest()
   assert.deepEqual(pair.EyeRight,reference);assert.equal(ids[1],right)
   assert.equal(pair.EyeLeft.Iris.IrisPattern,key)
   results.patterns.push(ids[0])
 }
 assert.equal(new Set(results.patterns).size,9)
 await shot('left')
 const marker=root.getByLabel('Primary color field')
 const rect=await marker.boundingBox()
 const before=await state()
 await p.mouse.move(rect.x+rect.width*.38,rect.y+rect.height*.5);await p.mouse.down()
 await p.mouse.move(rect.x+rect.width*.77,rect.y+rect.height*.28,{steps:7});await p.mouse.up();await wait()
 const after=await state()
 assert.ok(Math.abs(after.EyeLeft.Iris.PrimaryColorU-.77)<.02)
 assert.deepEqual(after.EyeRight,reference)
 await travel(false);assert.deepEqual(await state(),before)
 await travel(true);assert.deepEqual(await state(),after)
 const fidelity=root.locator('label.toggle').filter({hasText:'Face fidelity'})
 await fidelity.click();await wait()
 assert.equal(await p.evaluate(()=>forma.s.look.faceFidelity),true)
 for(const [group,spec] of Object.entries(eyeLimits))for(const [key,[min,max]] of Object.entries(spec)){
   if(/Color[UV]$/.test(key))continue
   await tool(['Cornea','Sclera'].includes(group)?'Optics':'Iris')
   // Coverage is the footprint of the additional vascular layer.
   // Enable that layer before testing its extent.
   if(key==='VascularityCoverage')await root.locator('[data-control=eye-VascularityIntensity] .track').press('End')
   const slider=root.locator('[data-control="eye-'+key+'"] input[type=range]')
   const initial=(await state()).EyeLeft[group][key]
   await slider.press('Home');await wait()
   const low=(await state()).EyeLeft[group][key],h1=(await digest())[0]
   await slider.press('End');await wait()
   const high=(await state()).EyeLeft[group][key],h2=(await digest())[0]
   results.controls[key]={low,high,distinct:h1!==h2}
   assert.ok(Math.abs(low-min)<1e-6&&Math.abs(high-max)<1e-6,key)
   if(key==='IrisRotation'||key==='Rotation'){
     // Endpoints are a full turn apart. Compare against a quarter turn.
     await slider.evaluate(el=>{
       el.value='.25'
       for(const type of ['input','change'])el.dispatchEvent(new Event(type,{bubbles:true}))
     })
     await wait()
     assert.notEqual(h1,(await digest())[0],key+' same output')
     await travel(false)
   }else assert.notEqual(h1,h2,key+' same output')
   await travel(false)
   if(initial!==low)await travel(false)
 }
 await tool('Optics');await click('Both')
 const asymmetric=await state()
 await root.locator('[data-control=eye-Size] .track').press('Home');await wait()
 const linked=await state()
 assert.deepEqual(linked.EyeLeft.Iris,asymmetric.EyeLeft.Iris)
 assert.deepEqual(linked.EyeRight.Iris,asymmetric.EyeRight.Iris)
 assert.equal(linked.EyeLeft.Cornea.Size,linked.EyeRight.Cornea.Size)
 await travel(false)
 await fidelity.click();await wait()
 assert.equal(await p.evaluate(()=>forma.s.look.faceFidelity),false)
 await tool('Iris');await click('Material')
 assert.equal(await root.locator('[data-control=eye-Dilation] .track').getAttribute('min'),'0.85')
 await tool('Optics');await click('Both')
 await root.locator('[data-control=eye-Size] .track').press('Home');await wait()
 const mirror=await state()
 assert.deepEqual(mirror.EyeLeft,mirror.EyeRight)
 await tool('Iris');await click('Right');await click('Iris003');await click('Frame selected eyes')
 const custom=await state(),customHashes=await digest()
 assert.notDeepEqual(custom.EyeLeft,custom.EyeRight)
 await tool('Presets')
 await root.getByLabel('Eye preset name').fill('Glass test')
 await click('Save eye preset')
 const file=await receive(()=>click('Download eyes'),'')
 assert.deepEqual(JSON.parse(await readFile(file)).eyes,custom)
 await click('Creator defaults');await click('Glass test')
 assert.deepEqual(await state(),custom)
 await click('Creator defaults');await upload(p,'Load eye preset',root,file)
 await p.waitForFunction(()=>forma.s.look.creatorEyes?.EyeRight.Iris.IrisPattern==='Iris003')
 assert.deepEqual(await state(),custom)
 assert.deepEqual(await digest(),customHashes)
 // Exercise the actual project codec in memory without accepting an export
 // agreement or writing character packages to disk.
 const project=await p.evaluate(async()=>{
   const {bundle}=await import('/src/app/storage.js')
   return Array.from(await bundle(forma.snapshot(true)))
 })
 const other=await open()
 await other.goto(url);await wait(other);await studio(other)
 assert.equal(await other.evaluate(bytes=>forma.importDocument(
   new File([new Uint8Array(bytes)],'eyes.humanoit')),project),true)
 await wait(other)
 assert.deepEqual(await state(other),custom)
 assert.deepEqual(await digest(other),customHashes)
 assert.deepEqual(results.errors,[])
 console.log('PASS · 12 pairs, 9 patterns, unilateral paint and mirror, scalar endpoints, undo, JSON, project and texture hashes.')
}catch(e){await shot('failure');throw e}
finally{await writeFile(out+'results.json',JSON.stringify(results,null,2));await b.close()}
