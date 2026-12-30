// Exercise the compiled web assets using a fresh context with every local
// service and package URL blocked. Keep all inputs synthetic.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {readdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {characterHost} from '../../deploy/character.mjs'
import {featureObjects,webObjects} from '../../services/feature-objects.mjs'
import {once} from 'node:events'
import {localEditor} from '../start-editor.mjs'
const server=process.argv[2]?null:await localEditor()
if(server){
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
}
const port=process.argv[2]||server.address().port
const origin='http://127.0.0.1:'+port
assert.match(String(port),/^\d{1,5}$/)
async function verifyInventory(){
  const index=await fetch(origin+'/character/fitted/manifest.json',{redirect:'error'})
  assert.equal(index.status,200)
  const manifest=await index.json()
  // Run the release server's validation locally with no storage credentials.
  characterHost(manifest,()=>assert.fail('Unexpected storage access'))
  async function check(path,pin){
    const response=await fetch(origin+'/'+path,{redirect:'error'})
    assert.equal(response.status,200,path)
    const data=new Uint8Array(await response.arrayBuffer())
    assert.equal(data.byteLength,pin.bytes,path)
    assert.equal(createHash('sha256').update(data).digest('hex'),pin.sha256,path)
  }
  const entries=Object.values(manifest.files)
  for(const pin of entries)await check('character/fitted/'+pin.sha256,pin)
  for(const [path,pin] of webObjects)await check(path,pin)
  console.log('Verified',entries.length,'character objects and',webObjects.size,'library objects')
}

const chunk=(await readdir('output/web/assets')).find(name=>/^detect-[\w-]+\.js$/.test(name))
assert.ok(chunk,'Build the web editor first.')
const browser=await chromium.launch({channel:'chrome'})
try{
  await verifyInventory()
  const context=await browser.newContext({viewport:{width:1440,height:980},serviceWorkers:'block'})
  const errors=[],features=[],objects=[]
  const lookup=new Map(Object.entries(featureObjects).map(([name,pin])=>['/library/'+pin.sha256,name]))
  let warm=false
  await context.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname
    if(url.origin!==origin||!['GET','HEAD'].includes(req.method())||/^\/(api|epic|head|posing|dna|presets)\//.test(path)){
      errors.push(path)
      return route.abort()
    }
    if(lookup.has(path))features.push(lookup.get(path))
    if(/^\/character\/fitted\/[0-9a-f]{64}$/.test(path))objects.push(path)
    if(warm&&(path.startsWith('/library/')||objects.includes(path)))return route.abort()
    return route.continue()
  })
  for(warm of [false,true]){
    const page=await context.newPage()
    page.setDefaultTimeout(25000)
    page.on('pageerror',err=>{console.log(err.message);errors.push(err.message)})
    page.on('response',res=>{if(res.status()>=400)errors.push(res.status()+' '+res.url())})
    page.on('websocket',ws=>errors.push(ws.url()))
    objects.length=features.length=0
    page.on('console',msg=>{if(msg.text().includes('Using synchronous body measurement fitting'))errors.push(msg.text())})
    if(warm)await page.goto(origin+'/editor?preset=asian&motion=off',{waitUntil:'domcontentloaded'})
    else{
      await page.goto(origin+'/',{waitUntil:'domcontentloaded'})
      await page.getByText('New Project',{exact:true}).first().click()
    }
    await page.waitForFunction(()=>document.documentElement.dataset.ready==='true')
    assert.deepEqual(features,[])
    assert.deepEqual(errors,[])
    if(warm)assert.deepEqual(objects,[])
    else assert.ok(objects.length>=11)
    console.log(warm?'Warm':'Cold','character files fetched',objects.length)
    async function change(tab,label){
      await page.getByText(tab,{exact:true}).first().click()
      const slider=page.locator('input[type="range"][aria-label="'+label+'"]')
      await slider.evaluate(el=>{
        for(let parent=el.parentElement;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true
      })
      const before=Number(await slider.inputValue())
      await slider.scrollIntoViewIfNeeded()
      const bounds=await slider.boundingBox()
      assert.ok(bounds?.width>10,label)
      const x=bounds.x+.6*bounds.width,y=bounds.y+bounds.height/2
      await page.mouse.move(x,y)
      await page.mouse.down()
      await page.mouse.move(x+.1*bounds.width,y,{steps:6})
      await page.mouse.up()
      await page.waitForTimeout(500)
      const after=Number(await slider.inputValue())
      console.log(label,before,after)
      assert.ok(Number.isFinite(after)&&Math.abs(before-after)>.01,label)
    }
    if(!warm){
      await change('Body','Height')
      await change('Body','Muscle definition')
      await change('Face','Proportions Face width')
    }else await page.getByRole('button',{name:'Face',exact:true}).click()
    await page.getByText('Expression',{exact:true}).first().click()
    const tissue=page.getByText('Simulate upper-face tissue',{exact:true})
    await tissue.waitFor()
    assert.deepEqual(features,[])
    await tissue.click()
    await page.getByText(/Furrow, Question and the Brow muscles/).waitFor()
    await page.locator('button[data-id=browFurrow]').first().click()
    await page.locator('button[data-id=browFurrow][aria-pressed=true]').first().waitFor()
    await page.getByRole('button',{name:'Inspect anatomy',exact:true}).click()
    await page.getByRole('dialog',{name:'Upper face simulation'}).waitFor()
    await page.getByRole('button',{name:'Close anatomy'}).click()
    console.log('Tissue and anatomy opened')
    assert.deepEqual(features,warm?[]:['anatomy'])
    for(const face of [true,false]){
      const result=await page.evaluate(async({chunk,face})=>{
        const {detect}=await import('/assets/'+chunk)
        const c=document.createElement('canvas')
        c.width=c.height=256
        c.getContext('2d').fillRect(0,0,256,256)
        return (await detect(c,face)).error
      },{chunk,face})
      assert.equal(result,face?'No clear face':'No clear pose')
      assert.deepEqual(features,warm?[]:face?['anatomy','face']:['anatomy','face','pose'])
    }
    console.log('Both landmark detectors ran. Feature downloads',features.length)
    if(warm){
      await page.getByRole('button',{name:'Body',exact:true}).click()
      await page.getByText('Blend',{exact:true}).first().click()
      const regions=page.getByLabel('Blend region',{exact:true})
      await regions.waitFor()
      const options=await regions.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value))
      assert.ok(options.includes('bicep_l')&&options.includes('bicep_r')&&options.includes('Whole'))
      await page.getByRole('button',{name:'Start blend',exact:true}).click()
      const source=page.getByLabel('Body source 1',{exact:true})
      await source.waitFor()
      assert.equal(await source.inputValue(),'body:athletic')
      const weight=page.locator('input[type="range"][aria-label="Weight 1"]')
      await weight.scrollIntoViewIfNeeded()
      const box=await weight.boundingBox()
      assert.ok(box?.width>10)
      const y=box.y+box.height/2
      await page.mouse.move(box.x+box.width*.25,y)
      await page.mouse.down()
      await page.mouse.move(box.x+box.width*.75,y,{steps:6})
      await page.mouse.up()
      await page.getByRole('button',{name:'Apply blend',exact:true,disabled:false}).waitFor()
      assert.ok(Number(await weight.inputValue())>0)
      await page.getByRole('button',{name:'Cancel blend',exact:true}).click()
      await source.waitFor({state:'detached'})
      console.log('Athletic blend weight and cancel passed')
      await page.getByRole('button',{name:'Pose',exact:true}).click()
      await page.getByText('Rigging',{exact:true}).first().click()
      await page.getByRole('button',{name:'Build rig',exact:true}).click()
      await page.getByText('51 shapes',{exact:true}).waitFor({timeout:90000})
      await page.getByRole('button',{name:'Remove rig',exact:true}).click()
      await page.getByRole('button',{name:'Build rig',exact:true}).waitFor()
      console.log('Blend regions, rig creation and removal passed')
      await page.getByRole('button',{name:'Humanoit menu'}).click()
      await page.getByText('Custom mesh…',{exact:true}).click()
      await page.getByText('Try a sample',{exact:true}).click()
      await page.getByRole('button',{name:'Run fit',exact:true}).click()
      await page.getByRole('button',{name:'Apply fit',exact:true}).click({timeout:90000})
      await page.locator('dialog.custom-window[open]').waitFor({state:'hidden'})
      await page.getByText(/Body and face fitted/).first().waitFor()
      console.log('Custom mesh fit applied')
      assert.deepEqual(objects,[])
      assert.deepEqual(features,[])
    }
    assert.deepEqual(errors,[])
    await page.close()
  }
  // A quarantined chunk fails both preload and dynamic import. The user
  // must be able to retry after the missing file has been restored.
  const missing=await browser.newPage({serviceWorkers:'block'})
  const stage='**/assets/stage-*.js'
  await missing.route(stage,route=>route.fulfill({status:404,body:'Missing'}))
  await missing.goto(origin+'/editor?preset=asian&motion=off',{waitUntil:'domcontentloaded'})
  await missing.locator('#loading [role=status]').filter({hasText:'The editor could not start'}).waitFor()
  await missing.unroute(stage)
  await missing.getByRole('button',{name:'Try again'}).click()
  await missing.waitForFunction(()=>document.documentElement.dataset.ready==='true')
  await missing.close()
  console.log('Missing stage module and recovery passed')
}finally{await browser.close();server?.close()}
