// DOM regression check without private character assets.
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {resolve} from 'node:path'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const server=await createServer({
  configFile:false,
  esbuild:{jsx:'automatic'},
  resolve:{alias:{'@/editor':resolve('src/app/nixie/vfx-editor/editor'),'@/lib':resolve('src/app/nixie/vfx-editor/lib')}},
  optimizeDeps:{noDiscovery:true,include:['react','react-dom','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','lucide-react','clsx','tailwind-merge','three','lucide','fflate']},
  server:{host:'127.0.0.1',port:0,hmr:false},
  plugins:[{name:'panel-fixture',enforce:'pre',resolveId(id){if(id==='virtual:dynamic-version')return '\0qa:dynamic-version'},load(id){
    if(id==='\0qa:dynamic-version')return 'export default "qa"'
    // Only the private character-data modules are stubbed. Local asset
    // storage, HDR decoding, embedded defaults and UI remain real.
    if(id.endsWith('/src/epic/tables.js'))return 'export default {}'
    if(id.endsWith('/src/posing/solver-data.js'))return 'export const drivers=[],twists={},count=0,rows=[],columns=[],basis=[],packed=null,predictor=null'
  },configureServer(server){
    server.middlewares.use('/__panel_test',(_req,res)=>{
      res.setHeader('content-type','text/html')
      res.end('<!doctype html><html><body><main></main></body></html>')
    })
  }}]
})
let browser
try{
  await server.listen()
  browser=await chromium.launch({
    ...(process.env.HUMANOIT_BROWSER_PATH?{executablePath:process.env.HUMANOIT_BROWSER_PATH}:{channel:'chrome'}),
    args:['--no-sandbox','--disable-dev-shm-usage']
  })
  const page=await browser.newPage()
  page.on('pageerror',e=>console.error('PAGE',e))
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/__panel_test')
  // Use the real busy styles in the lightweight panel fixture.
  const editorCss=await readFile(resolve('src/app/editor.css'),'utf8')
  await page.addStyleTag({content:editorCss.split('\n').filter(line=>line.includes('.busy')||
    line.startsWith('[hidden],')||line.startsWith('@keyframes delay')||line.startsWith('@keyframes rotate')).join('\n')+'\n:root{--paper:#332f2b}'})
  await page.evaluate(async()=>{
    const {scenePanel}=await import('/src/app/scene-panel.js')
    const {checkedBackground}=await import('/src/studio/background-settings.js')
    const {rememberBackground,importBackground}=await import('/src/app/background-library.js')
    const {qualitySet}=await import('/src/studio/quality.js')
    const asset={id:'1'.repeat(64),name:'Fixture.exr',format:'exr',size:16,width:8192,height:4096}
    await rememberBackground(asset)
    const other={...asset,id:'2'.repeat(64),name:'Other.exr'}
    await rememberBackground(other)
    const bytes=new Uint8Array([...new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 4\n'),...Array.from({length:8},()=>[128,64,32,129]).flat()])
    const hdr=await importBackground(new File([bytes],'Portable.hdr'),16384)
    const updates=[],lighting=[],observations=[],warm=new Set(),widths=new Map([[asset.id,asset.width],[other.id,other.width],[hdr.id,hdr.width]])
    let cacheBytes=12*1024**2,clearCalls=0
    const cacheListeners=new Set(),cacheState={generating:false,clearing:false,cached:2}
    const layout=document.querySelector('main'),panelHost=document.createElement('div'),busy=document.createElement('div')
    busy.className='busy';busy.hidden=true;layout.replaceChildren(panelHost,busy)
    const reflectionKey=(id,res)=>id+':'+Math.min(widths.get(id)??res,res)
    const ctx={
      loading:false,dom:{root:layout,busy},
      tab:'Style',sub:'Scene',open:new Map(),pickerCleanups:[],
      s:{look:{light:'softbox',keyPower:73,point1Power:2,quality:{...qualitySet(),studio:true},
        sceneBackground:checkedBackground({id:asset.id,mode:'panorama',projection:'grounded',lighting:false},asset)},
        attachments:{sceneBackground:asset},camera:{}},
      stage:{camera:{aspect:1},setOptics(){},model:{},update(model,look){updates.push(structuredClone(look))},background:{
        async prepare(asset){widths.set(asset.id,asset.width)},
        async reflectionCacheUsage(){return {bytes:cacheBytes,limit:512*1024**2,count:cacheState.cached}},
        watchReflectionCache(fn){cacheListeners.add(fn);fn(cacheState);return ()=>cacheListeners.delete(fn)},
        async clearReflections(){clearCalls++;cacheBytes=0;cacheState.cached=0;for(const fn of cacheListeners)fn(cacheState)},
        aliasCalibratedScene(id,asset){widths.set(asset.id,asset.width);for(const key of [...warm])if(key.startsWith(id+':'))warm.add(asset.id+key.slice(id.length))}
      }},
      body:{},view:{stop(){}},motion:{active:false},updateView(){},
      async task(_title,fn){return await fn()},notify(){},watch(fn){fn()},edit(fn,phase,options){
        if(this.loading)throw Error('The indicator must release the loading guard before commit.')
        fn(this.s)
        const bg=this.s.look.sceneBackground
        if(bg?.lighting){
          const res=this.s.look.environmentResolution??1024,key=reflectionKey(bg.id,res)
          observations.push({width:Math.min(widths.get(bg.id)??res,res),cold:!warm.has(key),message:busy.hidden?null:busy.textContent,
            opacity:getComputedStyle(busy).opacity,animation:getComputedStyle(busy).animationName,inert:layout.inert})
          warm.add(key)
        }
        if(options?.panel)mount()
      },error(e){throw e}
    }
    function mount(){
      for(const cleanup of ctx.pickerCleanups.splice(0))cleanup()
      panelHost.replaceChildren(scenePanel(ctx))
    }
    window.fixture={ctx,mount,updates,hdr,lighting,observations,get clearCalls(){return clearCalls},cacheListeners,cacheState}
    mount()
  })
  assert.equal(await page.evaluate(()=>JSON.parse(humanoitSceneTiming.report()).actions.length),0)
  await page.evaluate(()=>humanoitSceneTiming.enable())
  const mode=page.getByRole('group',{name:'Scene lighting'})
  const quality=page.getByLabel('Rendering quality')
  const rig=mode.getByRole('button',{name:'Light rig'})
  const backgrounds=mode.getByRole('button',{name:'Background'})
  assert.equal(await rig.getAttribute('aria-pressed'),'true')
  assert.equal(await quality.inputValue(),'studio')
  assert.equal(await page.evaluate(()=>!!(document.querySelector('.quality-panel').compareDocumentPosition(document.querySelector('.scene-mode-bar'))&Node.DOCUMENT_POSITION_FOLLOWING)),true)
  const cards=page.locator('.mood-grid .mood')
  assert.deepEqual(await cards.allTextContents(),['Nocturne','Daylight','Sienna','Carbon','Softbox'])
  assert.equal(await cards.filter({hasText:'Softbox'}).getAttribute('aria-pressed'),'true')
  assert.deepEqual(await page.locator('details .section-title').allTextContents(),['Close-up lighting','Nail reflections','Point light 1','Point light 2'])
  assert.equal(await page.getByLabel('Key light value').inputValue(),'73')
  assert.equal(await page.locator('.scene-background-panel').count(),0)
  await backgrounds.click()
  await page.waitForFunction(()=>window.fixture.ctx.s.look.light==='none'&&!window.fixture.ctx.dom.root.inert)
  assert.equal(await backgrounds.getAttribute('aria-pressed'),'true')
  assert.equal(await cards.count(),0)
  assert.deepEqual(await page.evaluate(()=>{const l=window.fixture.ctx.s.look;return [l.light,l.sceneRigPreset,l.sceneBackground.lighting,l.keyPower,l.point1Power]}),['none','softbox',true,73,2])
  const root=page.locator('.scene-background-panel')
  const child=root.locator(':scope > details')
  assert.deepEqual(await child.locator(':scope > summary .section-title').allTextContents(),['Lighting','Camera','Character'])
  assert.equal(await root.getByLabel('Panorama projection').inputValue(),'grounded')
  assert.equal(await root.getByLabel('Panorama projection').isVisible(),true)
  assert.deepEqual(await root.locator(':scope > .pad .param-label').allTextContents(),['Photo capture height','Dome radius','Background rotation','Pitch adjustment','Roll adjustment'])
  const labels=async i=>child.nth(i).locator('.param-label').allTextContents()
  assert.deepEqual(await labels(0),['Background brightness','Environment light','Contact shadow'])
  assert.deepEqual(await labels(1),['Field of view'])
  assert.deepEqual(await labels(2),['Placement X','Placement Y','Placement Z (Ground level)'])
  await child.nth(0).locator(':scope > summary').click()
  await page.waitForFunction(()=>window.fixture.ctx.open.get('Style.Scene.scene-background-controls.Lighting')===true)
  const clearCache=child.nth(0).getByRole('button',{name:'Clear reflection cache'})
  const usage=child.nth(0).locator('.reflection-cache-usage')
  await page.waitForFunction(()=>document.querySelector('.reflection-cache-usage')?.textContent==='12 / 512 MiB')
  assert.equal(await clearCache.isVisible(),true)
  await page.evaluate(()=>{const f=window.fixture;f.cacheState.generating=true;for(const fn of f.cacheListeners)fn(f.cacheState)})
  assert.equal(await clearCache.isDisabled(),true)
  await page.evaluate(()=>{const f=window.fixture;f.cacheState.generating=false;for(const fn of f.cacheListeners)fn(f.cacheState)})
  await clearCache.click()
  await page.waitForFunction(()=>document.querySelector('.reflection-cache-usage')?.textContent==='0 / 512 MiB')
  assert.equal(await usage.textContent(),'0 / 512 MiB')
  assert.equal(await page.evaluate(()=>window.fixture.clearCalls),1)
  assert.equal(await page.evaluate(()=>window.fixture.cacheListeners.size),1)
  const lighting=child.nth(0).getByLabel('Lighting resolution')
  assert.deepEqual(await lighting.locator('option').allTextContents(),['1K','2K','4K','8K'])
  assert.equal(await lighting.inputValue(),'1024')
  await lighting.selectOption('2048')
  await page.waitForFunction(()=>window.fixture.ctx.s.look.environmentResolution===2048)
  const first2K=await page.evaluate(()=>window.fixture.observations.at(-1))
  assert.equal(first2K.width,2048)
  assert.equal(first2K.cold,true)
  assert.equal(first2K.inert,false)
  assert.equal(first2K.message,null)
  await lighting.selectOption('1024')
  await page.waitForFunction(()=>window.fixture.ctx.s.look.environmentResolution===1024)
  assert.equal(await page.evaluate(()=>window.fixture.observations.at(-1).message),null)
  await lighting.selectOption('2048')
  await page.waitForFunction(()=>window.fixture.ctx.s.look.environmentResolution===2048)
  assert.equal(await page.evaluate(()=>window.fixture.observations.at(-1).message),null)
  await child.nth(0).getByText('Use environmental lighting',{exact:true}).click()
  assert.equal(await child.nth(0).evaluate(el=>el.open),true)
  assert.deepEqual(await labels(0),['Background brightness','Contact shadow'])
  await child.nth(1).locator(':scope > summary').click()
  const fov=child.nth(1).getByLabel('Field of view value')
  await fov.fill('75')
  await fov.press('Enter')
  assert.equal(await fov.inputValue(),'75.0')
  await child.nth(2).locator(':scope > summary').click()
  const ground=child.nth(2).getByLabel('Placement Z (Ground level) value')
  await ground.fill('0.15')
  await ground.press('Enter')
  assert.equal(await page.evaluate(()=>window.fixture.ctx.s.look.sceneBackground.groundOffsetMeters),.15)
  await rig.click()
  assert.equal(await cards.filter({hasText:'Softbox'}).getAttribute('aria-pressed'),'true')
  assert.equal(await page.getByLabel('Key light value').inputValue(),'73')
  assert.deepEqual(await page.evaluate(()=>{const l=window.fixture.ctx.s.look;return [l.light,l.sceneBackground.lighting,l.sceneBackground.groundOffsetMeters]}),['softbox',false,.15])
  await cards.filter({hasText:'Carbon'}).click()
  await backgrounds.click()
  await page.waitForFunction(()=>window.fixture.ctx.s.look.light==='none'&&!window.fixture.ctx.dom.root.inert)
  assert.equal(await page.evaluate(()=>window.fixture.observations.at(-1).message),null)
  assert.deepEqual(await page.evaluate(()=>{const l=window.fixture.ctx.s.look;return [l.light,l.sceneRigPreset,l.sceneBackground.lighting]}),['none','graphite',true])
  // Loading another panorama in Background mode also enables environment light.
  await root.getByLabel('Scene background').selectOption('2'.repeat(64))
  await page.waitForFunction(()=>window.fixture.ctx.s.look.sceneBackground.id==='2'.repeat(64))
  assert.equal(await page.evaluate(()=>window.fixture.ctx.s.look.sceneBackground.lighting),true)
  const hdrId=await page.evaluate(()=>window.fixture.hdr.id)
  await root.getByLabel('Scene background').selectOption(hdrId)
  await page.waitForFunction(id=>window.fixture.ctx.s.look.sceneBackground.id===id,hdrId)
  const reset=root.getByRole('button',{name:'Reset scene to defaults'})
  assert.equal(await reset.isDisabled(),true)
  const save=root.getByRole('button',{name:'Save to Scene Library'})
  await save.click()
  const modal=page.getByRole('dialog',{name:'Save to Scene Library'})
  await modal.getByLabel('Scene name').fill('Laboratory photo')
  const downloaded=page.waitForEvent('download')
  await modal.getByRole('button',{name:'Save',exact:true}).click()
  assert.equal((await downloaded).suggestedFilename(),'Laboratory photo.hdr')
  await page.waitForFunction(id=>window.fixture.ctx.s.look.sceneBackground.id!==id,hdrId)
  await reset.waitFor()
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Reset scene to defaults'&&!b.disabled))
  assert.equal(await root.getByLabel('Lighting resolution').inputValue(),'2048')
  const brightness=child.nth(0).getByLabel('Background brightness value')
  await brightness.fill('60');await brightness.press('Enter')
  assert.equal(await page.evaluate(()=>window.fixture.ctx.s.look.sceneBackground.brightness),60)
  await reset.click()
  await page.waitForFunction(()=>window.fixture.ctx.s.look.sceneBackground.brightness===100)
  await root.getByLabel('Scene background').selectOption('preset')
  await page.waitForFunction(()=>!window.fixture.ctx.s.look.sceneBackground)
  assert.match(await root.textContent(),/Photos and solid colors keep your studio lights/)
  assert.deepEqual(await child.locator(':scope > summary .section-title').allTextContents(),['Lighting','Camera','Character'])
  await rig.click()
  assert.equal(await cards.filter({hasText:'Carbon'}).getAttribute('aria-pressed'),'true')
  await page.waitForFunction(()=>JSON.parse(humanoitSceneTiming.report()).actions.some(a=>a.action==='Reset/apply scene defaults'))
  const timings=await page.evaluate(()=>JSON.parse(humanoitSceneTiming.report()))
  const actions=timings.actions
  for(const label of ['Switch lighting mode','Select/edit background','Change lighting resolution','Toggle environmental lighting','Reset/apply scene defaults'])
    assert.ok(actions.some(a=>a.action===label&&a.status==='ok'),label)
  assert.ok(actions.some(a=>a.phases.some(p=>p.label==='Editor commit')))
  assert.ok(actions.some(a=>a.phases.some(p=>p.label==='Prepare scene textures')))
  assert.ok(actions.some(a=>Number.isFinite(a.nextAnimationFrameDelayMs)))
  assert.ok(actions.every(a=>a.totalMs>=0&&a.status==='ok'))
  assert.ok(!actions.some(a=>a.phases.some(p=>p.label==='Paint reflection status')))
  const result=await page.evaluate(()=>({observations:window.fixture.observations,hidden:window.fixture.ctx.dom.busy.hidden,
    inert:window.fixture.ctx.dom.root.inert,loading:window.fixture.ctx.loading}))
  assert.ok(result.observations.some(o=>o.cold))
  assert.ok(result.observations.every(o=>!o.inert&&o.message===null))
  assert.equal(result.hidden,true);assert.equal(result.inert,false);assert.equal(result.loading,false)
  console.log('PASS: clear reflection cache control, live usage, pending lockout and listener cleanup.')
  console.log('PASS: cold and warm scene changes commit without acquiring the editor-wide busy lock.')
  await page.evaluate(()=>humanoitSceneTiming.disable())
  console.log('PASS: opt-in browser timing, scene action breakdown, editor commit, cache preparation, next-frame signal and JSON export.')
  console.log('PASS: quality order, native scene selector, five presets and original sections, automatic lighting, preserved values, direct background controls, collapsibles, FOV, placement, lighting resolution, named portable HDR save and reset.')
}finally{await browser?.close();await server.close()}
