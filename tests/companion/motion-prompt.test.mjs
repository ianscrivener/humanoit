// COMPANION_BROWSER=1 node --test tests/companion/motion-prompt.test.mjs
// Isolated browser, synthetic Companion and provider. No model or character.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'

async function setup(t,language='en'){
  const entry=await build({
    stdin:{resolveDir:process.cwd(),contents:`
      export {installCompanion} from './src/platform/companion.js'
      export {promptPanel} from './src/app/prompt-panel.js'
      export {initLocale} from './src/app/i18n/editor-locale.js'
    `},
    define:{'import.meta.env.MODE':'"web"'},external:['*/external.js'],
    format:'esm',bundle:true,write:false,loader:{'.css':'empty'}
  })
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage(),errors=[]
  page.setDefaultTimeout(5000)
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname
    if(path==='/')return route.fulfill({body:'<title>Prompt</title><main></main>',contentType:'text/html'})
    const script=body=>route.fulfill({body,contentType:'text/javascript'})
    if(path==='/panel.js')return script(entry.outputFiles[0].text)
    if(path.endsWith('/external.js'))return script('export const readMotion=()=>({})')
    return route.abort()
  })
  await page.goto('https://editor.test/')
  await page.evaluate(async language=>{
    localStorage.setItem('forma.ui.language',JSON.stringify(language))
    const {installCompanion,promptPanel,initLocale}=await import('/panel.js')
    await initLocale()
    // Do not wait a second and a half for every check.
    const schedule=window.setTimeout
    window.setTimeout=(fn,delay,...args)=>schedule(fn,delay===1500?20:delay,...args)
    const connected=window.connected=new Set()
    window.calls=[]
    window.provider=null
    window.services={}
    installCompanion({
      services,
      enabled:key=>connected.has(key),
      ensure(key,{interactive,report}){
        if(!interactive)return connected.has(key)&&!window.dialog
        if(connected.has(key))return true
        calls.push('connect '+key)
        if(window.busy)report('Companion is busy.')
        if(!window.allow)return false
        connected.add('connection').add(key)
        window.dispatchEvent(new Event('humanoit-companion-changed'))
        return true
      },
      async request(key,url,{method='GET',body=''}={}){
        calls.push(method+' '+url+body)
        await window.answer
        if(!window.provider)return Response.json({error:'The motion provider is not running.'},{status:503})
        return method==='POST'?new Response('glTF'):Response.json(window.provider)
      }
    })
    const main=document.querySelector('main')
    const ctx={tab:'Animation',sub:'Library',motion:{},error:e=>calls.push('error '+e.message),notify:text=>calls.push('note '+text),
      panel(){main.replaceChildren(...ctx.sub==='Library'?[panel()]:[])}}
    const panel=promptPanel(ctx,{add:(_,name)=>name,play:async name=>calls.push('play '+name)})
    window.open=sub=>{ctx.sub=sub;ctx.panel()}
    open('Library')
  },language)
  // Two frames deliver every change of visibility.
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,150)))))
  const calls=()=>page.evaluate(()=>window.calls.splice(0))
  const provide=reply=>page.evaluate(reply=>{window.provider=reply},reply)
  return {page,errors,settle,calls,provide}
}

if(process.env.COMPANION_BROWSER==='1')test('the prompt panel leads from setup to a clip, and through a provider that stopped',async t=>{
  const {page,errors,settle,calls,provide}=await setup(t)
  const button=name=>page.getByRole('button',{name,exact:true}),text=words=>page.getByText(words)
  const field=page.getByRole('textbox',{name:'Prompt'}),status='GET /motion-prompt/status'
  const changed=()=>page.evaluate(()=>window.dispatchEvent(new Event('humanoit-companion-changed')))
  // Answers wait until they are released.
  const hold=async()=>{
    const release=await page.evaluateHandle(()=>{
      let release
      window.answer=new Promise(resolve=>{release=resolve})
      return release
    })
    return ()=>release.evaluate(release=>release())
  }
  const hide=hidden=>page.evaluate(hidden=>{
    Object.defineProperty(document,'hidden',{value:hidden,configurable:true})
    document.dispatchEvent(new Event('visibilitychange'))
  },hidden)
  // Where a prompt goes comes before the connection, and nothing is sent yet.
  await text('Connect Companion so this page can reach the provider.').waitFor()
  await text(/needs a motion provider running on this computer\. Your prompts go to that provider, not to a Humanoit server\./).waitFor()
  assert.match(await page.getByRole('link',{name:'Setup guide'}).getAttribute('href'),/\/docs\/prompted-motion\.md$/)
  assert.equal(await field.isVisible(),false)
  await button('Connect companion').click()
  await settle()
  assert.deepEqual(await calls(),['connect motion'])
  await page.evaluate(()=>{window.allow=true})
  await button('Connect companion').click()
  await text('Start the provider, then check again.').waitFor()
  assert.equal((await calls())[0],'connect motion')
  // It keeps checking while the provider loads, but only in sight.
  await provide({ready:false,error:null})
  await button('Check again').click()
  await text('Waiting for the motion provider.').waitFor()
  await page.waitForFunction(()=>calls.length>3)
  await hide(true)
  await settle()
  await calls()
  await settle()
  assert.deepEqual(await calls(),[])
  await hide(false)
  await page.waitForFunction(()=>calls.length>3)
  // One answer is still on its way when the panel closes.
  let arrive=await hold()
  await settle()
  await page.evaluate(()=>open('Contacts'))
  await settle()
  await calls()
  await arrive()
  await settle()
  assert.deepEqual(await calls(),[])
  await provide({ready:true,error:null})
  await page.evaluate(()=>open('Library'))
  await field.waitFor()
  assert.deepEqual(await calls(),[status])
  await text('Prompts go to the motion provider on this computer. Clips last until you reload the page.').waitFor()
  assert.equal(await button('Make').isDisabled(),true)
  await field.fill('waves')
  // Enter sends the prompt, unless it confirms a word in an input method.
  for(const key of [{isComposing:true},{keyCode:229}])
    await field.evaluate((field,key)=>field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,...key})),key)
  await settle()
  assert.deepEqual(await calls(),[])
  await provide(null)
  await field.press('Enter')
  await text('Start the provider, then check again.').waitFor()
  const make='POST /motion-prompt/motions{"prompt":"waves","seconds":4}'
  assert.deepEqual(await calls(),[make,'error The motion provider is not running.',status])
  await provide({ready:true})
  await button('Check again').click()
  await button('Make').waitFor()
  assert.deepEqual(await calls(),[status])
  // Nothing interrupts a provider that is making a clip, not even the answer
  // to a check from just before.
  arrive=await hold()
  await changed()
  await page.waitForFunction(()=>calls.length)
  const finish=await hold()
  await button('Make').click()
  await button('Making…').waitFor()
  await provide({ready:false})
  await arrive()
  await changed()
  await settle()
  assert.equal(await button('Making…').isVisible(),true)
  await finish()
  await page.waitForFunction(()=>calls.some(call=>call.startsWith('play')))
  assert.deepEqual(await calls(),[status,make,'play waves'])
  assert.equal(await field.inputValue(),'waves')
  // Only a real yes offers Make. An answer that makes no sense is not worth
  // asking for again and again.
  for(const reply of [{},{ready:'false'},{ready:true,error:7}]){
    await provide(reply)
    await page.evaluate(()=>open('Library'))
    await changed()
    await text(/can’t read the motion provider’s answer/).waitFor()
    assert.equal(await field.isVisible(),false)
    await settle()
    await calls()
    await settle()
    assert.deepEqual(await calls(),[])
  }
  assert.deepEqual(errors,[])
})

if(process.env.COMPANION_BROWSER==='1')test('an old Companion is not a dead end',async t=>{
  const {page,errors,calls,provide}=await setup(t)
  await page.evaluate(()=>{
    window.busy=true
    connected.add('connection')
    window.dispatchEvent(new Event('humanoit-companion-changed'))
  })
  const update=page.getByRole('button',{name:'Update Companion',exact:true})
  await update.click()
  await page.waitForFunction(()=>calls.length>1)
  assert.deepEqual(await calls(),['connect motion','note Companion is busy.'])
  // One that runs from a checkout does not update itself.
  await page.evaluate(()=>{
    window.busy=false
    services.packages={updates:'standalone'}
  })
  await update.click()
  await page.waitForFunction(()=>calls.length>1)
  assert.deepEqual(await calls(),['connect motion',
    'error This feature needs a newer Companion. Install the current version to continue.'])
  // A new one is ready while its dialog is still open, and nothing says when
  // that closes.
  await provide({ready:true})
  await page.evaluate(()=>{
    window.dialog=true
    connected.add('motion')
    window.dispatchEvent(new Event('humanoit-companion-changed'))
  })
  await page.getByText('Waiting for the motion provider.').waitFor()
  await page.evaluate(()=>{window.dialog=false})
  await page.getByRole('textbox',{name:'Prompt'}).waitFor()
  assert.deepEqual(errors,[])
})

if(process.env.COMPANION_BROWSER==='1')test('every state of the prompt panel is in Chinese',async t=>{
  const {page,errors,provide}=await setup(t,'zh-CN')
  const show=async(reply,words)=>{
    await provide(reply)
    await page.evaluate(()=>window.dispatchEvent(new Event('humanoit-companion-changed')))
    await page.getByText(words).waitFor()
    for(const line of (await page.locator('.prompt-panel').innerText()).split('\n').filter(Boolean))
      assert.match(line,/\p{Script=Han}/u)
  }
  await show(null,'请连接本地助手')
  await page.evaluate(()=>connected.add('connection'))
  await show(null,'请更新本地助手')
  await page.evaluate(()=>connected.add('motion'))
  await show(null,'请启动该服务')
  await show({ready:false},'正在等待动作生成服务就绪')
  await show({},'无法识别动作生成服务的响应')
  await show({ready:true},'生成的片段会消失')
  await page.getByRole('textbox',{name:'提示词'}).waitFor()
  await page.getByRole('spinbutton',{name:'每个动作的秒数'}).waitFor()
  assert.deepEqual(errors,[])
})
