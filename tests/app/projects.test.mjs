import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {chmod,mkdtemp,open,readFile,readdir,rm,stat,symlink,utimes,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {zipSync,strToU8} from 'fflate'
import {projectMiddleware} from '../../services/projects.mjs'

const preview=Uint8Array.from([255,216,255,217])
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
function bundle(name,corrupt=false){
  const asset=strToU8('portrait'),id=hash(asset)
  const doc={name,preset:'asian',attachments:{referenceFront:{id}}}
  return zipSync({'project.json':strToU8(JSON.stringify(doc)),['assets/'+id]:corrupt?strToU8('broken'):asset,'thumbnail.jpg':preview})
}
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'humanoit-files-'))
  const server=createServer(projectMiddleware(dir))
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(async()=>{server.close();await rm(dir,{recursive:true,force:true})})
  const base='http://127.0.0.1:'+server.address().port
  const headers={'X-Humanoit':'projects',Origin:base}
  const get=(file,extra='')=>fetch(base+(file?'/?file='+encodeURIComponent(file)+extra:'/'),{headers})
  const save=(file,body,version,options={})=>fetch(base+'/?file='+encodeURIComponent(file),{method:'POST',body,
    headers:{...headers,'Content-Type':'application/octet-stream',...(version?{'X-Project-Version':version}:{}),...options}})
  return {dir,base,get,save}
}
test('workspace supports legacy projects, embedded previews and exact portable bytes',async t=>{
  const {dir,get,save}=await fixture(t)
  const file='Arpi 01 · Երևան.humanoit',body=bundle('Arpi')
  const saved=await (await save(file,body)).json()
  assert.equal(saved.file,file)
  assert.equal(saved.hasThumbnail,true)
  assert.equal(saved.size,body.length)
  if(process.platform!=='win32')assert.equal((await stat(join(dir,file))).mode&0o777,0o600)
  for(const ext of ['.forma','.ultrahuman'])await writeFile(join(dir,'Sample'+ext),body)
  await writeFile(join(dir,'notes.txt'),'ignored')
  const {projects}=await (await get()).json()
  assert.equal(projects.length,3)
  assert.deepEqual(projects.find(p=>p.file===file),saved)
  const r=await get(file)
  assert.equal(r.headers.get('X-Project-Version'),saved.version)
  assert.equal(r.headers.get('X-Project-Updated'),String(saved.updated))
  assert.equal(r.headers.get('cache-control'),'no-store')
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()),body)
  assert.deepEqual(new Uint8Array(await (await get(file,'&thumbnail=1')).arrayBuffer()),preview)
  assert.equal((await save('Sample.forma',body)).status,400)
})
test('repeated saves tolerate metadata changes on the same unchanged project',async t=>{
  if(process.platform==='win32')return t.skip('POSIX file mode change')
  const {dir,get,save}=await fixture(t)
  const file='Revisions.humanoit',path=join(dir,file)
  await save(file,bundle('original'))
  let version=(await get(file)).headers.get('X-Project-Version')
  for(const name of ['first','second','third']){
    // Simulate a background metadata write after open or after Save.
    const before=await stat(path,{bigint:true})
    await chmod(path,0o640)
    await chmod(path,0o600)
    const after=await stat(path,{bigint:true})
    assert.equal(after.mtimeNs,before.mtimeNs)
    const res=await save(file,bundle(name),version)
    assert.equal(res.status,200)
    version=(await res.json()).version
  }
  const external=bundle('other')
  await writeFile(path,external)
  assert.equal((await save(file,bundle('fourth'),version)).status,409)
  assert.deepEqual(new Uint8Array(await readFile(path)),external)
})

test('same-sized external edits with a restored mtime still conflict',async t=>{
  const {dir,get,save}=await fixture(t)
  const file='External.humanoit',path=join(dir,file),body=bundle('first')
  const time=new Date('2026-01-01T00:00:00Z')
  await writeFile(path,body)
  await utimes(path,time,time)
  const version=(await get(file)).headers.get('X-Project-Version')
  const changed=body.slice()
  changed[changed.length-1]^=1
  await writeFile(path,changed)
  await utimes(path,time,time)
  assert.equal((await save(file,bundle('second'),version)).status,409)
  assert.deepEqual(new Uint8Array(await readFile(path)),changed)
})

test('a stale tab, duplicate name or broken bundle cannot replace a project',async t=>{
  const {dir,get,save}=await fixture(t)
  const file='Arpi.humanoit',first=bundle('first')
  const {version}=await (await save(file,first)).json()
  assert.equal((await save(file,bundle('duplicate'))).status,409)
  assert.equal((await save(file,bundle('broken',true),version)).status,400)
  assert.equal((await save(file,first.slice(0,-20),version)).status,400)
  assert.deepEqual(new Uint8Array(await readFile(join(dir,file))),first)
  const saves=await Promise.all([save(file,bundle('second'),version),save(file,bundle('third'),version)])
  assert.deepEqual(saves.map(r=>r.status).sort(),[200,409])
  const latest=await saves.find(r=>r.ok).json()
  assert.notEqual(version,latest.version)
  assert.equal((await get(file)).headers.get('X-Project-Version'),latest.version)
  assert.equal((await save(file,first,version)).status,409)
  assert.deepEqual(await readdir(dir),[file])
  await rm(join(dir,file))
  assert.equal((await save(file,first,latest.version)).status,409)
})
// Windows cannot replace a file that a virus scanner, a backup or the project list has open.
test('a save waits for a project another program has open',async t=>{
  const {dir,save}=await fixture(t)
  const file='Busy.humanoit',next=bundle('second')
  const {version}=await (await save(file,bundle('first'))).json()
  const handle=await open(join(dir,file))
  const saving=save(file,next,version)
  await new Promise(resolve=>setTimeout(resolve,150))
  await handle.close()
  assert.equal((await saving).status,200)
  assert.deepEqual(new Uint8Array(await readFile(join(dir,file))),next)
  assert.deepEqual(await readdir(dir),[file])
})
test('an edit made while a save waits is not replaced',async t=>{
  if(process.platform!=='win32')return t.skip('an open file can be replaced')
  const {dir,save}=await fixture(t)
  const file='Edited.humanoit',external=bundle('external')
  const {version}=await (await save(file,bundle('first'))).json()
  const handle=await open(join(dir,file),'r+')
  const saving=save(file,bundle('second'),version)
  await new Promise(resolve=>setTimeout(resolve,150))
  await handle.truncate()
  await handle.write(external)
  await handle.close()
  assert.equal((await saving).status,409)
  assert.deepEqual(new Uint8Array(await readFile(join(dir,file))),external)
  assert.deepEqual(await readdir(dir),[file])
})
test('workspace is local only and skips unrelated files, symlinks and invalid paths',async t=>{
  const {base,dir,save,get}=await fixture(t)
  const body=bundle('test')
  assert.equal((await fetch(base)).status,403)
  for(const Origin of ['null','https://example.com',base+'1','']){
    assert.equal((await save('test.humanoit',body,null,{Origin})).status,403)
  }
  for(const file of ['../test.humanoit','a/b.humanoit','a\\b.humanoit','.hidden.humanoit','test.json','test.humanoit\0']){
    assert.equal((await get(file)).status,400)
    assert.equal((await save(file,body)).status,400)
  }
  if(process.platform!=='win32'){
    await writeFile(join(dir,'secret.txt'),'unrelated')
    await symlink('secret.txt',join(dir,'link.humanoit'))
    assert.equal((await get('link.humanoit')).status,404)
    assert.equal((await save('link.humanoit',body,'bogus')).status,409)
    assert.deepEqual(await (await get()).json(),{projects:[]})
  }
})

test('one unreadable project does not hide the others',async t=>{
  if(process.getuid?.()===0)return t.skip('root can read every file')
  const {dir,get,save}=await fixture(t)
  await save('Good.humanoit',bundle('good'))
  const locked=join(dir,'Locked.humanoit')
  await writeFile(locked,bundle('locked'))
  if(process.platform==='win32')execFileSync('icacls',[locked,'/deny','*S-1-1-0:(RD)'])
  else await chmod(locked,0)
  const res=await get()
  assert.equal(res.status,200)
  assert.deepEqual((await res.json()).projects.map(p=>p.file),['Good.humanoit'])
})

test('GLB exports create a new file without overwriting or entering the project list',async t=>{
  const {dir,get,save}=await fixture(t)
  const bytes=Buffer.alloc(24)
  bytes.write('glTF')
  bytes.writeUInt32LE(2,4)
  bytes.writeUInt32LE(bytes.length,8)
  bytes.writeUInt32LE(4,12)
  bytes.write('JSON{}  ',16)
  const file='Character.glb'
  for(const bad of ['../Character.glb','bad/name.glb','.private.glb','Other.obj'])
    assert.equal((await save(bad,bytes)).status,400)
  assert.equal((await save(file,bytes.subarray(0,22))).status,400)
  const first=await (await save(file,bytes)).json()
  assert.equal(first.file,file)
  assert.equal((await save(file,bytes,first.version)).status,409)
  assert.equal((await save(file,bytes)).status,409)
  assert.deepEqual(await readFile(join(dir,file)),bytes)
  assert.deepEqual(await (await get()).json(),{projects:[]})
})

test('mesh fitting reads only a named OBJ or GLB in Projects',async t=>{
  const {dir,get}=await fixture(t)
  const obj='v 1 2 3\n'
  await writeFile(join(dir,'Target.OBJ'),obj)
  assert.equal(await (await get('Target.OBJ','&mesh=1')).text(),obj)
  assert.equal((await get('Target.OBJ')).status,400)
  assert.equal((await get('Target.OBJ','&mesh=1&thumbnail=1')).status,400)
  assert.equal((await get('Missing.glb','&mesh=1')).status,404)
  for(const file of ['../Target.OBJ','.hidden.obj','Target.humanoit','https://site/path.glb','data.json'])
    assert.equal((await get(file,'&mesh=1')).status,400)
  if(process.platform!=='win32'){
    await symlink(join(dir,'Target.OBJ'),join(dir,'alias.obj'))
    assert.equal((await get('alias.obj','&mesh=1')).status,404)
  }
})
