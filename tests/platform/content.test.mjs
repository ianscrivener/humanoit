import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {packageBase,supportsPackageRoute} from '../../services/package-catalog.mjs'
import {libraryStore} from '../../services/content-store.mjs'
import {packageHandler} from '../../services/package-service.mjs'
import {libraryProtocol,localFeet,contentItems,libraryItems,contentManifest,contentOrigin,manifestRecord,libraryObjects,objectName,
  libraryRoute,libraryStatusRoute} from '../../services/content-catalog.mjs'
import {hostedObjects} from '../../deploy/bucket.mjs'
import {webServer} from '../../deploy/web.mjs'
import {starter} from '../../src/content/starter.js'
import {names} from '../../src/app/studio-presets.js'
import {presets} from '../../src/head/catalog.js'

const pin=data=>({bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')})
async function listen(t,server){
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  return 'http://127.0.0.1:'+server.address().port
}

test('previous Companion keeps its existing routes without probing unsupported library endpoints',()=>{
  const previous={available:true,tools:true}
  const current={...previous,library:libraryProtocol}
  for(const path of [libraryRoute,libraryStatusRoute]){
    assert.equal(supportsPackageRoute(path,previous),false)
    assert.equal(supportsPackageRoute(path,current),true)
  }
  for(const service of [previous,current]){
    assert.equal(supportsPackageRoute(packageBase,service),true)
    assert.equal(supportsPackageRoute(libraryRoute+'/unknown',service),false)
  }
})

test('every starter body has its own thumbnail in the public web build',async()=>{
  const assets=new Set((await readFile('services/web-assets.txt','utf8')).trim().split(/\r?\n/))
  for(const {name,thumb} of starter.bodies){
    const path='thumbs/bodies/'+name.toLowerCase()+'.webp'
    assert.equal(thumb,'./'+path,name)
    assert.ok(assets.has(path),path)
    assert.equal((await readFile('public/'+path)).toString('ascii',8,12),'WEBP',path)
  }
})

test('starter IDs and the independently versioned Humanoit library stay consistent',()=>{
  assert.equal(names.asian,'Petite')
  assert.equal(names.anime,'Anime')
  assert.equal(names.evan,'Evan')
  assert.equal(presets.neutral.label,'Neutral')
  assert.deepEqual(starter.feet.map(f=>f.id),['defined-instep','soft-porcelain','forefoot-contact','footsie2'])
  assert.deepEqual(starter.hands.map(h=>h.id),['tapered-almond'])
  assert.ok(starter.hands.every(h=>h.name&&h.identity.version===1))
  assert.ok(starter.feet.slice(0,3).every(f=>f.name&&f.identity.version===1))
  const ids=new Set(starter.garments.map(g=>g.id))
  assert.ok(ids.has('motoJacket'))
  assert.ok(ids.has('dressShirt'))
  assert.equal(ids.size,starter.garments.length)
  assert.deepEqual(starter.bodies[0].outfit,['sandShorts','sandTop'])
  for(const body of starter.bodies){
    for(const id of body.outfit)assert.ok(ids.has(id))
    if(body.face)assert.ok(starter.faces.some(face=>face.id===body.face))
    if(body.hair?.packageId)assert.ok(libraryItems.some(item=>item.kind==='hairstyle'&&item.id===body.hair.packageId))
  }
  const reserved=new Set(['procedural'])
  for(const item of libraryItems){
    assert.ok(/^[a-z0-9-]{1,80}$/.test(item.id))
    if(item.kind==='skin')assert.equal(item.keys.length,3)
    for(const id of item.kind==='skin'?[item.id,item.id+'-gray']:[item.id]){
      assert.ok(!reserved.has(id),'Duplicate library ID '+id)
      reserved.add(id)
    }
    const bytes=Buffer.from(contentManifest(item))
    assert.deepEqual(manifestRecord(item.revision),pin(bytes))
    const {files}=JSON.parse(bytes)
    assert.equal(files.reduce((sum,f)=>sum+f.bytes,0),item.bytes)
    for(const record of [pin(bytes),...files])assert.ok(libraryObjects.has(objectName(record)))
  }
  assert.equal(libraryItems.find(item=>item.id==='porcelain').keys.length,3)
})

test('a later site release can install verified data, recover corruption and reuse the local cache',async t=>{
  const root=await mkdtemp(join(tmpdir(),'humanoit-library-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const file=Buffer.from('synthetic map')
  const manifest=Buffer.from(JSON.stringify({format:'humanoit-content-1',id:'fixture',version:2,files:[pin(file)]}))
  const revision=manifest.length+'-'+pin(manifest).sha256
  const calls=[]
  let broken=true
  const download=async(path,record,progress)=>{
    calls.push(record.url)
    const bytes=record.sha256===pin(manifest).sha256?manifest:broken?Buffer.alloc(file.length):file
    await writeFile(path,bytes)
    progress(bytes.length)
  }
  const origin=await listen(t,createServer(packageHandler({root,pack:root,download})))
  const request=(route,key=revision,method='GET')=>fetch(origin+route,{method,headers:{origin,'X-Humanoit':key}})
  const check=async()=> (await request(libraryStatusRoute)).json()
  const install=async()=> (await (await request(libraryRoute,revision,'POST')).text()).trim().split('\n').map(JSON.parse).at(-1)
  assert.deepEqual(await check(),{installed:false})
  assert.equal((await request(libraryRoute,'../bad','POST')).status,400)
  assert.equal((await request(libraryRoute,revision+':-1')).status,400)
  assert.equal((await request(libraryRoute,revision+':0')).status,404)
  assert.deepEqual(calls,[])
  assert.ok((await install()).error)
  assert.deepEqual(await check(),{installed:false})
  broken=false
  assert.deepEqual(await install(),{verified:true,bytes:file.length})
  assert.deepEqual(await check(),{installed:true,bytes:file.length})
  assert.equal(await (await request(libraryRoute,revision+':0')).text(),file.toString())
  assert.equal((await request(libraryRoute,revision+':1')).status,404)
  assert.ok((await install()).verified)
  assert.deepEqual(calls,[manifest,file,file].map(data=>contentOrigin+pin(data).sha256))
})

test('the web host only streams allowed objects and rejects truncated upstream files',async t=>{
  const config={endpoint:'https://t3.storageapi.dev',bucketName:'fixture',region:'auto',
    urlStyle:'path',accessKeyId:'test',secretAccessKey:'test'}
  const hosted=hostedObjects(config,'humanoit-companion-cli-0123456789abcdef.zip')
  assert.equal(hosted.library('library/'+'0'.repeat(64),'GET'),undefined)
  assert.equal(hosted.library('library/../private','GET'),undefined)
  const file=Buffer.from('synthetic content')
  const key=objectName(pin(file))
  let length=file.length
  const origin=await listen(t,webServer({library(path,method){
    if(path===key)return {bytes:file.length,response:Promise.resolve(new Response(method==='HEAD'?null:file,
      {headers:{'Content-Length':String(length)}}))}
  }}))
  assert.equal((await fetch(origin+'/library/no')).status,404)
  assert.equal((await fetch(origin+'/'+key,{method:'HEAD'})).status,200)
  assert.equal(await (await fetch(origin+'/'+key)).text(),file.toString())
  length--
  assert.equal((await fetch(origin+'/'+key)).status,502)
})

test('cancelling a package preserves finished maps and a retry downloads just the rest',async t=>{
  const root=await mkdtemp(join(tmpdir(),'humanoit-cancel-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const maps=[Buffer.from('synthetic color'),Buffer.from('synthetic roughness')]
  const manifest=Buffer.from(JSON.stringify({format:'humanoit-content-1',id:'cancel',version:1,files:maps.map(pin)}))
  const revision=manifest.length+'-'+pin(manifest).sha256
  const inputs=[manifest,...maps]
  const calls=[]
  const store=libraryStore({root,pack:root,download:async(path,record)=>{
    const input=inputs.find(bytes=>pin(bytes).sha256===record.sha256)
    calls.push(record.sha256)
    await writeFile(path,input)
  }})
  const stop=new AbortController()
  await assert.rejects(store.install(revision,()=>stop.abort(),stop.signal),{name:'AbortError'})
  await assert.rejects(store.check(revision))
  assert.deepEqual(await store.get(revision,0),maps[0])
  const total=await store.install(revision,()=>{},new AbortController().signal)
  assert.equal(total,maps[0].length+maps[1].length)
  assert.deepEqual(calls,inputs.map(bytes=>pin(bytes).sha256))
})

test('invalid library manifests never trigger file requests',async t=>{
  const root=await mkdtemp(join(tmpdir(),'humanoit-bad-manifest-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const file=pin(Buffer.from('synthetic map'))
  for(const bad of [{id:'../invalid'},{version:0},{files:[]},{files:[null]},{files:[{...file,sha256:'bad'}]},
    {files:[{...file,bytes:0}]},{files:Array(65).fill(file)},{files:Array(5).fill({...file,bytes:64*1024*1024})}]){
    const doc=Buffer.from(JSON.stringify({format:'humanoit-content-1',id:'fixture',version:1,files:[file],...bad}))
    const revision=doc.length+'-'+pin(doc).sha256
    const calls=[]
    const store=libraryStore({root,pack:root,download:async(path,record)=>{
      calls.push(record.url)
      await writeFile(path,doc)
    }})
    await assert.rejects(store.install(revision,()=>{},new AbortController().signal),/library|too large/)
    assert.deepEqual(calls,[contentOrigin+pin(doc).sha256])
  }
})

test('first setup offers the official face and hairstyle as separate verified packages',async()=>{
  const {facePackages,hairPackages,faceRecipe,verifiedFile}=await import('../../src/content/character-library.js')
  const face=facePackages.find(item=>item.id==='sora-05')
  const hair=hairPackages.find(item=>item.id==='shadow-blonde')
  assert.ok(face.starter&&hair.starter)
  assert.equal(face.title,'Sora 05')
  assert.equal(hair.title,'Shadow Blonde · Layered Waves')
  assert.match(hair.strandSha256,/^[0-9a-f]{64}$/)
  assert.deepEqual(hair.keys.map(key=>key.split('.').pop()),['jpg','hair'])
  for(const key of [...face.keys,...hair.keys])await assert.rejects(verifiedFile(key,new Uint8Array(1)),/verification/)
  const data={format:'humanoit-face-1',id:face.id,version:face.version,head:{preset:'neutral'},look:{},lighting:{}}
  const bytes=Buffer.from(JSON.stringify(data))
  assert.deepEqual(faceRecipe(face,bytes).head,data.head)
  assert.throws(()=>faceRecipe(hair,bytes),/does not match/)
  assert.throws(()=>faceRecipe({...face,version:99},bytes),/does not match/)
})

test('Lexi shares the face download path with a separately pinned small preview',async()=>{
  const {facePackages,faceRecipe,verifiedFile}=await import('../../src/content/character-library.js')
  const item=facePackages.find(item=>item.id==='lexi')
  assert.ok(item.starter&&item.distributable&&libraryItems.includes(item))
  assert.ok(item.preview.bytes<16000)
  assert.deepEqual(libraryObjects.get(objectName(item.preview)),item.preview)
  assert.ok(!item.keys.some(key=>key.endsWith('.jpg')))
  const data={format:'humanoit-face-1',id:item.id,version:1,head:{preset:'neutral'},look:{},lighting:{}}
  const bytes=thumb=>Buffer.from(JSON.stringify({...data,thumb}))
  const portrait='data:image/jpeg;base64,QQ=='
  await assert.rejects(verifiedFile(item.keys[0],bytes(portrait)),/verification/)
  assert.throws(()=>faceRecipe(item,bytes('https://example.invalid/preview.jpg')),/portrait/)
  assert.equal(faceRecipe(item,bytes(portrait)).thumb,portrait)
})

test('public Footsie revisions are starter downloads and exclude the original cage and source maps',async t=>{
  const preset=starter.feet[3]
  const items=libraryItems.filter(item=>item.kind==='feet')
  assert.deepEqual(items.map(item=>item.id),preset.packages)
  assert.ok(items.every(item=>item.starter&&item.version===2))
  assert.deepEqual(items.map(item=>item.keys.length),[9,3])
  assert.ok(items[0].keys.includes('Addons/footsie2/binding.json'))
  const root=await mkdtemp(join(tmpdir(),'humanoit-private-feet-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const store=libraryStore({root,pack:root,download:()=>assert.fail('unexpected network request')})
  for(const item of localFeet){
    const doc=Buffer.from(contentManifest(item))
    assert.deepEqual(manifestRecord(item.revision),pin(doc))
    assert.ok(!libraryObjects.has(objectName(pin(doc))))
    const {files}=JSON.parse(doc)
    item.keys.forEach((key,i)=>{
      if(/(fit\.(json|bin)|\.png)$/.test(key))assert.ok(!libraryObjects.has(objectName(files[i])))
    })
    await assert.rejects(store.install(item.revision,()=>{},new AbortController().signal),/Local import only/)
  }
})

test('a verified prior starter adds both foot packages once, preserving local studies and offline work',async()=>{
  const {syncLibrary}=await import('../../src/platform/library-sync.js')
  const items=contentItems.filter(item=>item.kind==='feet')
  const keys=items.flatMap(item=>item.keys)
  const installed=new Set(),calls=[]
  const options={items,status:async item=>installed.has(item.revision)?'installed':'missing',
    install:async item=>{calls.push(item.id);installed.add(item.revision)}}
  assert.deepEqual(await syncLibrary(['core',...keys],options),['core'])
  installed.add(libraryItems.find(item=>item.id==='porcelain').revision)
  assert.deepEqual(await syncLibrary(['core'],options),['core'])
  installed.add(libraryItems.find(item=>item.id==='sora-05').revision)
  for(const change of [{starter:false},{terms:'new'},{source:'elsewhere'},{distributable:false},{revision:'unknown'}]){
    assert.deepEqual(await syncLibrary([],{...options,items:[{...items[0],...change}]}),[])
  }
  for(const item of localFeet)installed.add(item.revision)
  assert.deepEqual(await syncLibrary([],options),localFeet.flatMap(item=>item.keys))
  for(const item of localFeet)installed.delete(item.revision)
  assert.deepEqual(calls,[])
  assert.deepEqual(await syncLibrary(['core'],{...options,install:async()=>{}}),['core'])
  assert.deepEqual(await syncLibrary(['core'],options),['core',...keys])
  assert.deepEqual(await syncLibrary(['core'],options),['core',...keys])
  assert.deepEqual(calls,starter.feet[3].packages)
})

test('only verified older first-party packages with unchanged terms update on workspace open',async()=>{
  const {releases,syncLibrary}=await import('../../src/platform/library-sync.js')
  for(const item of libraryItems.filter(item=>item.publisher==='Humanoit'&&item.source===contentOrigin)){
    const recorded=releases.find(r=>r.id===item.id&&r.version===item.version)
    assert.ok(recorded,'Record the release pins for '+item.id)
    for(const [key,value] of Object.entries(recorded))assert.equal(item[key],value)
  }
  const v1=libraryItems.find(item=>item.id==='porcelain')
  const v2={...v1,version:2,revision:'123-'+'1'.repeat(64)}
  const installed=new Set(),calls=[]
  const options={items:[v2],status:async item=>installed.has(item.revision)?'installed':'missing',
    install:async item=>{calls.push(item.id);installed.add(item.revision)}}
  assert.deepEqual(await syncLibrary([],options),[])
  installed.add(v1.revision)
  for(const change of [{version:1},{distributable:false},{publisher:'Other'},{terms:'new'},{license:'changed'},{source:'other'}]){
    assert.deepEqual(await syncLibrary([],{...options,items:[{...v2,...change}]}),[])
  }
  assert.deepEqual(calls,[])
  assert.deepEqual(await syncLibrary([],options),v2.keys)
  assert.deepEqual(await syncLibrary([],options),v2.keys)
  assert.deepEqual(calls,[v2.id])
  installed.delete(v2.revision)
  assert.deepEqual(await syncLibrary(['core'],{...options,install:async()=>{}}),['core'])
})
