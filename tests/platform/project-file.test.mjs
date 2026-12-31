import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Readable} from 'node:stream'
import {strToU8,zipSync} from 'fflate'
import {valid,validAsset,validate,validateGlb} from '../../src/platform/project-file.js'
import {projectMiddleware} from '../../services/projects.mjs'

const sha256=async bytes=>createHash('sha256').update(bytes).digest('hex')

function makeGlb(totalBytes=20,jsonChunkLength=0,magic=0x46546c67){
  const bytes=new Uint8Array(totalBytes)
  const view=new DataView(bytes.buffer)
  view.setUint32(0,magic,true)
  view.setUint32(4,2,true)
  view.setUint32(8,totalBytes,true)
  view.setUint32(12,jsonChunkLength,true)
  view.setUint32(16,0x4e4f534a,true)
  return bytes
}

async function postExport(middleware,file,bytes){
  const req=Readable.from([Buffer.from(bytes)])
  req.method='POST'
  req.url=`/?file=${encodeURIComponent(file)}`
  req.headers={
    host:'127.0.0.1:5173',
    origin:'http://127.0.0.1:5173',
    'x-humanoit':'projects',
    'content-type':'application/octet-stream'
  }
  req.socket={remoteAddress:'127.0.0.1',encrypted:false}

  let status=200
  let body=''
  const headers=new Map()
  const res={
    destroyed:false,
    setHeader(name,value){headers.set(name.toLowerCase(),value)},
    writeHead(code,extra={}){
      status=code
      for(const [k,v] of Object.entries(extra))headers.set(k.toLowerCase(),v)
    },
    end(chunk=''){body+=chunk.toString()}
  }
  await middleware(req,res)
  return {status,headers,body:body?JSON.parse(body):null}
}

test('a plain Node process can load the project service without a TypeScript loader',async()=>{
  const {execFileSync}=await import('node:child_process')
  const service=new URL('../../services/projects.mjs',import.meta.url)
  execFileSync(process.execPath,['--input-type=module','-e','await import(process.argv[1])',service.href],
    {env:{...process.env,NODE_OPTIONS:''}})
})

test('missing library files and attachment bytes never reach the digest',async()=>{
  const id='a'.repeat(64)
  for(const ref of [{faceLibraryHash:id},{lipLibraryHash:id},{wardrobeHash:id},{accessoriesHash:id},{attachments:{body:{id}}}]){
    const bytes=zipSync({'project.json':strToU8(JSON.stringify({preset:'base',...ref}))})
    let calls=0
    await assert.rejects(validate(bytes,()=>{calls++;return id}),{status:400})
    assert.equal(calls,0)
  }
})

test('valid and validAsset check filenames safely',()=>{
  assert.equal(valid('hero.humanoit'),true)
  assert.equal(valid('hero.ULTRAHUMAN'),true)
  assert.equal(valid('.hidden.humanoit'),false)
  assert.equal(valid('bad/name.humanoit'),false)
  assert.equal(valid('CON.humanoit'),false)
  assert.equal(valid('hero.glb'),false)
  assert.equal(validAsset('model.glb'),true)
  assert.equal(validAsset('model.GLB'),true)
  assert.equal(validAsset('model.obj'),true)
  assert.equal(validAsset('model.fbx'),false)
})

test('validateGlb validates GLB headers',()=>{
  assert.doesNotThrow(()=>validateGlb('model.glb',makeGlb()))
  assert.throws(()=>validateGlb('model.obj',makeGlb()),{status:400})
  assert.throws(()=>validateGlb('model.glb',makeGlb(20,0,0x12345678)),{status:400})
  assert.throws(()=>validateGlb('model.glb',new Uint8Array(12)),{status:400})
})

test('validate verifies project archive integrity and rejects missing entries before digest',async()=>{
  const faces=strToU8('{"items":[]}')
  const faceHash=await sha256(faces)
  const project=strToU8(JSON.stringify({preset:'base',faceLibraryHash:faceHash}))
  const thumb=new Uint8Array([255,216,255,224])

  const good=zipSync({'project.json':project,'faces.json':faces,'thumbnail.jpg':thumb})
  assert.equal(await validate(good,sha256),true)

  const noThumb=zipSync({'project.json':project,'faces.json':faces})
  assert.equal(await validate(noThumb,sha256),false)

  // Previously passed undefined into digest() when faceLibraryHash was set without faces.json.
  const missingFaces=zipSync({'project.json':project})
  let calls=0
  await assert.rejects(
    validate(missingFaces,async bytes=>{
      calls++
      assert.ok(bytes instanceof Uint8Array)
      return sha256(bytes)
    }),
    {status:400}
  )
  assert.equal(calls,0)

  const badHash=zipSync({'project.json':project,'faces.json':strToU8('{"items":[1]}')})
  await assert.rejects(validate(badHash,sha256),{status:400})

  const missingProject=zipSync({'faces.json':faces})
  await assert.rejects(validate(missingProject,sha256),{status:400})
})

test('validateGlb accepts valid GLB headers regardless of extension case',()=>{
  assert.doesNotThrow(()=>validateGlb('model.glb',makeGlb()))
  assert.doesNotThrow(()=>validateGlb('model.GLB',makeGlb()))
  assert.doesNotThrow(()=>validateGlb('model.Glb',makeGlb()))
  assert.throws(()=>validateGlb('model.obj',makeGlb()),{status:400})
  assert.throws(()=>validateGlb('model.GLB',makeGlb(20,0,0x12345678)),{status:400})
  assert.throws(()=>validateGlb('model.GLB',new Uint8Array(12)),{status:400})
})

test('projectMiddleware routes uppercase GLB exports through validateGlb and saves valid files',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'humanoit-glb-case-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const middleware=projectMiddleware(dir)

  // Invalid GLB must reach validateGlb (not fail earlier as an invalid project name) and write nothing.
  const bad=await postExport(middleware,'hero.GLB',makeGlb(20,0,0x12345678))
  assert.equal(bad.status,400)
  assert.equal(bad.body?.error,'Incomplete GLB export.')
  assert.deepEqual(await readdir(dir),[])

  // Valid uppercase GLB must save cleanly.
  const payload=makeGlb()
  const good=await postExport(middleware,'hero.GLB',payload)
  assert.equal(good.status,200)
  assert.equal(good.body?.file,'hero.GLB')
  assert.equal(good.body?.hasThumbnail,false)
  assert.deepEqual(new Uint8Array(await readFile(join(dir,'hero.GLB'))),payload)
})
