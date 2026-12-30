// HAIR_BROWSER=1 node --test tests/hair-studio/mesh-solve.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {extname} from 'node:path'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'

if(process.env.HAIR_BROWSER==='1')for(const isolated of [false,true])test(
  'hair import stays in the editor and can be cancelled and retried, isolated='+isolated,async t=>{
  // Serve only the production worker, solver assets and an in-memory page.
  // Run both the standard web app and isolated local developer configuration.
  const bundle=async options=>(await build({bundle:true,format:'esm',write:false,...options})).outputFiles[0].contents
  const routes=new Map([
    ['/',Buffer.from('<button disabled>Grow</button><script type="module" src="/run.js"></script>')],
    ['/pack-worker.js',await bundle({entryPoints:['src/platform/web/worker.js']})],
    ['/run.js',await bundle({define:{'import.meta.env.BASE_URL':'"/"'},stdin:{resolveDir:process.cwd(),contents:`
      import {example} from './src/hair-studio/example.js'
      import {solve,fitDefaults,fittedGeometry,encodeAsset,decodeAsset} from './src/hair-studio/import.js'
      await navigator.serviceWorker.register('/pack-worker.js',{type:'module'})
      await navigator.serviceWorker.ready
      const mesh=example(),geo=fittedGeometry(mesh,fitDefaults)
      const button=document.querySelector('button')
      button.onclick=()=>{
        window.job=new AbortController()
        window.progress=[]
        window.result=solve(geo,fitDefaults,p=>progress.push(p),job.signal)
          .then(g=>{
            const bytes=encodeAsset({...mesh,...g})
            const saved=decodeAsset(bytes)
            const original=new Uint8Array(bytes),again=new Uint8Array(encodeAsset(saved))
            return {
              guides:saved.guideLockId.length,strands:saved.links.length,labels:saved.renderLockId.length,
              preserved:again.length===original.length&&again.every((x,i)=>x===original[i])
            }
          },e=>e.message)
      }
      button.disabled=false
    `}})]
  ])
  for(const path of (await readFile('services/web-assets.txt','utf8')).split('\n')){
    if(path.startsWith('hair-solver/'))routes.set('/'+path,await readFile('public/'+path))
  }
  const server=createServer((req,res)=>{
    const path=req.url.split('?')[0],body=routes.get(path)
    const type={'.js':'text/javascript','.wasm':'application/wasm'}[extname(path)]||'text/html'
    if(!body)return res.writeHead(404).end()
    if(isolated){
      res.setHeader('Cross-Origin-Opener-Policy','same-origin')
      res.setHeader('Cross-Origin-Embedder-Policy','require-corp')
    }
    res.writeHead(200,{'Content-Type':type}).end(body)
  }).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const errors=[]
  page.context().on('page',()=>errors.push('Unexpected popup'))
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto('http://127.0.0.1:'+server.address().port)
  await page.waitForFunction(()=>navigator.serviceWorker.controller!==null)
  assert.equal(await page.evaluate(()=>crossOriginIsolated),isolated)
  const grow=page.getByRole('button',{name:'Grow'})
  await grow.click()
  await page.waitForFunction(()=>window.progress.length)
  await page.evaluate(()=>window.job.abort())
  assert.equal(await page.evaluate(()=>window.result),'Solve cancelled')
  await grow.click()
  assert.deepEqual(await page.evaluate(()=>window.result),{guides:480,strands:20000,labels:20000,preserved:true})
  assert(await page.evaluate(()=>progress.includes(16)&&progress.includes(96)))
  assert.equal(page.context().pages().length,1)
  assert.deepEqual(errors,[])
})
