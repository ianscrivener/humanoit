import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdir,mkdtemp,realpath,rm,symlink,writeFile} from 'node:fs/promises'
import {recoverSurface,splitSurface} from '../../scripts/character-runtime/legacy-surface.mjs'
import {legacyImports,separateLegacyImports,writeLegacyImports} from '../../scripts/character-runtime/legacy-imports.mjs'
import {importPins,importPrefix,rotationKey} from '../../src/character/legacy-pins.js'
import {makeRecord} from '../../src/character/migration-records.js'
import {prepareMigration} from '../../src/character/project-migration.js'

function chart(slot,count,points,uv,ids){
  const vertex=Uint32Array.from(points)
  return {slot,count,name:slot+'_lod0_mesh',ids,uv:Float32Array.from(uv),vertex,
    tex:Uint32Array.from(vertex.keys()),faces:Int32Array.from(vertex.keys()),triangleCount:vertex.length/2}
}

function sample(){
  // A two-quad surface. The second chart reuses points 2 and 3 with an
  // independent seam order, a one-corner turn and a rounded coordinate.
  const headUV=[0,0, .5,0, .5,1, 0,1],bodyUV=[1,0, 1.5,0, 1.5,1, 1,1]
  const combined=chart('combined',6,[0,1,2,3,2,4,5,3],[...headUV,...bodyUV],null)
  const head=chart('head',4,[0,1,2,3],headUV)
  const body=chart('body',4,[0,2,1,3],[...bodyUV.slice(2),...bodyUV.slice(0,2)],Uint16Array.of(4,3,5,2))
  head.uv[2]+=2**-24
  body.uv[5]-=2**-24
  return {combined,head,body}
}

test('separate charts recover point order, seam rows, quad turns and exact rounding',()=>{
  const {combined,head,body}=sample()
  const split=splitSurface(combined,head,body)
  assert.deepEqual(split.seam,Uint32Array.of(1,3,3,2))
  assert.deepEqual(split.head.indices,Uint32Array.of(2))
  assert.deepEqual(split.body.indices,Uint32Array.of(5))
  assert.deepEqual(recoverSurface(combined,split,'head'),head)
  assert.deepEqual(recoverSurface(combined,split,'body'),body)
  assert.deepEqual({combined,head,body},sample())
  split.seam[1]=2
  assert.throws(()=>recoverSurface(combined,split,'body'),/correspondence/)
})

test('unrecognized charts are never approximated',()=>{
  for(const alter of [
    t=>t.ids.reverse(),t=>t.tex.reverse(),t=>t.faces.reverse(),t=>t.vertex.reverse(),t=>t.uv[4]+=.001
  ]){
    const {combined,head,body}=sample()
    alter(body)
    assert.throws(()=>splitSurface(combined,head,body),/correspondence/)
  }
})

async function fixture(t){
  const home=await mkdtemp(join(await realpath(tmpdir()),'imports-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  await mkdir(join(home,'PrivateAssets'))
  return home
}

test('no startup or unrelated read depends on an old template file',async t=>{
  const home=await fixture(t),read=legacyImports(home)
  assert.equal(await read(importPrefix+'manifest.json'),null)
  const dir=join(home,'PrivateAssets','LegacyImports-v1')
  await mkdir(dir)
  await writeFile(join(dir,'layout-teeth'),Buffer.alloc(importPins['layout-teeth'][0]))
  assert.equal(await read('/character/local/manifest.json'),null)
  assert.equal(await read(importPrefix+'layout-teeth'),null)
  assert.equal(await read(importPrefix+importPins['layout-body'][1]),null)
  // Only the on-demand read of the damaged object fails.
  assert.deepEqual(Object.keys(JSON.parse(await read(importPrefix+'manifest.json'))),['layout-teeth'])
  await assert.rejects(read(importPrefix+importPins['layout-teeth'][1]),/Invalid private import/)
  await symlink(join(dir,'layout-teeth'),join(dir,rotationKey))
  await assert.rejects(read(importPrefix+importPins[rotationKey][1]))
  await writeFile(join(dir,'unlisted'),Buffer.alloc(0))
  await assert.rejects(read(importPrefix+'manifest.json'),/Unexpected/)
})

test('an invalid legacy conversion never drops the old manifest entries',async t=>{
  const home=await fixture(t),out=await fixture(t)
  const bytes=makeRecord({rotation:Float32Array.of(1,2,3)})
  const pins={'face-schema':{bytes:bytes.length},unrelated:true},before=structuredClone(pins)
  await assert.rejects(separateLegacyImports(home,out,pins,()=>bytes,true),/Invalid private import/)
  assert.deepEqual(pins,before)
  await assert.rejects(writeLegacyImports(out,sample()),/Invalid private import/)
  assert.equal(await legacyImports(out)(importPrefix+'manifest.json'),null)
})

test('a project cannot supply arbitrary rest angles, even at the pinned size',async()=>{
  const [size,id]=importPins[rotationKey]
  const state={engine:'epic',attachments:{face:{id:'dummy'}}}
  await assert.rejects(prepareMigration(state,{['assets/'+id]:new Uint8Array(size)}),/Damaged/)
})
