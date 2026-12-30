// COMPANION_BROWSER=1 node --test tests/companion/reconnect.test.mjs
// A fresh browser context with an entirely synthetic service and popup.
// No server, user profile, installed Companion or external origin is used.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

async function setup(t,editor='https://editor.test'){
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  page.setDefaultTimeout(12000)
  const session=await page.context().newCDPSession(page)
  const {targetInfo}=await session.send('Target.getTargetInfo')
  const permission=setting=>session.send('Browser.setPermission',{
    permission:{name:'loopback-network'},setting,origin:editor,browserContextId:targetInfo.browserContextId
  })
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',async route=>{
    const {origin,pathname}=new URL(route.request().url())
    if(origin!==editor)return route.abort()
    if(pathname==='/')return route.fulfill({contentType:'text/html',
      body:'<title>Companion test</title><script type="importmap">{"imports":{"fflate":"/fflate.js"}}</script><script src="/icons.js"></script>'})
    const script=body=>route.fulfill({contentType:'text/javascript',body})
    if(pathname==='/fflate.js')return script(await readFile('node_modules/fflate/esm/browser.js'))
    if(pathname==='/icons.js')return script(await readFile('node_modules/lucide/dist/umd/lucide.min.js'))
    if(pathname.endsWith('.css'))return script('')
    if(!/^\/(src|services)\/[\w./-]+\.(m?js|json)$/.test(pathname))return route.abort()
    const body=await readFile('.'+pathname,'utf8')
    if(pathname.endsWith('.json'))return route.fulfill({contentType:'application/json',body})
    return script(body.replace(/import (\{.*\}) from 'lucide'/,'const $1=window.lucide'))
  })
  await page.addInitScript(()=>{
    const approved='a'.repeat(43)
    const requests=()=>JSON.parse(sessionStorage.calls||'[]')
    window.requests=requests
    window.open=()=>{
      window.popups=(window.popups||0)+1
      const popup={document:{body:{}},close(){},location:{replace(url){
        const nonce=new URL(url).searchParams.get('nonce')
        sessionStorage.approval=new URL(url).searchParams.get('remember')||'temporary'
        const data={nonce,type:'humanoit-connected',token:approved}
        window.dispatchEvent(Object.assign(new Event('message'),{source:popup,data,origin:'http://127.0.0.1:5868'}))
      }}}
      return popup
    }
    window.fetch=async(url,{headers,method='GET'}={})=>{
      if(url==='/companion/manifest.json'){
        if(!window.release)return new Response(null,{status:404})
        window.manifests=(window.manifests||0)+1
        return Response.json({protocol:1,downloads:[{platform:'cli',arch:'any',size:100,
          file:'humanoit-companion-cli-'+release.slice(0,16)+'.zip',sha256:release}]})
      }
      const {origin,pathname,searchParams}=new URL(url)
      if(origin!=='http://127.0.0.1:5868')throw Error('Unexpected destination')
      const authorized=headers.get('Authorization')==='Bearer '+approved
      sessionStorage.calls=JSON.stringify([...requests(),{pathname,method,authorized}])
      if(window.mode==='offline')throw Error('Offline')
      if(window.mode==='interrupt-check'&&authorized){
        window.mode='online'
        throw Error('Connection interrupted after approval')
      }
      if(window.mode==='401')return new Response(null,{status:401})
      if(pathname==='/v1/status'){
        const paired=authorized&&window.mode!=='restarted'
        const key=searchParams.get('feature')
        // Prompts have no status of their own, in any version.
        if(key==='motion')return new Response(null,{status:404})
        const capabilities={[key]:{available:true,...window.features?.[key]}}
        return Response.json({service:'humanoit-companion',protocol:1,supportsRemember:window.mode!=='legacy',paired,capabilities:paired?capabilities:{}})
      }
      if(!authorized)throw Error('Unapproved request')
      if(pathname==='/v1/update'){
        if(headers.get('X-Humanoit')!==window.release)throw Error('Unverified release')
        window.features={packages:{updates:'local',release:release.slice(0,16),api:1,security:1},wizard:{api:1},connection:{motion:1}}
        return Response.json({release:release.slice(0,16)})
      }
      if(pathname==='/motion-prompt/status')return Response.json({ready:true,error:null})
      return Response.json({present:['Runtime/epic/form-v1.bin']})
    }
    window.saved=async()=>{
      const db=await new Promise(resolve=>{
        const open=indexedDB.open('humanoit.companion')
        open.onsuccess=()=>resolve(open.result)
      })
      const record=await new Promise(resolve=>{
        const read=db.transaction('access').objectStore('access').get('grant')
        read.onsuccess=()=>resolve(read.result)
      })
      db.close()
      if(!record)return null
      if(record.token||JSON.stringify(localStorage).includes(approved)||JSON.stringify(record).includes(approved))
        throw Error('Unencrypted grant persisted')
      return {extractable:record.key.extractable,encrypted:record.data instanceof ArrayBuffer,expires:record.expires}
    }
  })
  async function load(){
    if(page.url()==='about:blank')await page.goto(editor+'/')
    else await page.reload()
    await page.evaluate(async()=>{
      window.client=(await import('/src/platform/web/companion.js')).companion
      window.files=(await import('/src/platform/web/pack-bridge.js')).nativeFiles
      window.resume=()=>client.ensure('packages',{interactive:false})
      window.install=()=>client.request('packages','/api/humanoit/packages/character/body',{method:'POST'})
    })
  }
  async function pair(remember=true){
    await page.evaluate(()=>{window.result=client.ensure('packages')})
    const dialog=page.getByRole('dialog',{name:'Humanoit Companion'})
    await dialog.getByText('Companion is running').waitFor()
    const checkbox=dialog.getByRole('checkbox',{name:'Remember this connection'})
    assert.ok(await checkbox.isChecked())
    if(!remember)await checkbox.uncheck()
    await dialog.getByRole('button',{name:'Connect',exact:true}).click()
    await dialog.waitFor({state:'detached'})
    assert.equal(await page.evaluate(()=>result),true)
    const permanent=remember&&await page.evaluate(()=>window.mode!=='legacy')
    assert.equal(await page.evaluate(()=>sessionStorage.approval),permanent?'1':'temporary')
  }
  return {page,permission,load,pair,errors}
}

if(process.env.COMPANION_BROWSER==='1')test('workspace ignores different ZIPs and updates only an incompatible capability on demand',async t=>{
  const {page,load,pair,errors}=await setup(t,'http://localhost:5848')
  await load()
  await pair()
  await page.evaluate(()=>{
    window.release='b'.repeat(64)
    window.features={packages:{updates:'local',release:'a'.repeat(16)},wizard:{api:0}}
  })
  await page.evaluate(()=>client.checkNative(new AbortController().signal,['packages']))
  await page.evaluate(()=>files(()=>{}))
  assert.equal(await page.evaluate(()=>window.manifests||0),0)
  assert.equal(await page.evaluate(()=>client.ensure('wizard',{interactive:false})),false)
  assert.equal(await page.evaluate(()=>requests().filter(r=>r.method==='POST').length),0)
  assert.equal(await page.evaluate(()=>client.ensure('wizard')),true)
  assert.equal(await page.evaluate(()=>requests().filter(r=>r.pathname==='/v1/update').length),1)
  assert.equal(await page.evaluate(()=>client.services.packages.release),'b'.repeat(16))
  await page.evaluate(()=>{
    window.release='c'.repeat(64)
    features.packages.security=0
    return client.checkNative(new AbortController().signal,['packages'])
  })
  await page.evaluate(()=>files(()=>{}))
  assert.equal(await page.evaluate(()=>requests().filter(r=>r.pathname==='/v1/update').length),2)
  assert.deepEqual(errors,[])
})

if(process.env.COMPANION_BROWSER==='1')test('wizard jobs recheck Companion after reload without prompting or replaying',async t=>{
  const {page,load,pair,errors}=await setup(t,'http://localhost:5848')
  const ready=()=>page.evaluate(()=>client.ensure('wizard',{interactive:false}))
  const posts=()=>page.evaluate(()=>requests().filter(r=>r.method==='POST'))
  await load()
  assert.equal(await ready(),false)
  await pair()
  assert.equal(await page.evaluate(()=>client.ensure('wizard')),true)
  await load()
  assert.equal(await page.evaluate(()=>client.ensure('mcp',{interactive:false})),true)
  assert.equal(await page.evaluate(()=>client.enabled('wizard')),false)
  assert.equal(await ready(),true)
  assert.deepEqual(await posts(),[])
  assert.ok(await page.evaluate(async()=>(await client.request('wizard','/api/humanoit/wizard/generate',{method:'POST'})).ok))
  await page.evaluate(()=>{window.mode='offline';return client.ensure('mcp',{interactive:false})})
  assert.equal(await page.evaluate(()=>client.enabled('wizard')),false)
  await page.evaluate(()=>{window.mode='online'})
  assert.equal(await ready(),true)
  await load()
  await page.evaluate(()=>{window.mode='401'})
  assert.equal(await ready(),false)
  assert.equal(await page.evaluate(()=>saved()),null)
  assert.equal(await page.evaluate(()=>window.popups||0),0)
  assert.deepEqual(await posts(),[{pathname:'/api/humanoit/wizard/generate',method:'POST',authorized:true}])
  assert.deepEqual(errors,[])
})

if(process.env.COMPANION_BROWSER==='1')test('prompts say where they go, wait for approval and update a Companion that cannot pass them on',async t=>{
  const {page,load,pair,errors}=await setup(t,'http://localhost:5848')
  const ready=()=>page.evaluate(()=>client.ensure('motion',{interactive:false}))
  const posts=()=>page.evaluate(()=>requests().filter(r=>r.method==='POST').map(r=>r.pathname))
  const status=()=>client.request('motion','/motion-prompt/status')
  await load()
  await page.evaluate(()=>{
    window.release='b'.repeat(64)
    window.features={packages:{updates:'local',release:'a'.repeat(16)}}
  })
  // Looking at the panel contacts nothing until someone connects.
  assert.equal(await ready(),false)
  assert.deepEqual(await page.evaluate(()=>requests()),[])
  await page.evaluate(()=>{window.result=client.ensure('motion')})
  const dialog=page.getByRole('dialog',{name:'Humanoit Companion'})
  await dialog.getByText(/passes your prompts to a motion provider that you run on this computer\. They are not sent to a Humanoit server\./).waitFor()
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
  assert.equal(await page.evaluate(()=>result),false)
  await pair()
  assert.equal(await ready(),false)
  await assert.rejects(page.evaluate(status),/Unavailable companion request/)
  assert.equal(await page.evaluate(()=>client.connected),true)
  assert.deepEqual(await posts(),[])
  assert.equal(await page.evaluate(()=>client.ensure('motion')),true)
  assert.deepEqual(await posts(),['/v1/update'])
  assert.ok(await page.evaluate(status))
  await assert.rejects(page.evaluate(()=>client.request('motion','/api/humanoit/keys')),/Unavailable companion request/)
  await load()
  await page.evaluate(()=>{window.features={connection:{motion:1}}})
  assert.equal(await ready(),true)
  assert.equal(await page.evaluate(()=>window.popups||0),0)
  assert.deepEqual(await posts(),['/v1/update'])
  assert.deepEqual(errors,[])
})

if(process.env.COMPANION_BROWSER==='1')test('prompts find their way back when Companion restarts',async t=>{
  const {page,permission,load,pair,errors}=await setup(t)
  const script=(path,body)=>page.route('**/src/'+path,route=>route.fulfill({contentType:'text/javascript',body}))
  await script('platform/host.js','export const web=true')
  await script('motion/external.js','export const readMotion=()=>{}')
  await permission('granted')
  await load()
  await page.evaluate(()=>{window.features={connection:{motion:1}}})
  await pair()
  await page.evaluate(async()=>{
    window.ask=(await import('/src/motion/prompted.js')).promptStatus
  })
  assert.deepEqual(await page.evaluate(()=>ask()),{state:'ready'})
  // The panel asks at every change. The editor finds that Companion stopped,
  // and offers to connect again.
  await page.evaluate(()=>{
    window.states=[]
    window.addEventListener('humanoit-companion-changed',async()=>states.push((await ask()).state))
    window.mode='offline'
    client.checkNative(new AbortController().signal,['connection']).then(()=>client.ensure('connection'))
  })
  const dialog=page.getByRole('dialog',{name:'Humanoit Companion'})
  await dialog.waitFor()
  await page.evaluate(()=>{window.mode='online'})
  await dialog.waitFor({state:'detached'})
  // The dialog was still open when Companion came back. It needs no update.
  assert.deepEqual(await page.evaluate(()=>states),['connect','loading'])
  assert.deepEqual(await page.evaluate(()=>ask()),{state:'ready'})
  assert.deepEqual(errors,[])
})

if(process.env.COMPANION_BROWSER==='1')test('local previews and browsers without device permission queries can still pair',async t=>{
  for(const origin of ['http://localhost:5848','https://editor.test']){
    const {page,load,pair,errors}=await setup(t,origin)
    if(origin.startsWith('https:'))await page.addInitScript(()=>{
      navigator.permissions.query=async()=>{throw new TypeError('Unsupported permission')}
    })
    await load()
    await pair()
    assert.deepEqual(errors,[])
  }
})

if(process.env.COMPANION_BROWSER==='1')test('missed and blocked device access recover before pairing and after reload',async t=>{
  const {page,permission,load,errors}=await setup(t)
  await load()
  // A missed browser prompt must not be followed by a popup or a restart
  // diagnosis. The browser permission and Companion approval are separate.
  const dialog=page.getByRole('dialog',{name:'Humanoit Companion'})
  const guide=dialog.locator('.companion-access')
  await page.evaluate(()=>{window.result=client.ensure('packages',{startup:true})})
  await guide.getByText('Apps on device',{exact:true}).waitFor()
  assert.deepEqual(await page.evaluate(()=>requests()),[])
  await page.evaluate(()=>{window.mode='offline'})
  await guide.getByRole('button',{name:'Request access'}).click()
  await guide.getByText(/No prompt/).waitFor()
  assert.deepEqual(await page.evaluate(()=>requests()),[{pathname:'/v1/status',method:'GET',authorized:false}])
  await permission('denied')
  await guide.getByText(/Access to Companion is blocked/).waitFor()
  await guide.getByRole('button',{name:'Check again'}).click()
  await guide.getByText(/still blocked/).waitFor()
  assert.equal(await page.evaluate(()=>requests().length),1)
  assert.equal(await page.evaluate(()=>window.popups||0),0)
  await page.evaluate(()=>{window.mode='online'})
  await permission('granted')
  await dialog.getByText('Companion is running').waitFor()
  assert.equal(await guide.isVisible(),false)
  await dialog.getByRole('button',{name:'Connect',exact:true}).click()
  assert.equal(await page.evaluate(()=>result),true)
  assert.equal(await page.evaluate(()=>window.popups),1)
  await permission('denied')
  await load()
  const beforePermission=await page.evaluate(()=>requests().length)
  await page.evaluate(()=>{window.result=client.ensure('packages',{startup:true})})
  await guide.getByText(/Access to Companion is blocked/).waitFor()
  assert.equal(await dialog.getByText(/Start Companion again/).isVisible(),false)
  assert.equal(await page.evaluate(()=>requests().length),beforePermission)
  await permission('granted')
  assert.equal(await page.evaluate(()=>result),true)
  assert.equal(await page.evaluate(()=>requests().at(-1).authorized),true)
  assert.equal(await page.evaluate(()=>window.popups||0),0)
  await page.evaluate(()=>client.disconnect())
  assert.deepEqual(errors,[])
})

if(process.env.COMPANION_BROWSER==='1')test('returning from site settings refreshes access even without a permission event',async t=>{
  const {page,load,pair,errors}=await setup(t)
  await page.addInitScript(()=>{
    window.access='granted'
    navigator.permissions.query=async({name})=>{
      if(name!=='loopback-network')throw Error('Unexpected permission')
      return Object.assign(new EventTarget(),{state:window.access})
    }
  })
  await load()
  await pair()
  const banner=page.locator('body > .companion-access')
  await page.evaluate(()=>{
    window.lifetime=new AbortController()
    client.monitor(lifetime.signal)
    window.access='denied'
    window.dispatchEvent(new Event('focus'))
  })
  await banner.waitFor()
  assert.equal(await page.evaluate(()=>client.connected),false)
  await page.evaluate(()=>{
    window.access='granted'
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await banner.waitFor({state:'detached'})
  await page.waitForFunction(()=>client.connected)
  assert.equal(await page.evaluate(()=>window.popups),1)
  await page.evaluate(()=>{lifetime.abort();return client.disconnect()})
  assert.deepEqual(errors,[])
})

if(process.env.COMPANION_BROWSER==='1')test('refresh revalidates an encrypted approval and never replays jobs',async t=>{
  const {page,permission,load,pair,errors}=await setup(t)
  await permission('granted')
  await load()
  assert.equal(await page.evaluate(()=>resume()),false)
  assert.deepEqual(await page.evaluate(()=>requests()),[])
  // A request from an open workspace must still be dismissible.
  const dialog=page.getByRole('dialog',{name:'Humanoit Companion'})
  for(const control of ['Cancel','Close dialog','Escape']){
    await page.evaluate(()=>{window.result=client.ensure('connection')})
    await dialog.getByText('Companion is running').waitFor()
    if(control==='Escape')await page.keyboard.press('Escape')
    else await dialog.getByRole('button',{name:control,exact:true}).click()
    assert.equal(await page.evaluate(()=>result),false)
    await dialog.waitFor({state:'detached'})
  }
  await page.evaluate(()=>{window.mode='interrupt-check'})
  await pair()
  const saved=await page.evaluate(()=>saved())
  assert.equal(saved.extractable,false)
  assert.equal(saved.encrypted,true)
  assert.equal(saved.expires,null)

  await load()
  assert.deepEqual(await page.evaluate(()=>files()),['Runtime/epic/form-v1.bin'])
  assert.deepEqual(await page.evaluate(()=>requests().slice(-3).map(x=>x.authorized)),[true,true,true])
  assert.equal(await page.evaluate(()=>requests().some(x=>x.method==='POST')),false)
  await page.evaluate(()=>client.setRemember(false))
  assert.equal(await page.evaluate(()=>saved()),null)
  assert.equal(await page.evaluate(()=>client.connected),true)
  await page.evaluate(()=>client.setRemember(true))
  assert.equal((await page.evaluate(()=>saved())).expires,saved.expires)

  await page.evaluate(()=>{window.mode='offline'})
  await assert.rejects(page.evaluate(()=>install()),/disconnected/)
  await load()
  assert.equal(await page.evaluate(()=>{window.mode='offline';return resume()}),false)
  assert.deepEqual(await page.evaluate(()=>saved()),saved)
  assert.equal(await page.evaluate(()=>{window.mode='online';return resume()}),true)
  assert.equal(await page.evaluate(()=>requests().filter(x=>x.method==='POST'&&x.pathname.startsWith('/api/')).length),1)

  await load()
  assert.equal(await page.evaluate(()=>{window.mode='restarted';return resume()}),false)
  assert.equal(await page.evaluate(()=>saved()),null)
  await page.evaluate(()=>{window.mode='online'})
  await pair()
  await page.evaluate(()=>{window.mode='401'})
  await assert.rejects(page.evaluate(()=>install()),/disconnected/)
  assert.equal(await page.evaluate(()=>saved()),null)

  await load()
  await pair()
  await page.evaluate(()=>client.disconnect())
  assert.equal(await page.evaluate(()=>saved()),null)
  assert.equal(await page.evaluate(()=>requests().at(-1).pathname),'/v1/disconnect')
  await pair()
  // Changing even the unencrypted expiry metadata must invalidate the grant
  // before the browser contacts the local service.
  const before=await page.evaluate(async()=>{
    const db=await new Promise(resolve=>{
      const open=indexedDB.open('humanoit.companion')
      open.onsuccess=()=>resolve(open.result)
    })
    const tx=db.transaction('access','readwrite')
    const store=tx.objectStore('access'),read=store.get('grant')
    read.onsuccess=()=>store.put({...read.result,expires:Date.now()+60000},'grant')
    await new Promise(resolve=>{tx.oncomplete=resolve})
    db.close()
    return requests().length
  })
  await load()
  assert.equal(await page.evaluate(()=>resume()),false)
  assert.equal(await page.evaluate(()=>saved()),null)
  assert.equal(await page.evaluate(()=>requests().length),before)
  await pair()
  await load()
  assert.equal(await page.evaluate(()=>{
    const then=Date.now()+2*365*24*60*60*1000
    Date.now=()=>then
    return resume()
  }),true)
  assert.deepEqual(await page.evaluate(()=>saved()),saved)
  await load()
  await page.evaluate(()=>{window.mode='offline';window.result=client.ensure('packages')})
  await dialog.getByText('Start Companion again').waitFor()
  const approved=await page.evaluate(()=>requests().filter(x=>!x.authorized).length)
  await page.evaluate(()=>{window.mode='online'})
  await dialog.waitFor({state:'detached'})
  assert.equal(await page.evaluate(()=>result),true)
  assert.equal(await page.evaluate(()=>requests().filter(x=>!x.authorized).length),approved)

  // Exercise the same monitor that runs while the workspace owns the pack.
  await page.evaluate(()=>{
    window.lifetime=new AbortController()
    const schedule=window.setTimeout
    window.setTimeout=(fn,delay,...args)=>schedule(fn,delay===12000?100:delay,...args)
    window.mode='offline'
    client.monitor(lifetime.signal)
  })
  await dialog.getByText('Start Companion again').waitFor()
  await page.evaluate(()=>{window.mode='online'})
  await dialog.waitFor({state:'detached'})
  assert.equal(await page.evaluate(()=>client.connected),true)
  assert.equal(await page.evaluate(()=>requests().filter(x=>!x.authorized).length),approved)
  // No click or job is required to notice revocation in an idle editor.
  const posts=()=>page.evaluate(()=>requests().filter(x=>x.method==='POST'))
  const submitted=await posts()
  const banner=page.locator('body > .companion-access')
  await permission('denied')
  await banner.getByText('Apps on device',{exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>client.connected),false)
  assert.equal(await dialog.isVisible(),false)
  assert.deepEqual(await page.evaluate(()=>saved()),saved)
  await permission('prompt')
  await banner.getByRole('button',{name:'Request access'}).waitFor()
  await permission('granted')
  await banner.waitFor({state:'detached'})
  await page.waitForFunction(()=>client.connected)
  assert.equal(await page.evaluate(()=>requests().filter(x=>!x.authorized).length),approved)
  assert.deepEqual(await posts(),submitted)
  await page.evaluate(()=>{lifetime.abort();return client.disconnect()})
  await load()
  await page.evaluate(()=>{window.mode='legacy'})
  await pair()
  assert.equal(typeof (await page.evaluate(()=>saved())).expires,'number')
  await load()
  assert.equal(await page.evaluate(()=>{
    const then=Date.now()+13*60*60*1000
    Date.now=()=>then
    return resume()
  }),false)
  assert.equal(await page.evaluate(()=>saved()),null)
  await load()
  await pair(false)
  assert.equal(await page.evaluate(()=>saved()),null)
  await load()
  assert.equal(await page.evaluate(()=>requests().at(-1).pathname),'/v1/disconnect')
  assert.equal(await page.evaluate(()=>client.remember),false)
  assert.equal(await page.evaluate(()=>resume()),false)
  assert.deepEqual(errors,[])
})
