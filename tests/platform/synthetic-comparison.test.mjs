import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {frameGate,syntheticPixels} from '../../src/studio/synthetic-comparison.js'

test('synthetic treatment is deterministic and does not mutate original RGBA pixels',()=>{
  const input=new Uint8ClampedArray([10,20,30,255,240,10,80,0])
  assert.deepEqual(syntheticPixels(input,0),input)
  const expected=new Uint8ClampedArray([22,25,30,255,234,16,80,0])
  assert.deepEqual(syntheticPixels(input),expected)
  assert.deepEqual(input,new Uint8ClampedArray([10,20,30,255,240,10,80,0]))
})

test('a viewport revision or close rejects pending results without invalidating a later pass',async()=>{
  const gate=frameGate(),first=gate.begin()
  let complete
  const pending=new Promise(resolve=>complete=resolve).then(()=>gate.current(first))
  gate.invalidate();complete()
  assert.equal(await pending,false)
  const second=gate.begin()
  assert.equal(gate.current(second),true)
  gate.close()
  assert.equal(gate.current(second),false)
  const latest=gate.begin()
  assert.equal(gate.current(second),false)
  assert.equal(gate.current(latest),true)
})

test('editor opts into the comparison and stage owns its lifecycle',async()=>{
  const editor=await readFile(new URL('../../src/app/editor.js',import.meta.url),'utf8')
  const stage=await readFile(new URL('../../src/studio/stage.js',import.meta.url),'utf8')
  const quality=await readFile(new URL('../../src/studio/quality-pipeline.js',import.meta.url),'utf8')
  assert.match(editor,/syntheticComparison:new URL\(location.href\).searchParams.get\('syntheticComparison'\)==='1'/)
  assert.match(stage,/syntheticComparison=false/)
  assert.match(stage,/if\(syntheticComparison\)\{\s*const \{mountSyntheticComparison\}=await import\('\.\/synthetic-comparison\.js'\)/)
  assert.match(stage,/if\(!studioOnly\)comparison\?\.invalidate\(\)/)
  assert.match(stage,/dispose\(\)\{\s*comparison\?\.dispose\(\)/)
  assert.match(quality,/paint\(0\);if\(adaptive\)onPreviewRefresh\?\.\(\)/)
  assert.match(quality,/sample\(\)\s*if\(!still&&!output\)onPreviewRefresh\?\.\(\)/)
})

// Real isolated browser using only a synthetic colored canvas. The feature has
// no network, model, paid provider, character pack or GPU runtime dependency.
if(process.env.SYNTHETIC_COMPARISON_BROWSER==='1')test('browser comparison follows, splits, cancels and releases the exact viewport',async t=>{
  const module=await readFile(new URL('../../src/studio/synthetic-comparison.js',import.meta.url),'utf8')
  const browser=await chromium.launch({...(process.env.SYNTHETIC_COMPARISON_BROWSER_EXECUTABLE?{executablePath:process.env.SYNTHETIC_COMPARISON_BROWSER_EXECUTABLE}:{channel:'chrome'}),headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage(),errors=[],requests=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('request',request=>requests.push(new URL(request.url()).pathname))
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname
    if(path==='/')return route.fulfill({body:'<title>Synthetic viewport</title><div id="host" style="position:relative;width:640px;height:400px"><canvas id="source" width="64" height="40" style="width:640px;height:400px"></canvas></div>',contentType:'text/html'})
    if(path==='/comparison.js')return route.fulfill({body:module,contentType:'text/javascript'})
    return route.abort()
  })
  await page.goto('https://comparison.test/')
  await page.evaluate(async()=>{
    const {mountSyntheticComparison}=await import('/comparison.js')
    window.source=document.getElementById('source')
    window.paint=color=>{const c=source.getContext('2d');c.fillStyle=color;c.fillRect(0,0,source.width,source.height)}
    window.mount=()=>window.comparison=mountSyntheticComparison(document.getElementById('host'),source)
    window.control=id=>document.querySelector('[data-synthetic-comparison]').shadowRoot.getElementById(id)
    window.frame=()=>document.querySelector('[data-synthetic-frame]')
    window.pixel=(canvas,x=0)=>[...canvas.getContext('2d').getImageData(x,0,1,1).data]
    paint('rgb(10,20,30)');mount()
  })
  assert.equal(await page.locator('[data-synthetic-frame]').count(),0)
  assert.equal(await page.evaluate(()=>source.style.opacity),'')
  await page.evaluate(()=>{control('open').click();control('run').click()})
  await page.locator('[data-synthetic-frame]').waitFor()
  assert.deepEqual(await page.evaluate(()=>pixel(source)),[10,20,30,255])
  assert.deepEqual(await page.evaluate(()=>pixel(frame(),63)),[22,25,30,255])
  await page.evaluate(()=>{control('split').value='75';control('split').dispatchEvent(new Event('input'))})
  assert.deepEqual(await page.evaluate(()=>[pixel(frame(),47),pixel(frame(),48)]),[[10,20,30,255],[22,25,30,255]])
  assert.equal(await page.evaluate(()=>getComputedStyle(source).opacity),'0')
  await page.evaluate(()=>{window.previous=frame();paint('rgb(30,40,50)');comparison.invalidate()})
  assert.equal(await page.locator('[data-synthetic-frame]').count(),0)
  assert.deepEqual(await page.evaluate(()=>[previous.width,previous.height]),[0,0])
  assert.equal(await page.evaluate(()=>source.style.opacity),'')
  await page.locator('[data-synthetic-frame]').waitFor()
  assert.deepEqual(await page.evaluate(()=>pixel(frame(),63)),[41,44,50,255])

  // Escape must also stop a minimized comparison between settled frames.
  await page.evaluate(()=>{
    control('hide').click();comparison.invalidate()
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))
  })
  await page.waitForTimeout(220)
  assert.equal(await page.locator('[data-synthetic-frame]').count(),0)
  assert.equal(await page.evaluate(()=>control('follow').checked),false)
  await page.evaluate(()=>control('open').click())

  // Manual pass invalidated before its animation-frame callback cannot publish.
  await page.evaluate(()=>{
    control('follow').checked=false;control('follow').dispatchEvent(new Event('change'))
    control('run').click();comparison.invalidate()
  })
  await page.waitForTimeout(220)
  assert.equal(await page.locator('[data-synthetic-frame]').count(),0)
  await page.evaluate(()=>{control('run').click();control('reset').click()})
  await page.waitForTimeout(50)
  assert.equal(await page.locator('[data-synthetic-frame]').count(),0)
  assert.equal(await page.evaluate(()=>control('report').textContent),'Original viewport')

  await page.evaluate(()=>control('run').click())
  await page.locator('[data-synthetic-frame]').waitFor()
  await page.evaluate(()=>{control('hide').click();dispatchEvent(new Event('pagehide'))})
  assert.equal(await page.locator('[data-synthetic-frame]').count(),0)

  await page.evaluate(()=>{
    control('open').click();control('run').click()
    comparison.dispose();comparison.dispose()
    dispatchEvent(new Event('resize'))
  })
  await page.waitForTimeout(220)
  assert.equal(await page.locator('[data-synthetic-frame]').count(),0)
  assert.equal(await page.locator('[data-synthetic-comparison]').count(),0)
  assert.equal(await page.locator('#source').count(),1)
  assert.deepEqual(await page.evaluate(()=>pixel(source)),[30,40,50,255])
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,['/','/comparison.js'])
})

if(process.env.SYNTHETIC_COMPARISON_BROWSER==='1')test('browser zero strength composites transparency once and narrow controls preserve source pointers',async t=>{
  const module=await readFile(new URL('../../src/studio/synthetic-comparison.js',import.meta.url),'utf8')
  const browser=await chromium.launch({...(process.env.SYNTHETIC_COMPARISON_BROWSER_EXECUTABLE?{executablePath:process.env.SYNTHETIC_COMPARISON_BROWSER_EXECUTABLE}:{channel:'chrome'}),headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:920,height:500},deviceScaleFactor:1})
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname
    if(path==='/')return route.fulfill({body:'<div id="host" style="position:relative;background:#000;width:280px;height:150px"><canvas id="source" width="280" height="150" style="width:280px;height:150px"></canvas></div>',contentType:'text/html'})
    if(path==='/comparison.js')return route.fulfill({body:module,contentType:'text/javascript'})
    return route.abort()
  })
  await page.goto('https://comparison.test/')
  await page.evaluate(async()=>{
    const {mountSyntheticComparison}=await import('/comparison.js')
    window.source=document.getElementById('source')
    window.host=document.getElementById('host')
    const c=source.getContext('2d');c.fillStyle='rgba(255,0,0,0.5)';c.fillRect(0,0,280,150)
    window.pointers=0;source.addEventListener('pointerdown',()=>pointers++)
    window.comparison=mountSyntheticComparison(host,source)
    window.control=id=>document.querySelector('[data-synthetic-comparison]').shadowRoot.getElementById(id)
  })
  async function viewPixels(){
    const bytes=await page.locator('#host').screenshot()
    return page.evaluate(async data=>{
      const bitmap=await createImageBitmap(await (await fetch('data:image/png;base64,'+data)).blob())
      const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height
      const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close()
      return [30,92,93,245].map(x=>[...ctx.getImageData(x,20,1,1).data])
    },bytes.toString('base64'))
  }
  const baseline=await viewPixels()
  assert.deepEqual(baseline,Array.from({length:4},()=>[128,0,0,255]))
  await page.evaluate(()=>{control('strength').value='0';control('open').click();control('run').click();control('hide').click()})
  await page.locator('[data-synthetic-frame]').waitFor()
  assert.deepEqual(await viewPixels(),baseline)
  const bounds=await page.evaluate(()=>{
    const hostBox=host.getBoundingClientRect()
    return ['splitRow','open'].map(id=>{const r=control(id).getBoundingClientRect();return [r.left-hostBox.left,hostBox.right-r.right,r.top-hostBox.top,hostBox.bottom-r.bottom]})
  })
  assert.ok(bounds.flat().every(n=>n>=0),JSON.stringify(bounds))
  await page.evaluate(()=>{control('split').value='0';control('split').dispatchEvent(new Event('input'))})
  assert.deepEqual(await viewPixels(),baseline)
  await page.evaluate(()=>{control('split').value='33';control('split').dispatchEvent(new Event('input'))})
  assert.deepEqual(await viewPixels(),baseline)
  await page.evaluate(()=>{control('split').value='100';control('split').dispatchEvent(new Event('input'))})
  assert.deepEqual(await viewPixels(),baseline)
  await page.evaluate(()=>{control('split').value='50';control('split').dispatchEvent(new Event('input'));control('follow').checked=false;control('follow').dispatchEvent(new Event('change'))})
  assert.equal(await page.evaluate(()=>document.elementFromPoint(host.getBoundingClientRect().left+245,host.getBoundingClientRect().top+20).id),'source')
  await page.locator('#source').click({position:{x:245,y:20}})
  assert.equal(await page.evaluate(()=>pointers),1)
  assert.equal(await page.locator('[data-synthetic-frame]').count(),0)
  assert.equal(await page.evaluate(()=>source.style.opacity),'')
  assert.deepEqual(await viewPixels(),baseline)
  // Explicit styles (including priority) must survive a reset or disposal.
  await page.evaluate(()=>{source.style.setProperty('opacity','.8','important');control('run').click()})
  await page.locator('[data-synthetic-frame]').waitFor()
  assert.equal(await page.evaluate(()=>source.style.opacity),'0')
  await page.evaluate(()=>control('reset').click())
  assert.deepEqual(await page.evaluate(()=>[source.style.opacity,source.style.getPropertyPriority('opacity')]),['0.8','important'])
  await page.evaluate(()=>{control('run').click()})
  await page.locator('[data-synthetic-frame]').waitFor()
  await page.evaluate(()=>{source.width=0;control('run').click()})
  await page.waitForFunction(()=>control('report').textContent.includes('finish loading'))
  assert.equal(await page.locator('[data-synthetic-frame]').count(),0)
  assert.deepEqual(await page.evaluate(()=>[source.style.opacity,source.style.getPropertyPriority('opacity')]),['0.8','important'])
  await page.evaluate(()=>{source.width=280})
  await page.evaluate(()=>{control('run').click()})
  await page.locator('[data-synthetic-frame]').waitFor()
  await page.evaluate(()=>comparison.dispose())
  assert.deepEqual(await page.evaluate(()=>[source.style.opacity,source.style.getPropertyPriority('opacity')]),['0.8','important'])
  assert.equal(await page.locator('[data-synthetic-frame], [data-synthetic-comparison]').count(),0)
})