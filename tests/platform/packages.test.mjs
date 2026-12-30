import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {copyFile,mkdtemp,readFile,readdir,rm,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {packageHandler} from '../../services/package-service.mjs'
import {modelRoot,readModel,readPackFile,availableFiles,validate} from '../../services/package-store.mjs'
import {decodeLegAtlas} from '../../src/platform/leg-atlas.js'
import {deflateSync} from 'fflate'
import {models,managed,modelRoute,fileRoute,supportsPackageRoute,packageBase,packageRoutes,inventory,entries,expectedHash,matchesHash} from '../../services/package-catalog.mjs'
import {mountPackages,missingPackageFile} from '../../src/platform/packages.js'
import {loadAthleticBody} from '../../src/epic/definition.js'
import {acquireBodyDetail} from '../../src/skin/body-detail.js'
import {parseTable} from '../../src/platform/table.js'
import {downloadVerified} from '../../services/safe-hair-assets.mjs'
import {importPack} from '../../scripts/packages.mjs'
import runtime from '../../services/epic-runtime.json' with {type:'json'}
import tables from '../../services/epic-tables.json' with {type:'json'}

test('a partial workspace skips absent optional body files and reads installed tiles',async t=>{
  const tile='Skin/surface-2-2048.bin'
  assert.equal(missingPackageFile('skin',tile),false)
  mountPackages([tile],true)
  const request=t.mock.method(globalThis,'fetch',async()=>new Response(new Uint8Array(2048*2048*4)))
  const warn=t.mock.method(console,'warn',()=>{})
  assert.equal(await loadAthleticBody({}),null)
  assert.equal(await acquireBodyDetail(1),null)
  assert.equal(request.mock.callCount(),0)
  assert.equal(warn.mock.callCount(),0)
  const detail=await acquireBodyDetail(2)
  assert.equal(detail.index,2)
  detail.release()
  assert.equal(request.mock.callCount(),1)
  mountPackages(['BodySources/Athletic.body'],true)
  assert.equal(missingPackageFile('athletic','BodySources/Athletic.body'),false)
  assert.equal(await acquireBodyDetail(2),null)
})

async function temp(t){
  const root=await mkdtemp(join(tmpdir(),'humanoit-packs-'))
  t.after(()=>rm(root,{force:true,recursive:true}))
  return root
}

test('the pack catalog covers every required file and has only exact, pinned entries',()=>{
  const expected=[...runtime.filter(k=>!k.startsWith('thumbs/')).map(k=>'Runtime/'+k),
    ...tables.map(k=>'Tables/'+k)]
  assert.deepEqual(inventory([]).character.missing.sort(),expected.sort())
  assert.deepEqual(inventory(expected).character.missing,[])
  assert.ok([...runtime,...packageRoutes.keys()].every(key=>!key.endsWith('.wasm')))
  for(const [key,record] of entries){
    assert.ok(!key.includes('..')&&!key.startsWith('/')&&!key.includes('\\'))
    assert.match(record.sha256,/^[a-f0-9]{64}$/)
    assert.ok(record.bytes>0)
  }
  for(const item of Object.values(managed)){
    assert.ok(item.url.startsWith('https://')&&item.terms&&item.revision&&item.license)
    assert.match(item.path,/^[\w.-]+$/)
  }
  assert.throws(()=>readPackFile('../secret'))
  assert.throws(()=>readModel('__proto__'))
})

test('the installer rejects changed origins, bodies and revisions and streams a recoverable failure',async t=>{
  const root=await temp(t)
  let transfers=0
  const handler=packageHandler({root,pack:root,download:async(path,item,progress)=>{
    transfers++
    assert.equal(item,models.face)
    assert.equal(path,join(root,item.path))
    progress(13)
    throw Error('private path '+root)
  }})
  const server=createServer((req,res)=>handler(req,res,()=>res.writeHead(404).end()))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const origin='http://127.0.0.1:'+server.address().port
  const post=(headers,body)=>fetch(origin+modelRoute('face'),{method:'POST',headers:{origin,...headers},body})
  const consent={'X-Humanoit':models.face.revision}
  assert.equal((await fetch(origin+modelRoute('face')+'?url=custom')).status,404)
  assert.equal((await post({...consent,origin:'https://example.org'})).status,403)
  assert.equal((await post({})).status,400)
  assert.equal((await post({'X-Humanoit':models.pose.revision})).status,400)
  assert.equal((await post(consent,'custom')).status,400)
  assert.equal(transfers,0)
  for(let attempt=1;attempt<=2;attempt++){
    const reply=await post(consent)
    assert.match(reply.headers.get('cache-control'),/no-store/)
    const events=(await reply.text()).trim().split('\n').map(line=>JSON.parse(line))
    assert.deepEqual(events.slice(0,2),[{bytes:0},{bytes:13}])
    assert.ok(events.at(-1).error&&!events.at(-1).error.includes(root))
    assert.equal(transfers,attempt)
  }
  assert.deepEqual(await (await fetch(origin+packageBase)).json(),{present:[],installed:[]})
})

test('failed, oversized and cancelled downloads retain the original and remove all staging files',async t=>{
  const root=await temp(t),path=join(root,'test')
  const item={url:'https://example.org/test',bytes:3,sha256:createHash('sha256').update('abc').digest('hex')}
  let content='abc'
  t.mock.method(globalThis,'fetch',async()=>new Response(content))
  await downloadVerified(path,item,()=>{})
  for(content of ['abd','a','abcd','abc']){
    const controller=new AbortController()
    await assert.rejects(downloadVerified(path,item,()=>{if(content==='abc')controller.abort()},controller.signal))
    assert.equal(await readFile(path,'utf8'),'abc')
    assert.deepEqual(await readdir(root),['test'])
  }
})

test('missing core, linked models and existing imports fail closed',async t=>{
  const root=await temp(t),old=join(root,'original')
  await writeFile(old,'unchanged')
  let linked=false
  try{await symlink(old,join(root,models.pose.path),'file');linked=true}
  catch(error){if(process.platform!=='win32'||error.code!=='EPERM')throw error}
  if(linked)await assert.rejects(readModel('pose',root),/link/)
  assert.deepEqual(await availableFiles(root),[])
  await assert.rejects(importPack(root,join(root,'new')),/Runtime or Tables/)
  await assert.rejects(importPack(root,old),/already exists/)
  assert.equal(await readFile(old,'utf8'),'unchanged')
})

test('existing face models verify after retiring the obsolete texture inventory',()=>{
  assert.ok(!entries.some(([key])=>key==='Tables/portrait/head-textures.json'))
  const record=entries.find(([name])=>name==='Runtime/head/model-v1.bin')[1]
  for(const size of [29897790,30087637]){
    const hash=expectedHash(record,size)
    assert.match(hash,/^[a-f0-9]{64}$/)
    assert.ok(matchesHash(record,size,hash))
    assert.ok(!matchesHash(record,size,record.sha256))
    assert.ok(!matchesHash(record,record.bytes,hash))
  }
})

test('multiple legacy records with matching lengths verify only complete pinned pairs',()=>{
  const buffers=['now','old','older','prev','also'].map(text=>Buffer.from(text))
  const [current,legacy,original,...previous]=buffers.map(bytes=>({
    bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')
  }))
  const record={...current,legacy,original,previous}
  for(const bytes of buffers)assert.equal(validate(bytes,record),bytes)
  assert.throws(()=>validate(Buffer.from('fake'),record),/checksum/)
  previous[0].bytes++
  assert.throws(()=>validate(buffers[3],record),/checksum/)
})

test('current and legacy literal tables accept only their two pinned size and digest pairs',()=>{
  for(const key of ['Tables/posing/solver-data.js','Tables/conform/custom/presets.js']){
    const record=entries.find(([name])=>name===key)[1]
    assert.equal(expectedHash(record,record.bytes),record.sha256)
    assert.equal(expectedHash(record,record.legacy.bytes),record.legacy.sha256)
    assert.equal(expectedHash(record,record.bytes+1),undefined)
    for(const size of [record.bytes,record.legacy.bytes])
      assert.throws(()=>validate(Buffer.alloc(size),record),/checksum/)
  }
})

test('removing the original table header preserves every literal value',async t=>{
  const keys=['Tables/posing/solver-data.js','Tables/conform/custom/presets.js']
  const available=await availableFiles()
  if(!keys.every(key=>available.includes(key)))return t.skip('No installed legacy tables')
  for(const key of keys){
    const record=entries.find(([name])=>name===key)[1]
    const old=await readPackFile(key)
    if(old.length!==record.legacy.bytes)return t.skip('The installed tables are already current')
    const data=old.subarray(old.indexOf(10)+1)
    assert.equal(data.length,record.bytes)
    validate(data,record)
    assert.ok(data.toString().startsWith('export const '))
    assert.deepEqual(parseTable(key,data.toString()),parseTable(key,old.toString()))
  }
})

test('the legacy atlas and reproducible compressor produce the same verified geometry',async t=>{
  const {atlasKey}=await import('../../services/package-catalog.mjs')
  const {inflateSync,deflateSync}=await import('fflate')
  const record=entries.find(([key])=>key===atlasKey)[1]
  assert.equal(expectedHash(record,record.legacy.bytes),record.legacy.sha256)
  assert.equal(expectedHash(record,record.bytes+1),undefined)
  if(!(await availableFiles()).includes(atlasKey))return t.skip('Optional atlas absent')
  const bytes=await readPackFile(atlasKey)
  const data=JSON.parse(bytes)
  for(const bone of Object.values(data))
    bone[1]=Buffer.from(deflateSync(inflateSync(Buffer.from(bone[1],'base64')),{level:9})).toString('base64')
  const encoded=Buffer.from(JSON.stringify(data))
  assert.equal(encoded.length,record.bytes)
  assert.equal(createHash('sha256').update(encoded).digest('hex'),record.sha256)
})

test('a simulated publisher transfer streams progress, verifies the bytes and reuses the model',async t=>{
  const local=await readModel('face').catch(()=>null)
  if(!local)return t.skip('Optional MediaPipe fixture absent')
  const root=await temp(t)
  let transfers=0
  const handler=packageHandler({root,pack:root,download:async(path,item,progress)=>{
    transfers++
    progress(1234)
    await copyFile(join(modelRoot,item.path),path)
  }})
  const server=createServer((req,res)=>handler(req,res,()=>res.writeHead(404).end()))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const origin='http://127.0.0.1:'+server.address().port
  const url=origin+modelRoute('face')
  for(let i=0;i<2;i++){
    const reply=await fetch(url,{method:'POST',headers:{origin,'X-Humanoit':models.face.revision}})
    const events=(await reply.text()).trim().split('\n').map(line=>JSON.parse(line))
    if(!i)assert.equal(events[1].bytes,1234)
    assert.deepEqual(events.at(-1),{bytes:models.face.bytes,verified:true})
    assert.equal(transfers,1)
  }
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()),local)
  assert.deepEqual(await (await fetch(origin+packageBase)).json(),{installed:['face'],present:[]})
})

test('a previous Companion never receives a request for a lower leg package',()=>{
  for(const path of [modelRoute('lowerLeg'),fileRoute(managed.lowerLeg.key)]){
    assert.equal(packageRoutes.has(path),true)
    assert.equal(supportsPackageRoute(path,{}),false)
    assert.equal(supportsPackageRoute(path,{lowerLeg:true}),true)
  }
  assert.equal(supportsPackageRoute(modelRoute('anatomy'),{}),true)
})

test('a leg surface preserves signed coordinates and rejects a corrupt triangle',()=>{
  // LEG1 with one synthetic triangle, not an atlas fixture.
  const vertices=Buffer.alloc(24)
  vertices.writeInt16LE(-32,0)
  vertices.writeInt16LE(32,6)
  vertices.writeInt16LE(16,14)
  vertices.writeUInt16LE(1,20)
  vertices.writeUInt16LE(2,22)
  const record=Buffer.concat([Buffer.from('LEG1test\0'),Buffer.from([3,0,0,0,3,0,0,0]),vertices])
  const part=decodeLegAtlas(deflateSync(record)).get('test')
  assert.deepEqual(Array.from(part.points),[-1,0,0,1,0,0,0,.5,0])
  assert.deepEqual(Array.from(part.indices),[0,1,2])
  assert.throws(()=>decodeLegAtlas(deflateSync(record.subarray(0,-1))),/surface/)
  record.writeUInt16LE(3,record.length-2)
  assert.throws(()=>decodeLegAtlas(deflateSync(record)),/index/)
})
