// Exercise the actual editor and its separately served character manifest.
// No real Projects directory, previous agreements or saved exports.
import assert from 'node:assert/strict'
import {stat} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const origin=process.argv[2]??'http://127.0.0.1:5848'
assert.ok(origin==='https://humanoit.dev'||/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({locale:'en-US',viewport:{width:1440,height:980},serviceWorkers:'block'})
  page.setDefaultTimeout(60000)
  await page.addInitScript(()=>{
    window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('Projects',{create:true})
  })
  const manifest=page.waitForResponse(origin+'/character/fitted/manifest.json')
  await page.goto(origin+'/editor?preset=asian',{waitUntil:'domcontentloaded'})
  const {revision}=await (await manifest).json()
  console.log(origin,'character revision',revision)
  await page.waitForFunction(()=>document.documentElement.dataset.ready==='true')
  await page.getByRole('button',{name:/^Save project \(/}).click()
  const save=page.getByRole('dialog',{name:'Save project as'})
  assert.match(await save.getByLabel('File name').inputValue(),/^Petite\b/)
  await save.getByRole('button',{name:'Choose Projects folder'}).click()
  await save.getByRole('button',{name:'Save',exact:true}).click()
  await save.waitFor({state:'hidden'})
  await page.getByRole('button',{name:'Export',exact:true}).click()
  const result=Promise.race([
    page.waitForEvent('download'),
    page.locator('dialog.license-dialog[open]').waitFor()
  ])
  await page.getByRole('button',{name:/^Rigged model GLB/}).click()
  const download=await result
  if(!download){
    const prompt=page.locator('dialog.license-dialog[open]')
    const title=await prompt.getAttribute('aria-label')
    await prompt.getByRole('button',{name:'Cancel'}).click()
    assert.fail(`Fresh Petite GLB triggered "${title}". Check the served character manifest (${revision}).`)
  }
  assert.match(download.suggestedFilename(),/\.glb$/i)
  const {size}=await stat(await download.path())
  assert.ok(size>128)
  assert.deepEqual(await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('humanoit.export.'))),[])
  console.log('Fresh Petite saved and exported without agreement',size,'bytes')
}finally{await browser.close()}
