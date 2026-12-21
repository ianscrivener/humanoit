import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {realpath,mkdtemp,mkdir,writeFile,symlink,rm} from 'node:fs/promises'
import {retainAssets} from '../../deploy/release-assets.mjs'
import {webServer} from '../../deploy/web.mjs'
import {jobFailure,moduleFailure} from '../../src/platform/module-errors.js'
import {editorPreload} from '../../services/editor-preload.mjs'

test('an old tab can load old imports after replacement, without exposing other files',async t=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'release-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const volume=join(root,'volume'),assets=join(root,'assets')
  await mkdir(volume)
  await mkdir(assets)
  const old=['headfit','design','review-capture','photo-fit'].map(name=>name+'-12345678.js')
  const denied=['secret.json','pack-worker.js','secret-12345678.map','unhashed.js']
  for(const file of [...old,...denied])await writeFile(join(assets,file),'export default "A"')
  await symlink(join(assets,denied[0]),join(assets,'link-12345678.js'))
  const start=Date.now(),day=86400000
  await retainAssets(root,volume,start)
  await rm(assets,{recursive:true})
  await mkdir(assets)
  await writeFile(join(assets,'design-87654321.js'),'export default "B"')
  // A file-shaped directory blocks the atomic rename of a new chunk.
  await mkdir(join(volume,'design-87654321.js'))
  await writeFile(join(volume,'rogue-12345678.js'),'unverified')
  const previous=await retainAssets(root,volume,start+15*day)
  await rm(join(volume,'design-87654321.js'),{recursive:true})
  assert.deepEqual([...previous.keys()].sort(),old.map(file=>'assets/'+file).sort())
  const server=webServer(undefined,undefined,undefined,previous)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const base='http://127.0.0.1:'+server.address().port
  for(const file of old){
    const response=await fetch(base+'/assets/'+file)
    assert.equal(await response.text(),'export default "A"')
    assert.match(response.headers.get('cache-control'),/immutable/)
  }
  for(const file of [...denied,'rogue-12345678.js'])assert.equal((await fetch(base+'/assets/'+file)).status,404)
  assert.equal((await fetch(base+'/assets/'+old[0],{method:'POST'})).status,405)
  assert.equal((await retainAssets(root,volume,start+28*day)).size,old.length)
  assert.equal((await retainAssets(root,volume,start+30*day)).size,0)
})

test('document preload follows static dependencies without evaluating or loading unrelated modules',()=>{
  const chunk=(name,id,imports=[])=>({type:'chunk',fileName:'assets/'+name,modules:{[id]:{}},imports})
  const bundle={'assets/a.js':chunk('a.js','/src/wizard/photo-fit.js',['assets/b.js']),
    'assets/b.js':chunk('b.js','/src/shared.js',['assets/a.js']),
    'assets/c.js':chunk('c.js','/src/studio.js')}
  const tags=editorPreload().transformIndexHtml('',{bundle})
  assert.equal(tags[0].tag,'template')
  assert.deepEqual(tags[0].children.map(tag=>[tag.attrs.rel,tag.attrs.href]),[['modulepreload','/assets/a.js'],['modulepreload','/assets/b.js']])
})

test('import errors and local TypeErrors stay distinct from paid request failures',()=>{
  for(const text of ['Failed to fetch dynamically imported module: https://private','Importing a module script failed.',
    'error loading dynamically imported module: private','Unable to preload CSS for private']){
    const error=new TypeError(text)
    assert.match(moduleFailure(error),/reload/)
    assert.doesNotMatch(jobFailure(error,true),/private/)
  }
  assert.match(jobFailure(new TypeError('private'),true),/Local fit failed/)
  assert.doesNotMatch(jobFailure(new TypeError('private'),true),/private|provider/)
  assert.match(jobFailure(new TypeError('private'),false),/provider history/)
})
