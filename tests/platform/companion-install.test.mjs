import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {cp,mkdir,mkdtemp,readdir,rm,symlink,writeFile} from 'node:fs/promises'
import {companionPaths} from '../../services/humanoit-home.mjs'
import {characterBase,generatedKeys,managedFolder,requiredKeys} from '../../services/character-catalog.mjs'
import {localFeet} from '../../services/content-catalog.mjs'
import {contactKey,managed,fileRoute,modelRoute,packageBase,textileKeys} from '../../services/package-catalog.mjs'
import {availableFiles,readMountedFile} from '../../services/package-store.mjs'
import {packageHandler} from '../../services/package-service.mjs'
import {loadTables} from '../../services/epic-data.mjs'
import {checkPack,importTextiles,importFootsie} from '../../scripts/packages.mjs'
import {packResponse,privateRoute} from '../../src/platform/web/pack.js'
import files from '../../services/pack-files.json' with {type:'json'}
import tables from '../../services/epic-tables.json' with {type:'json'}

async function setup(t){
  const home=await mkdtemp(join(tmpdir(),'humanoit-first-run-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const paths=companionPaths(home,{})
  const handler=packageHandler(paths)
  const server=createServer((req,res)=>handler(req,res,()=>res.writeHead(404).end()))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const origin='http://127.0.0.1:'+server.address().port
  return {...paths,home,get:key=>fetch(origin+key)}
}

// Pin tiny synthetic records in this test process. No private inputs, actual
// downloads, installed packages or shared directories are used.
async function fixture(t,folder,key,value=key){
  const record=files[key],original={...record}
  t.after(()=>Object.assign(record,original))
  record.bytes=Buffer.byteLength(value)
  record.sha256=createHash('sha256').update(value).digest('hex')
  const path=join(folder,key)
  await mkdir(dirname(path),{recursive:true})
  await writeFile(path,value)
  return path
}

test('checking a new Companion neither requires nor creates a local source or installation',async t=>{
  const {get,home,pack,source}=await setup(t)
  assert.notEqual(pack,source)
  assert.deepEqual(await (await get(characterBase)).json(),{present:[],installed:[]})
  assert.deepEqual(await (await get(packageBase)).json(),{present:[],installed:[]})
  assert.deepEqual(await readdir(home),[])
  assert.equal(companionPaths(home,{HUMANOIT_EPIC_ROOT:source}).source,undefined)
  assert.equal(companionPaths(home,{HUMANOIT_IMPORT_ROOT:home}).source,home)
})

test('managed data alone passes the startup check, CLI verification and local table reader',async t=>{
  const {get,pack,root,source}=await setup(t)
  for(const key of requiredKeys){
    const data=key.endsWith('.json')?'{}':key.endsWith('.js')?'export const example=1':key
    await fixture(t,join(root,managedFolder,generatedKeys.get(key)),key,data)
  }
  assert.deepEqual(await (await get(characterBase)).json(),{present:requiredKeys,installed:[]})
  const {valid,status}=await checkPack(pack,()=>{},true,root,source)
  assert.equal(valid,true)
  assert.deepEqual(status.character.missing,[])
  assert.deepEqual(Object.keys(loadTables(pack,root)),tables)
  await assert.rejects(readdir(pack),{code:'ENOENT'})
  await assert.rejects(readdir(source),{code:'ENOENT'})
})

test('read-only optional data works independently alongside installed stocking details',async t=>{
  const {get,pack,root,source}=await setup(t)
  const key='BodySources/Athletic.body'
  const path=await fixture(t,source,key)
  await fixture(t,pack,contactKey,'old contact data')
  await fixture(t,source,'Addons/stockings/stocking-weave.png','weave')
  await writeFile(join(source,'extra.wasm'),'unlisted')
  const {present}=await (await get(packageBase)).json()
  assert.deepEqual(present.sort(),[key,contactKey,'Addons/stockings/stocking-weave.png'].sort())
  assert.deepEqual(await (await get(characterBase)).json(),{present:[],installed:[]})
  assert.equal(await (await get(fileRoute(key))).text(),key)
  assert.equal((await get(fileRoute('extra.wasm'))).status,404)
  assert.equal(await (await get(fileRoute(contactKey))).text(),'old contact data')
  assert.equal(await (await get(fileRoute('Addons/stockings/stocking-weave.png'))).text(),'weave')
  assert.deepEqual(await availableFiles(pack),[contactKey])
  await assert.rejects(readdir(root),{code:'ENOENT'})

  await writeFile(path,'x'.repeat(key.length))
  assert.equal((await get(fileRoute(key))).status,404)
  await assert.rejects(readMountedFile(key,pack,root,source),/checksum/)
  await rm(path)
  let linked=false
  try{await symlink(join(pack,contactKey),path,'file');linked=true}
  catch(error){if(process.platform!=='win32'||error.code!=='EPERM')throw error}
  if(linked)await assert.rejects(readMountedFile(key,pack,root,source),/link/)
})

test('existing add-ons are reused, while generated models stay in the managed store',async t=>{
  const {get,source}=await setup(t)
  await fixture(t,source,'Addons/anatomy/atlas.json','{}')
  const key=requiredKeys[0]
  await fixture(t,source,key)
  assert.deepEqual(await (await get(characterBase)).json(),{present:[],installed:['anatomy']})
  assert.deepEqual(await (await get(packageBase)).json(),{present:['Addons/anatomy/atlas.json'],installed:['anatomy']})
  assert.equal((await get(fileRoute(key))).status,404)
  assert.equal(await (await get(modelRoute('anatomy'))).text(),'{}')
})

test('Companion reports and serves only verified lower leg files, including a repaired local install',async t=>{
  const {get,source,root}=await setup(t)
  const {key,path}=managed.lowerLeg,route=modelRoute('lowerLeg')
  const absent=async()=>{
    assert.equal((await get(route)).status,404)
    assert.deepEqual(await (await get(packageBase)).json(),{present:[],installed:[]})
  }
  await absent()
  const file=await fixture(t,source,key,'synthetic')
  await writeFile(file,'corrupted') // Same length: discovery alone is not verification.
  await absent()
  await mkdir(root,{recursive:true})
  await writeFile(join(root,path),'synthetic')
  assert.deepEqual(await (await get(packageBase)).json(),{present:[key],installed:['lowerLeg']})
  assert.equal(await (await get(route)).text(),'synthetic')
  assert.equal(await (await get(fileRoute(key))).text(),'synthetic')
})

test('private textile import verifies the entire set and leaves unrelated files intact',async t=>{
  const {source,home,get,pack}=await setup(t)
  const key='Addons/textiles/denim.png',path='textiles/denim.png'
  const folder=join(home,'samples','Addons','textiles')
  assert.equal(textileKeys.length,9)
  assert.equal(privateRoute(path),true)
  assert.equal((await get(fileRoute(key))).status,404)
  await fixture(t,source,contactKey,'other pack')
  for(const k of textileKeys)await fixture(t,join(home,'samples'),k)
  await writeFile(join(folder,'unlisted.png'),'ignored')
  const changed='x'.repeat(key.length)
  await writeFile(join(folder,'denim.png'),changed)
  await assert.rejects(importTextiles(folder,source),/checksum/)
  assert.deepEqual(await readdir(join(source,'Addons')),['stockings'])
  await writeFile(join(folder,'denim.png'),key)
  const target=await importTextiles(folder,source)
  assert.equal((await readdir(target)).length,9)
  await assert.rejects(importTextiles(folder,source),/already exists/)
  assert.equal(await (await get(fileRoute(contactKey))).text(),'other pack')
  const {present}=await (await get(packageBase)).json()
  assert(textileKeys.every(name=>present.includes(name)))
  const root={present,read:async name=>(await get(fileRoute(name))).blob()}
  // Pass availability through both startup manifests without serializing
  // any image bytes into workers or projects.
  for(const table of tables)
    await fixture(t,pack,'Tables/'+table,table.endsWith('.json')?'{}':'export const example=1')
  const manifest=await (await packResponse(root,'api/humanoit/epic-tables')).json()
  assert.deepEqual(manifest.textiles,textileKeys)
  await cp(join(pack,'Tables'),join(source,'Tables'),{recursive:true})
  assert.equal(loadTables(pack,home).textiles,undefined)
  assert.deepEqual(loadTables(source,home).textiles,textileKeys)
  const image=await packResponse(root,path)
  assert.equal(image.headers.get('Content-Type'),'image/png')
  assert.equal(await image.text(),key)
  await writeFile(join(source,key),changed)
  assert(!loadTables(source,home).textiles.includes(key))
  assert.equal((await get(fileRoute(key))).status,404)
  assert(!(await (await get(packageBase)).json()).present.includes(key))
  await assert.rejects(packResponse({read:()=>new Blob([changed])},path),/Unexpected package file/)
})


test('Footsie local imports are atomic, independently verified and privately mounted',async t=>{
  const {source,home,get}=await setup(t)
  const footsieKeys=localFeet.flatMap(item=>item.keys)
  const study='Addons/footsie2/',profile='Addons/footsie2-profile/'
  const folder=join(home,'samples',study)
  const key=study+'take01-loop.json',path='footsie2/take01-loop.json'
  assert.equal(privateRoute(path),true)
  assert.equal(privateRoute('footsie2/reference.png'),false)
  assert.equal((await get(fileRoute(key))).status,404)
  for(const k of footsieKeys)await fixture(t,join(home,'samples'),k)
  await writeFile(join(folder,'extra.png'),'ignored')
  const corrupt='x'.repeat(key.length)
  await writeFile(join(home,'samples',key),corrupt)
  await assert.rejects(importFootsie(folder,source),/checksum/)
  await assert.rejects(readdir(source),{code:'ENOENT'})
  await writeFile(join(home,'samples',key),key)
  const target=await importFootsie(folder,source)
  assert.equal((await readdir(target)).includes('extra.png'),false)
  await assert.rejects(importFootsie(folder,source),/already exists/)
  const present=async()=> (await (await get(packageBase)).json()).present
  assert.deepEqual((await present()).sort(),footsieKeys.filter(k=>k.startsWith(study)).sort())
  await importFootsie(join(home,'samples',profile),source,true)
  assert.deepEqual((await present()).sort(),footsieKeys.slice().sort())
  const root={read:async name=>(await get(fileRoute(name))).blob()}
  assert.equal(await (await packResponse(root,path)).text(),key)
  await writeFile(join(source,key),corrupt)
  assert.equal((await get(fileRoute(key))).status,404)
  await assert.rejects(packResponse({read:()=>new Blob([corrupt])},path),/Unexpected package file/)
})

test('Footsie reader refuses unknown paths and guides setup after failed reads',async t=>{
  globalThis.window={}
  t.after(()=>{delete globalThis.window})
  const {footsieJSON,footsieBytes,hasFootsie}=await import('../../src/platform/footsie.js')
  const key='Addons/footsie2/take01-loop.json'
  const input='{"fps":24}'
  const home=await mkdtemp(join(tmpdir(),'humanoit-study-adapter-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  await fixture(t,home,key,input)
  let supplied=null
  const fetcher=t.mock.method(globalThis,'fetch',async (path,options)=>{
    assert.equal(path,'/footsie2/take01-loop.json')
    assert.equal(options.mode,'same-origin')
    assert.equal(options.redirect,'error')
    return new Response(supplied,{status:supplied?200:404})
  })
  await assert.rejects(footsieBytes('../take01-loop.json'),/Unknown/)
  await assert.rejects(footsieBytes('take01-loop.json',{signal:AbortSignal.abort()}),{name:'AbortError'})
  assert.equal(fetcher.mock.callCount(),0)
  assert.equal(await hasFootsie(),false)
  supplied='short'
  await assert.rejects(footsieJSON('take01-loop.json'),/Settings → Integrations → Packages/)
  supplied=input
  assert.equal(await hasFootsie(),true)
  assert.deepEqual(await footsieJSON('take01-loop.json'),{fps:24})
})
