import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {notices,sameNotice} from '../../scripts/licenses.mjs'

const read=file=>readFileSync(new URL('../../'+file,import.meta.url),'utf8')
test('notice checks allow CRLF but still detect changed text',()=>{
  assert.ok(sameNotice('author\r\nterms\r\n','author\nterms\n'))
  assert.ok(!sameNotice('author\r\n','author\nterms\n'))
})

test('generated notices match installed runtime packages and scoped license',()=>{
  for(const [file,expected] of Object.entries(notices())){
    assert.ok(sameNotice(read('public/licenses/'+file),expected),file+' is stale. Run npm run licenses:generate.')
  }
  const deps=read('public/licenses/Dependencies.txt')
  for(const pkg of Object.keys(JSON.parse(read('package.json')).dependencies)){
    assert.ok(deps.includes('\n'+pkg+' '),pkg)
  }
})

test('AnyHair notices identify the actual shipped loaders, worker and WASM builds',()=>{
  const notice=read('public/licenses/Native-Web.txt')
  const solver=read('public/hair-solver/NOTICE.txt')
  const revision=solver.match(/any-hair\/tree\/([0-9a-f]{40})\/web\/public\/wasm/)[1]
  assert.ok(notice.includes('any-hair/tree/'+revision))
  const paths=read('services/web-assets.txt').split(/\r?\n/).filter(p=>p.startsWith('hair-solver/')&&/\.(js|wasm)$/.test(p))
  assert.equal(paths.length,5)
  for(const path of paths){
    const url=new URL('../../public/'+path,import.meta.url)
    const bytes=path.endsWith('.js')?readFileSync(url,'utf8').replaceAll('\r\n','\n'):readFileSync(url)
    const digest=createHash('sha256').update(bytes).digest('hex')
    assert.ok(notice.includes(digest+'  '+path),path+' differs from Native-Web.txt')
  }
})

test('Editor notices link to local credits and distinguish separately installed assets',()=>{
  for(const file of ['README.md','LICENSES.md','LICENSE','src/app/about.js','src/app/character-setup.js','src/epic/export-terms.js','vite.config.js','public/licenses/index.html']){
    assert.doesNotMatch(read(file),/fork of (?:the )?Unreal/i,file)
  }
  for(const file of ['index.html','editor.html','body-preview.html','lab.html','face-lab.html']){
    assert.doesNotMatch(read(file),/license-strip|startup-credit/)
  }
  for(const file of ['src/app/dialogs.js','src/app/nixie/project-dialogs.js']){
    assert.match(read(file),/About Humanoit.*showAbout/)
  }
  assert.match(read('src/app/about.js'),/licenses\/index\.html/)
  const credits=read('public/licenses/index.html')
  for(const [,href] of credits.matchAll(/href="([^"]+)"/g)){
    if(href.startsWith('#'))assert.ok(credits.includes('id="'+href.slice(1)+'"'),href)
    else if(!href.startsWith('https://'))assert.ok(read('public/licenses/'+href).length>0,href)
  }
  assert.ok(credits.includes('href="NixieFX.txt"'))
  const nixie=read('public/licenses/NixieFX.txt')
  assert.ok(nixie.includes('src/app/nixie/') && nixie.includes('MIT License'))
  assert.ok(nixie.endsWith(read('LICENSE').slice(read('LICENSE').indexOf('Permission is hereby granted'))))
  assert.match(credits,/Epic Games, Inc./)
  assert.match(credits,/disclaim\s+all representations, warranties, conditions and liabilities/)
  const revision=read('public/licenses/Unreal-Engine.txt').match(/Last updated: (.+)/)[1]
  const gateway=read('src/app/download.js')
  assert.match(gateway,/createExportConsent.*epic\/export-terms\.js/)
  assert.doesNotMatch(gateway,/import\.meta\.env.*DEV|location\.hostname/)
  const code=read('src/epic/export-terms.js')
  assert.doesNotMatch(code,/import\.meta\.env.*DEV|location\.hostname/)
  assert.ok(code.includes(revision))
  assert.ok(code.includes(new Date(revision+' UTC').toISOString().slice(0,10)))
})

test('covered downloads require agreement, reuse it for one revision and fail closed on dismissal',async t=>{
  // Simulate dialog results with a private fake DOM. Never accept any actual terms.
  const store=new Map([['humanoit.export.unreal.older','accepted']])
  const dialogs=[],downloads=[]
  const document={
    body:{append(){}},
    createElement(tag){
      if(tag==='dialog')return {
        setAttribute(){},showModal(){dialogs.push(this)},remove(){},
        finish(value){this.returnValue=value;this.onclose()}
      }
      assert.equal(tag,'a')
      return {click(){downloads.push(this.download)},remove(){}}
    }
  }
  const originals=new Map()
  for(const [name,value] of Object.entries({document,sessionStorage:{
    getItem:key=>store.get(key),setItem:(key,value)=>store.set(key,value)
  }})){
    originals.set(name,Object.getOwnPropertyDescriptor(globalThis,name))
    Object.defineProperty(globalThis,name,{value,configurable:true})
  }
  t.after(()=>{
    for(const [name,old] of originals)if(old)Object.defineProperty(globalThis,name,old)
    else delete globalThis[name]
  })
  t.mock.method(globalThis,'setTimeout',fn=>fn())
  const {download}=await import('../../src/app/download.js?test')
  assert.equal(await download('render','view.png','image/png',{covered:false}),true)
  assert.equal(dialogs.length,0)
  assert.equal(await download('{}','my-preset.json','application/json'),true)
  assert.equal(dialogs.length,0)
  assert.equal(await download('fixture','body.dna'),false)
  assert.equal(await download('fixture','face.DNA','application/octet-stream',{covered:false}),false)
  assert.equal(dialogs.length,0)
  const first=download('fixture','a.obj'),second=download('fixture','b.glb')
  assert.equal(dialogs.length,1)
  assert.match(dialogs[0].innerHTML,/royalty obligations/)
  assert.match(dialogs[0].innerHTML,/Unreal-Engine.txt/)
  dialogs[0].finish('')
  assert.deepEqual(await Promise.all([first,second]),[false,false])
  assert.deepEqual(downloads,['view.png','my-preset.json'])
  assert.equal(store.size,1)
  const retry=download('fixture','a.vrm')
  dialogs[1].finish('cancel')
  assert.equal(await retry,false)
  const simulated=download('fixture','a.obj')
  dialogs[2].finish('agree')
  assert.equal(await simulated,true)
  const reloaded=await import('../../src/app/download.js?reloaded')
  assert.equal(await reloaded.download('fixture','b.glb'),true)
  assert.equal(dialogs.length,3)
  assert.deepEqual(downloads,['view.png','my-preset.json','a.obj','b.glb'])
})

test('export disclosures describe the selected format and never interpolate project input',async t=>{
  const {createExportConsent}=await import('../../src/epic/export-terms.js')
  const prompts=[]
  const old=Object.getOwnPropertyDescriptor(globalThis,'document')
  Object.defineProperty(globalThis,'document',{configurable:true,value:{
    body:{append(){}},createElement(){return {
      setAttribute(){},remove(){},showModal(){prompts.push(this.innerHTML);queueMicrotask(()=>this.onclose())}
    }}
  }})
  t.after(()=>{if(old)Object.defineProperty(globalThis,'document',old);else delete globalThis.document})
  const ask=createExportConsent()
  for(const [key,expected] of [
    ['obj',/OBJ.*fitted shape.*topology/],['glb',/GLB.*fitted shape.*topology.*rig data/],
    ['animation',/animation GLB.*fitted character.*topology/],['bodyState',/your shape settings.*skeleton/],
    ['game',/reduced skeleton/],['vrm',/VRM avatar.*reduced skeleton/],['maps',/textures/],['<img src=x>',/Character exports/]
  ]){
    assert.equal(await ask(key),false)
    assert.match(prompts.at(-1),expected)
    assert.doesNotMatch(prompts.at(-1),/<img/)
  }
  const fitted=createExportConsent(true)
  for(const kind of ['obj','templates','animation','glb','game','vrm','bodyState','faceState','assembly','faceCurves','maps']){
    assert.equal(await fitted(kind),false)
    assert.match(prompts.at(-1),/Unreal-Engine.txt/)
    assert.doesNotMatch(prompts.at(-1),/contain Epic geometry and UVs|rig data from that template/)
    if(kind==='templates')assert.match(prompts.at(-1),/fitted mesh and UVs/)
    if(['obj','templates','animation','glb','assembly'].includes(kind)){
      assert.match(prompts.at(-1),/Most mesh connections.*Epic’s character template/)
      assert.doesNotMatch(prompts.at(-1),/topology matches|connections match/)
    }
  }
})
