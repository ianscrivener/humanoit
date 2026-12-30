// End-to-end UI registration test. Set SCAN to a local GLB to exercise the
// dense-mesh reader. It never uploads user geometry or stores it in a fixture.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtemp,readFile,writeFile} from 'node:fs/promises'
const port=process.env.PORT||'5848',scan=process.env.SCAN,face=process.env.FACE!=='0'
const url='http://127.0.0.1:'+port+'/editor?qa=1&motion=off&preset=asian'
const out=await mkdtemp(join(tmpdir(),'humanoit-custom-'))+'/'
console.log('Private fit checks',out)
const result={errors:[],face}
const browser=await chromium.launch({channel:'chrome',headless:true})
const open=async()=>{
  const p=await browser.newPage({viewport:{width:1460,height:948},acceptDownloads:true})
  p.setDefaultTimeout(45000)
  p.on('pageerror',e=>{console.error(e);result.errors.push(e.message)})
  p.on('console',m=>{if(m.type()==='error'){console.error(m.text());result.errors.push(m.text())}})
  p.on('response',r=>{if(r.status()>=400)console.log('response',r.status(),r.url())})
  return p
}
const page=await open()
const btn=(name,p=page)=>p.getByRole('button',{name,exact:true})
const click=name=>btn(name).click()
const dialog=page.locator('.custom-window')
const wait=async(p=page)=>p.waitForFunction(()=>window.forma&&!forma.loading&&document.documentElement.dataset.ready==='true')
const status=()=>page.locator('.scan-status').innerText()
const shot=id=>page.screenshot({path:out+id+'.jpg',quality:88})
const toggle=label=>dialog.locator('label.toggle').filter({hasText:label}).locator('.tlabel').click()
const state=async(p=page)=>p.evaluate(async()=>{
  const {s,model:m}=forma
  const hash=async a=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',a))].map(x=>x.toString(16).padStart(2,'0')).join('')
  return {face:s.head.preset,template:s.head.templateFit?.length,body:s.attachments.body?.id,stature:m.stature,
    pose:s.pose,clothing:s.look.clothing,geometry:await hash(m.restPositions),joints:await hash(m.restJoints),
    surface:await hash(m.restPositions.subarray(3*24049)),bodyDelta:s.bodyDelta}
})
async function upload(p,name,path){
  const chosen=p.waitForEvent('filechooser')
  await btn(name,p).click()
  await (await chosen).setFiles(path)
}
async function output(fn){
  const pending=page.waitForEvent('download')
  await fn();const d=await pending;const f=out+d.suggestedFilename();await d.saveAs(f);return f
}
async function settled(){
  await page.waitForFunction(()=>document.querySelector('.custom-window')?.getAttribute('aria-busy')!=='true')
  if(await dialog.count()&&await page.locator('.scan-status.issue').count())throw Error(await status())
}
try{
  await page.goto(url);await wait()
  if(!await page.getByLabel('Show clothing',{exact:true}).isChecked())await page.locator('.show-clothes .tlabel').click()
  const initial=result.initial=await state()
  await click('Presets')
  await click('Conform mesh');await click('Different topology? Open custom mesh')
  if(scan)await upload(page,'Choose OBJ or GLB',scan)
  else await click('Try a sample')
  await dialog.waitFor()
  await dialog.locator('.scan-num[aria-label="Target height in cm"]').waitFor()
  await settled()
  const height=dialog.getByLabel('Target height in cm')
  if(scan){await height.fill('154');await height.press('Enter')}
  if(!face)await toggle('Fit the face')
  await shot('input')
  console.log('input',await dialog.locator('.scan-card').first().innerText())
  await click('Run fit');await settled()
  console.log(await status())
  await page.waitForFunction(()=>!document.querySelector('.scan-modes [data-id="error"]').disabled)
  await click('Distance');await page.waitForTimeout(180);await shot('distance')
  const path=await output(()=>click('Download fit report'))
  const metrics=JSON.parse(await readFile(path,'utf8')),d=metrics.diagnostics
  console.log('RMS',d.initial.rmsMm,d.fit.rmsMm,d.reconstructed.rmsMm,'face',d.face)
  assert.equal(d.faceSolved,face);assert.ok(d.reconstructed.rmsMm<d.initial.rmsMm)
  assert.ok(metrics.distances?.count===54412)
  result.metrics=metrics
  assert.ok(metrics.distances.reverseGaps.samples<=8192&&metrics.distances.reverseGaps.samples>0)
  const slider=dialog.getByLabel('Body delta',{exact:true})
  await slider.press('Home')
  for(const direction of ['fit → scan','scan → fit']){
    await click('Frame largest '+direction+' gap')
    await page.waitForFunction(()=>document.querySelector('.scan-tag').textContent.includes('Checking 100% · Apply 0%'))
    assert.equal(await slider.inputValue(),'0')
  }
  await slider.press('End')
  if(!scan){
    await btn('Points',dialog).click()
    const index=Number(await dialog.getByLabel('Template landmark').inputValue())
    await upload(page,'Load points',{name:'sample.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({unit:'cm',keypoints:[{index,position:[1,2,3]}]}))})
    await dialog.getByLabel('X point in cm').waitFor()
    await btn('Review',dialog).click()
    assert.ok(await btn('Download fit report',dialog).isDisabled())
    await btn('Input',dialog).click()
    const initialHeight=Number(await height.inputValue())
    await height.fill('3');await height.press('Enter')
    await page.locator('.scan-status.issue').waitFor()
    await height.fill('120');await height.press('Enter')
    await btn('Points',dialog).click()
    assert.ok(Math.abs(Number(await dialog.getByLabel('X point in cm').inputValue())-120/initialHeight)<.0001)
    await click('Clear all')
    await btn('Input',dialog).click();await click('Use file height')
    await click('Run fit');await settled()
    await page.waitForFunction(()=>!document.querySelector('.scan-modes [data-id="error"]').disabled)
    assert.ok(await btn('Download fit report',dialog).isEnabled())
  }
  assert.equal(await dialog.getByRole('button',{name:/export.*dna/i}).count(),0)
  await btn('Neutral',dialog).click();await page.waitForTimeout(180);await shot('neutral')
  await click('Apply fit');await settled();await wait()
  assert.equal(await dialog.count(),0)
  const after=result.after=await state()
  console.log('applied',after)
  assert.ok(after.body);assert.notEqual(after.geometry,initial.geometry);assert.equal(after.pose,initial.pose);assert.equal(after.clothing,true)
  if(face){assert.ok(after.face.startsWith('dna:'));assert.equal(after.template,22)}
  else assert.equal(after.face,initial.face)
  await shot('applied')
  await click('Undo (⌘Z)');await wait();assert.deepEqual(await state(),initial)
  await click('Redo (⇧⌘Z)');await wait();assert.deepEqual(await state(),after)
  // A native scan writes an editable state. A legacy DNA fit still needs
  // its notice. Never accept an agreement in a browser test.
  const fitted=await page.evaluate(()=>forma.runtime.root.fittedControls===true&&forma.s.attachments.body?.format==='creator-body')
  await click('Export')
  const file=fitted?page.waitForEvent('download'):null
  await page.getByRole('button',{name:/Editable project/}).click()
  if(fitted){
    const project=await file
    assert.match(project.suggestedFilename(),/\.humanoit$/)
    await project.delete()
    assert.equal(await page.locator('dialog.license-dialog').count(),0)
  }else await btn('Cancel',page.locator('.license-dialog')).click()
  await wait()
  await page.evaluate(()=>forma.save(true))
  await page.goto(url.replace('&preset=asian',''));await wait()
  result.reopened=await state()
  assert.deepEqual(result.reopened,after)
  assert.deepEqual(result.errors,[])
  console.log('PASS · apply, undo, redo, local save and reopen · '+out)
}catch(e){
  await shot('failure')
  if(await page.locator('.scan-status').count())console.error(await status());throw e
}finally{
  await writeFile(out+'report.json',JSON.stringify(result,null,2))
  await browser.close()
}
