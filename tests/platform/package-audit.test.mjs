// Launch the real CLI in synthetic release trees. Never use a developer's
// models, private directories, Git history or built downloads as fixtures.
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {strToU8,zipSync} from 'fflate'

const script=fileURLToPath(new URL('../../scripts/package-audit.mjs',import.meta.url))
const file='humanoit-companion-windows-x64.zip'
const hash=(bytes,algorithm='sha256')=>createHash(algorithm).update(bytes).digest('hex')

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'humanoit-audit-'))
  t.after(()=>rmSync(root,{force:true,recursive:true}))
  // A test launched by a Git hook must never inherit its project index,
  // hooks directory or other repository selection settings.
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!name.startsWith('GIT_')))
  env.GIT_CONFIG_NOSYSTEM='1'
  env.GIT_CONFIG_GLOBAL=join(root,'test-git-config')
  function put(path,bytes){
    const dest=join(root,path)
    mkdirSync(dirname(dest),{recursive:true})
    writeFileSync(dest,bytes)
  }
  put('services/web-assets.txt','NOTICE.txt\n')
  put('public/NOTICE.txt','Citations')
  const run=(...args)=>spawnSync(process.execPath,[script,...args],{cwd:root,env,encoding:'utf8'})
  function archive(folder,files){
    const bytes=zipSync(files)
    const item={platform:'windows',arch:'x64',file,label:'Windows',size:bytes.length,sha256:hash(bytes)}
    put(folder+'/'+file,bytes)
    put(folder+'/manifest.json',JSON.stringify({protocol:1,downloads:[item]}))
    return bytes
  }
  return {root,put,run,archive,env}
}

test('a reviewed snapshot contains just the audited source, even without Git metadata',t=>{
  const {root,put,run,archive}=fixture(t)
  put('src/reader.js','export const path="model.bin"')
  put('dist/NOTICE.txt','Citations')
  archive('output/web/companion',{'Humanoit Companion/public/NOTICE.txt':strToU8('Citations')})
  const result=run('snapshot')
  assert.equal(result.status,0,result.stderr)
  const copy=readdirSync(join(root,'output')).find(name=>name.startsWith('source-'))
  const path=join(root,'output',copy)
  assert.deepEqual(readdirSync(path).sort(),['public','services','src'])
  assert.equal(readFileSync(join(path,'public/NOTICE.txt'),'utf8'),'Citations')
})

test('private filenames, unlisted media, generated tables and embedded data block snapshots',t=>{
  const {root,put,run}=fixture(t)
  put('public/unused.png','image')
  put('.env.production','key')
  put('src/rig/mapping.json','{}')
  put('src/reader.py','content="'+('A'.repeat(128)+'" + "').repeat(80)+'"')
  put('src/samples.txt',Buffer.from([1,0,1,2]))
  put('dist/NOTICE.txt','different')
  put('dist/custom.json','{}')
  const result=run('snapshot')
  assert.notEqual(result.status,0)
  for(const name of ['unused.png','.env.production','mapping.json','reader.py','samples.txt','dist/NOTICE.txt','custom.json'])
    assert.ok(result.stderr.includes(name),result.stderr)
  assert.equal(existsSync(join(root,'output')),false)
})

test('documentation images require both the reviewed path and its exact bytes',t=>{
  const {put,run}=fixture(t)
  const name='docs/images/editor.webp'
  const image=readFileSync(new URL('../../'+name,import.meta.url))
  put(name,image)
  assert.equal(run('--source-only').status,0)
  put('docs/images/unreviewed.webp',image)
  put(name,Buffer.concat([image,Buffer.from('changed')]))
  const result=run('--source-only')
  assert.notEqual(result.status,0)
  for(const file of [name,'docs/images/unreviewed.webp'])assert.ok(result.stderr.includes('Unreviewed binary · '+file))
})

test('renamed raw dependencies and licensed input copies inside an otherwise valid ZIP fail',t=>{
  const {put,run,archive}=fixture(t)
  const raw='an artificial dependency from the publisher manifest'.repeat(5)
  const code='an artificial source file downloaded for a local conversion'.repeat(4)
  const inputs={
    raw:{path:'body.dna',kind:'gitdeps',bytes:raw.length,sha1:hash(raw,'sha1')},
    source:{path:'bridge.h',kind:'source',bytes:code.length,sha256:hash(code)}
  }
  put('services/character/provenance.json',JSON.stringify({inputs}))
  put('src/innocent.txt',raw)
  archive('output/companion',{
    'Humanoit Companion/reader.js':strToU8(code),
    'Humanoit Companion/cache/strands00001.data':strToU8('sample'),
    'Humanoit Companion/../escaped.txt':strToU8('sample'),
    'Humanoit Companion/hidden.zip':zipSync({}),
    'Humanoit Companion/a.js':strToU8('a'),
    'Humanoit Companion/A.js':strToU8('b')
  })
  const result=run()
  assert.notEqual(result.status,0)
  for(const name of ['innocent.txt','reader.js','strands00001.data','escaped.txt','hidden.zip','A.js'])
    assert.ok(result.stderr.includes(name),result.stderr)
})

test('private source pins reject library bytes even under a different name',t=>{
  const {put,run}=fixture(t)
  const bytes='local converter input'.repeat(10)
  put('services/character-pins.json',JSON.stringify({
    inputs:{darwin:{path:'native/lib.dylib',bytes:bytes.length,sha256:hash(bytes)}}
  }))
  assert.equal(run().status,0)
  put('src/accidental-copy.txt',bytes)
  const result=run()
  assert.notEqual(result.status,0)
  assert.match(result.stderr,/Private package content · src\/accidental-copy.txt/)
})

test('Oodle libraries and MetaHuman packages fail by name in the source, builds and Companion ZIPs',t=>{
  const {put,run,archive}=fixture(t)
  const names=['vendor/oo2core.dll','tools/liboo2core.dylib','lib/liboo2core.so.9','lib/oo2ext_9_win64.lib',
    'dist/oo2net_9_win64.a','docs/character.mhpkg']
  put('docs/oo2core.md','Where to copy the library')
  assert.equal(run().status,0)
  for(const name of names)put(name,'synthetic text, not a library')
  archive('output/companion',{'Humanoit Companion/services/oo2core_9_win64.dll':strToU8('synthetic')})
  const result=run()
  assert.notEqual(result.status,0)
  for(const name of [...names,'services/oo2core_9_win64.dll'])assert.ok(result.stderr.includes(name),name+'\n'+result.stderr)
})

test('retired file fingerprints block renamed binaries and private sources',t=>{
  const {put,run,archive}=fixture(t)
  const engine='synthetic engine implementation',adapter='synthetic private adapter'
  put('services/character/retired-hashes.json',JSON.stringify([hash(engine),hash(adapter)]))
  assert.equal(run().status,0)
  put('src/utility.js',engine)
  archive('output/companion',{'Humanoit Companion/services/other.mjs':strToU8(adapter)})
  const result=run()
  assert.notEqual(result.status,0)
  assert.match(result.stderr,/Private package content · src\/utility\.js/)
  assert.match(result.stderr,/Private package content · .*services\/other\.mjs/)
})

test('published companion downloads require a matching manifest and verified hash',t=>{
  const {put,run,archive}=fixture(t)
  const folder='output/web/companion'
  const bytes=archive(folder,{'Humanoit Companion/main.mjs':strToU8('export {}')})
  put(folder+'/extra.zip',bytes)
  assert.match(run().stderr,/Unlisted Companion file/)
  bytes[8]^=1
  put(folder+'/'+file,bytes)
  assert.match(run().stderr,/Invalid companion archive/)
})

test('isolated Railway releases audit the staged archive independently of the local editor',t=>{
  const {put,run,archive}=fixture(t)
  const root='output/.railway-a1B2c3/output/web'
  put('output/web/unrelated.webm','not part of this release')
  const bytes=archive(root+'/companion',{'Humanoit Companion/main.mjs':strToU8('export {}')})
  const check=()=>run('--release-web',root)
  assert.equal(check().status,0)
  assert.notEqual(run('--release-web').status,0)
  assert.notEqual(run('--release-web','../other').status,0)
  put(root+'/companion/'+file,bytes.slice(1))
  assert.match(check().stderr,/Invalid companion archive/)
})

test('snapshot cannot follow a dangling source symlink', {skip:process.platform==='win32'},t=>{
  const {root,run}=fixture(t)
  symlinkSync('missing.txt',join(root,'unexpected.txt'))
  assert.match(run('snapshot').stderr,/Unexpected link/)
  assert.equal(existsSync(join(root,'output')),false)
})

test('strict history checks detect a checkpoint tree outside commit history',t=>{
  const {root,run,env}=fixture(t)
  function git(args,input){
    const result=spawnSync('git',args,{cwd:root,env,encoding:'utf8',input})
    assert.equal(result.status,0,result.stderr)
    return result.stdout.trim()
  }
  git(['init','--quiet'])
  const id=git(['hash-object','-w','--stdin'],'fixture')
  const tree=git(['mktree'],'100644 blob '+id+'\tcheckpoint.uasset\n')
  git(['update-ref','refs/tests/checkpoint',tree])
  const result=run('--history')
  assert.notEqual(result.status,0)
  assert.match(result.stderr,/Local tree · checkpoint\.uasset/)
  assert.equal(run().status,0)
})

test('source-only inspection excludes standalone builds from a source review',t=>{
  const {put,run}=fixture(t)
  put('dist/model.task','test data')
  assert.notEqual(run().status,0)
  assert.equal(run('--source-only').status,0)
})
