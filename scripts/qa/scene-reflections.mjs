// Synthetic WebGL worker regression: real PMREM, interactive frames,
// pixel equivalence to the synchronous generator, browser-cache reload.
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {chromium} from 'playwright-core'
const server=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:['three']},server:{host:'127.0.0.1',port:0,hmr:false}})
let browser
try{
  await server.listen()
  browser=await chromium.launch({...(process.env.HUMANOIT_BROWSER_PATH?{executablePath:process.env.HUMANOIT_BROWSER_PATH}:{channel:'chrome'}),
    args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  const page=await browser.newPage()
  page.on('pageerror',error=>console.error(error.message))
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/scripts/qa/scene-reflections.html')
  await page.waitForFunction(()=>typeof window.run==='function')
  const result=await page.evaluate(()=>window.run())
  console.log(JSON.stringify(result,null,2))
  assert.ok(result.frames>0)
  assert.equal(result.maxPixelDifference,0)
  assert.equal(result.cacheHit,'disk')
  assert.ok(result.cacheBeforeClear.bytes>0)
  assert.equal(result.cacheAfterClear.bytes,0)
  assert.equal(result.cacheAfterClear.count,0)
  assert.equal(result.afterClear,'generated')
}finally{await browser?.close();await server.close()}
