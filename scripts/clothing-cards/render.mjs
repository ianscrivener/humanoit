// From the repository root, run node scripts/clothing-cards/render.mjs
// with optional product IDs. No running editor, Companion or asset packs.
// Sewn presets also need the local cloth solver from npm run setup:cloth.
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {runBake} from '../../services/cloth-bake.mjs'
import {nativeCapabilities} from '../../companion/native.mjs'

const dir=process.env.CARD_OUTPUT||'public/thumbs/garments'
const bundle=await build({
  entryPoints:[fileURLToPath(new URL('./studio.mjs',import.meta.url))],
  bundle:true,platform:'browser',format:'esm',write:false,
  plugins:[{name:'empty-editor-tables',setup(api){
    api.onLoad({filter:/[\\/]epic[\\/]tables\.js$/},()=>({contents:'export default {textiles:[]}'}))
  }}]
})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--enable-unsafe-swiftshader']})
try{
  const page=await browser.newPage()
  const failures=[]
  // Give the recipes a secure context for UUIDs, with no network access.
  await page.route('**/*',route=>{
    failures.push('Unexpected asset request '+route.request().url())
    return route.abort()
  })
  await page.route('https://studio.test/',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>Studio</title>'}))
  await page.goto('https://studio.test/')
  page.on('pageerror',e=>failures.push(e.message))
  page.on('console',m=>{if(m.type()==='error')failures.push(m.text())})
  await page.addScriptTag({type:'module',content:bundle.outputFiles[0].text})
  await page.waitForFunction(()=>!!window.capture)
  const [all,sewn]=await page.evaluate(()=>[window.all,window.sewn])
  const selection=process.argv.slice(2)
  const ids=selection.length?selection:all
  for(const id of ids)if(!all.includes(id))throw Error('Unexpected product '+id)
  await mkdir(dir,{recursive:true})
  for(const id of ids.filter(id=>sewn.includes(id))){
    const {garment}=await nativeCapabilities('garment')
    if(!garment.backend)throw Error(garment.reason)
    const input=await page.evaluate(id=>JSON.stringify(window.drapeInput(id)),id),lines=[]
    await runBake(input,null,garment.backend,chunk=>lines.push(chunk))
    const {result}=JSON.parse(Buffer.concat(lines).toString().trimEnd().split('\n').at(-1))
    const bytes=new Uint8Array(Buffer.from(result,'base64'))
    await page.evaluate(({id,positions})=>window.setDrape(id,positions),{id,positions:Array.from(new Float32Array(bytes.buffer))})
  }
  for(const id of ids)for(const side of [false,true]){
    const bytes=await page.evaluate(input=>window.capture(input),{id,side})
    if(failures.length)throw Error(failures.join('\n'))
    if(!bytes.startsWith('data:image/webp;base64,'))throw Error('WebP output unavailable')
    const buffer=Buffer.from(bytes.split(',')[1],'base64')
    const file=id+(side?'-side':'')+'.webp'
    await writeFile(join(dir,file),buffer)
    console.log(file,buffer.length)
  }
}finally{await browser.close()}
