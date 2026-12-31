import {createServer} from 'vite'
import {chromium} from 'playwright-core'
const server=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:['three']},server:{host:'127.0.0.1',port:0,hmr:false}})
await server.listen()
let browser
try{
  browser=await chromium.launch({...(process.env.HUMANOIT_BROWSER_PATH?{executablePath:process.env.HUMANOIT_BROWSER_PATH}:{channel:'chrome'}),args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  const page=await browser.newPage()
  page.on('pageerror',e=>console.error('PAGE',e))
  page.on('console',m=>{if(m.type()==='error')console.error('CONSOLE',m.text())})
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/scripts/qa/scene-background.html'+(process.argv.includes('--lighting-only')?'?lightingOnly=1':''))
  await page.waitForFunction(()=>!!window.result,{},{timeout:90000})
  const report=await page.evaluate(()=>window.result)
  console.log(JSON.stringify(report,null,2))
  if(!report.ok)process.exitCode=1
}finally{await browser?.close();await server.close()}
