// COMPANION_BROWSER=1 node --test tests/companion/providers.test.mjs
// Isolated browser, synthetic companion. No local files or provider calls.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'

if(process.env.COMPANION_BROWSER==='1')test('provider panels pair on demand and never resubmit an interrupted job',async t=>{
  const entry=await build({
    stdin:{resolveDir:process.cwd(),contents:`
      export {installCompanion} from './src/platform/companion.js'
      export {integrationPages} from './src/app/api-keys.js'
      export {mountProjects} from './src/app/project-catalog.js'
      export {companionPage} from './src/app/settings/companion.js'
      export {createPanel} from './src/hair-studio/create.js'
      export {voiceLibrary} from './src/app/voice-panel.js'
    `},
    define:{'import.meta.env.MODE':'"web"'},external:['*/storage.js','*/rig/local.js'],
    format:'esm',bundle:true,write:false,loader:{'.css':'empty'}
  })
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage(),errors=[]
  page.setDefaultTimeout(5000)
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname
    if(path==='/')return route.fulfill({body:'<title>Companion</title>',contentType:'text/html'})
    if(path==='/providers.js')return route.fulfill({body:entry.outputFiles[0].text,contentType:'text/javascript'})
    if(path.endsWith('/storage.js'))return route.fulfill({body:'export function getAsset(){} export function saveAsset(){}',contentType:'text/javascript'})
    return route.abort()
  })
  await page.goto('https://editor.test/')
  await page.evaluate(async()=>{
    const {installCompanion,integrationPages,createPanel,voiceLibrary,companionPage,mountProjects}=await import('/providers.js')
    const connected=new Set()
    window.calls=[]
    window.hairStatus={concept:true,shape:false}
    mountProjects({projectsName:null,connected:false})
    installCompanion({
      remember:true,
      enabled:key=>connected.has(key),
      get connected(){return connected.has('connection')},
      services:{},
      disconnect(){
        connected.clear()
        window.dispatchEvent(new Event('humanoit-companion-disconnected'))
        window.dispatchEvent(new Event('humanoit-companion-changed'))
      },
      ensure(key,{interactive}){
        if(connected.has(key))return true
        if(!interactive)return false
        calls.push('connect '+key)
        if(!window.allow||key==='voice')return false
        connected.add(key)
        connected.add('connection')
        window.dispatchEvent(new Event('humanoit-companion-changed'))
        return true
      },
      request(key,url,options){
        calls.push(options.method+' '+url)
        if(key==='keys')return Response.json({gemini:true,tripo:false})
        if(key==='hair'&&url.endsWith('/status'))return Response.json(hairStatus)
        if(key==='hair'&&url.endsWith('/safe-setup')){
          window.setupRequest=JSON.parse(options.body)
          hairStatus.safeHairSetup={state:'installing',message:'Downloading models',bytes:25e6,totalBytes:100e6}
          return Response.json(hairStatus)
        }
        throw Error('Lost connection')
      }
    })
    const ctx={s:{attachments:{}},task:(_,run)=>run()}
    const settings=window.settings=integrationPages(()=>{})
    const [gemini,tripo]=settings.pages
    const hair=createPanel(ctx,{},()=>{},new AbortController().signal)
    window.companionSettings=companionPage({draft:{rememberCompanion:true},dirty:()=>false},()=>{})
    const voice=document.createElement('section')
    voiceLibrary(ctx).panel(voice,{stop(){}})
    document.body.append(tripo.content,gemini.content,hair,voice)
    await gemini.load()
    await tripo.load()
  })
  const calls=()=>page.evaluate(()=>window.calls)
  const connect=page.getByRole('button',{name:'Connect companion'})
  assert.deepEqual(await calls(),[])
  const tripo=page.getByLabel('Tripo API key')
  assert.ok(await tripo.isDisabled())
  assert.equal(await tripo.getAttribute('placeholder'),'Connect companion')
  await connect.first().click()
  assert.deepEqual(await calls(),['connect keys'])
  assert.ok(await page.getByLabel('Gemini API key').isDisabled())
  await page.evaluate(()=>window.allow=true)
  await connect.first().click()
  await page.locator('#humanoit-gemini:enabled').waitFor()
  assert.ok(await tripo.isEnabled())
  assert.equal(await tripo.getAttribute('placeholder'),'Paste API key')
  await tripo.fill('synthetic-tripo')
  await page.getByLabel('Gemini API key').fill('synthetic')
  assert.deepEqual(await page.evaluate(()=>settings.pages.find(p=>p.id==='tripo').patch()),{tripo:'synthetic-tripo'})
  await page.evaluate(()=>settings.save())
  assert.equal(await tripo.inputValue(),'')
  assert.equal(await page.getByLabel('Gemini API key').inputValue(),'')
  await page.getByRole('button',{name:'Check services'}).click()
  await page.getByText(/Update Humanoit Companion/).waitFor()
  const expected=['connect keys','connect keys','GET /api/humanoit/keys','POST /api/humanoit/keys','connect hair','GET /api/forma-hair/status']
  assert.deepEqual(await calls(),expected)
  await page.getByLabel('Describe hairstyle').fill('Synthetic example')
  await page.getByRole('button',{name:'Generate 4 options'}).click()
  await page.getByText('Lost connection').waitFor()
  expected.push('POST /api/forma-hair/concept')
  assert.deepEqual(await calls(),expected)
  const file=page.waitForEvent('filechooser')
  await page.getByRole('button',{name:'Upload and bake voice'}).click()
  await (await file).setFiles({name:'cancel.wav',mimeType:'audio/wav',buffer:Buffer.from('invalid audio')})
  await page.waitForFunction(()=>window.calls.includes('connect voice'))
  assert.deepEqual(await calls(),[...expected,'connect voice'])
  await t.test('Companion settings and Hair share setup progress, readiness, and disconnection',async()=>{
    await page.evaluate(async()=>{
      window.calls.length=0
      hairStatus.safeHairSetup={state:'idle',notice:'Test notice',terms:[{name:'Test terms',url:'https://editor.test/terms'}]}
      document.body.append(companionSettings.content)
      await companionSettings.load()
    })
    const settings=page.locator('.mcp-page'),hair=page.locator('.hair-create')
    const setup=scope=>scope.getByRole('button',{name:'Download',exact:true})
    await setup(settings).waitFor()
    assert.equal(await setup(hair).count(),1)
    assert.deepEqual(await calls(),['GET /api/forma-hair/status'])
    assert.equal(await settings.locator('.hair-setup input').count(),0)
    assert.equal(await setup(settings).count(),1)
    await setup(settings).click()
    const progress=page.getByRole('progressbar',{name:'SAFE-Hair installation'})
    await progress.nth(1).waitFor()
    assert.deepEqual(await progress.evaluateAll(bars=>bars.map(el=>el.position)),[.25,.25])
    assert.deepEqual(await page.evaluate(()=>window.setupRequest),{accepted:true})
    await page.evaluate(()=>{
      hairStatus.safeHair=true
      hairStatus.safeHairSetup={state:'ready',backend:'cuda'}
    })
    await settings.getByText('Ready · CUDA').waitFor()
    await hair.getByText('SAFE-Hair is ready on this computer.').waitFor()
    assert.equal(await progress.count(),0)
    assert.equal(await hair.locator('.hair-setup:visible').count(),0)
    assert.deepEqual((await calls()).filter(x=>x.startsWith('POST')),['POST /api/forma-hair/safe-setup'])
    await settings.getByRole('button',{name:'Disconnect'}).click()
    assert.equal(await settings.locator('.hair-setup:visible').count(),0)
    assert.equal(await hair.getByText('SAFE-Hair is ready on this computer.').count(),0)
    await hair.getByRole('button',{name:'Connect companion'}).waitFor()
    await page.evaluate(()=>companionSettings.dispose())
  })
  assert.deepEqual(errors,[])
})
