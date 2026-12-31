import assert from 'node:assert/strict'
import test from 'node:test'
import {zipSync,strToU8} from 'fflate'
import {chooseFolder} from '../../src/app/project-catalog.js'
import {createProjectStore} from '../../src/platform/web/project-store.js'

const file='Petite.humanoit'
const bundle=name=>zipSync({'project.json':strToU8(JSON.stringify({preset:'asian',name}))})
function directory(name='Projects',permission='granted'){
  const files=new Map([[file,bundle('first')]])
  return {
    name,files,permission,requests:0,reads:0,
    isSameEntry:async other=>other.files===files,
    async queryPermission(options){
      assert.equal(options.mode,'readwrite')
      return this.permission
    },
    async requestPermission(options){
      assert.equal(options.mode,'readwrite')
      this.requests++
      return this.permission=this.grant?'granted':'denied'
    },
    async *values(){
      this.reads++
      if(this.permission!=='granted')throw new DOMException('Revoked','NotAllowedError')
      for(const name of files.keys())yield await this.getFileHandle(name)
    },
    async getFileHandle(name,{create}={}){
      if(!files.has(name)){
        if(!create)throw new DOMException('missing','NotFoundError')
        files.set(name,new Uint8Array())
      }
      return {
        name,kind:'file',
        getFile:async()=>new File([files.get(name)],name),
        async createWritable(){
          let staged
          return {write:async bytes=>{staged=bytes},abort:async()=>{},close:async()=>files.set(name,staged)}
        }
      }
    }
  }
}
function fixture(projects){
  const records=new Map([['pack',{native:true}]])
  if(projects)records.set('workspace',{projects,id:'retained'})
  const api={
    get:key=>records.get(key),
    put:(value,key)=>records.set(key,value),
    delete:key=>records.delete(key)
  }
  const state={records,events:0,picks:0}
  state.open=()=>createProjectStore({
    async storage(run){
      if(state.blocked)throw Error('Storage disabled')
      return run(api)
    },
    async pick(){
      state.picks++
      if(!state.next)throw new DOMException('Cancelled','AbortError')
      return state.next
    },
    notify(){state.events++}
  })
  return state
}

test('an unconfigured launcher never opens a picker, and cancelled selection is inert',async()=>{
  const env=fixture(),store=await env.open()
  assert.deepEqual(await store.list(),[])
  assert.equal(store.projectsName,null)
  assert.equal(env.picks,0)
  assert.equal(await store.choose(),false)
  assert.equal(env.events,0)
  await assert.rejects(store.save(file,bundle('try'),null,store.id),{status:409})
  assert(!env.records.has('workspace'))
})

test('remembered access is queried silently, then retried only on explicit authorization',async()=>{
  const dir=directory('My Projects','prompt'),env=fixture(dir),store=await env.open()
  assert.equal(store.projectsName,'My Projects')
  assert.equal(store.connected,false)
  assert.deepEqual(await store.list(),[])
  assert.equal(dir.requests+dir.reads+env.picks,0)
  await assert.rejects(store.authorize(),/Allow read/)
  dir.grant=true
  await store.authorize()
  assert.equal(dir.requests,2)
  assert.equal(store.connected,true)
  assert.equal(store.id,'retained')
  assert.equal((await store.list())[0].file,file)
  dir.permission='denied'
  await assert.rejects(store.list(),/access was denied/)
  assert.equal(store.connected,false)
  assert.equal(env.events,2)
  assert.equal(dir.requests,2)
})

test('one unavailable file does not hide other projects or mask lost folder access',async()=>{
  const dir=directory(),store=await fixture(dir).open()
  const entries=dir.values.bind(dir)
  let failure
  dir.values=async function*(){
    yield {kind:'file',name:'Unavailable.humanoit',async getFile(){throw new DOMException('Unavailable',failure)}}
    yield* entries()
  }
  for(failure of ['NotFoundError','NotReadableError','TypeMismatchError']){
    assert.deepEqual((await store.list()).map(row=>row.file),[file])
    assert.equal(store.connected,true)
  }
  failure='NotAllowedError'
  await assert.rejects(store.list(),/access was denied/)
  assert.equal(store.connected,false)
})

test('external folder import keeps readable projects but reports lost access',async t=>{
  const project=new File([bundle('first')],file)
  let failure
  const dir={
    name:'Import',
    async *values(){
      yield {kind:'file',name:'Missing.humanoit',async getFile(){throw new DOMException('Unavailable',failure)}}
      yield {kind:'file',name:file,async getFile(){return project}}
    }
  }
  globalThis.window={showDirectoryPicker:async({mode})=>{assert.equal(mode,'read');return dir}}
  t.after(()=>{delete globalThis.window})
  for(failure of ['NotFoundError','NotReadableError','TypeMismatchError']){
    const rows=await chooseFolder()
    assert.deepEqual(rows.map(row=>row.path),['Import/'+file])
    assert.equal(rows[0].external,project)
  }
  failure='NotAllowedError'
  await assert.rejects(chooseFolder(),{name:failure})
})

test('cross-folder and stale tab writes are rejected even for identical filenames and contents',async()=>{
  const a=directory(),b=directory(),env=fixture(a)
  b.files.set(file,a.files.get(file))
  const first=await env.open(),other=await env.open()
  const id=first.id,{version,bytes}=await first.read(file)
  env.next=a
  await first.choose()
  assert.equal(first.id,id)
  env.next=b
  await first.choose()
  assert.notEqual(first.id,id)
  const next=bundle('changed')
  await assert.rejects(first.read(file,id),{status:409})
  await assert.rejects(first.save(file,next,version,id),{status:409})
  await assert.rejects(other.save(file,next,version,id),{status:409})
  await assert.rejects(first.save(file,next,null,first.id),{status:409})
  assert.deepEqual(a.files.get(file),bytes)
  assert.deepEqual(b.files.get(file),bytes)
  await other.forget()
  const reloaded=await env.open()
  assert.equal(reloaded.id,first.id)
  assert.equal((await reloaded.read(file)).version,version)
  const saved=await reloaded.save(file,next,version,reloaded.id)
  assert.notEqual(saved.version,version)
  await assert.rejects(first.save(file,bundle('stale'),version,first.id),{status:409})
  await reloaded.forget()
  assert.equal(reloaded.projectsName,null)
  assert(!env.records.has('workspace'))
  assert.deepEqual(env.records.get('pack'),{native:true})
  assert.deepEqual(b.files.get(file),next)
  assert.deepEqual(a.files.get(file),bytes)
})

test('denied and cancelled replacements leave the existing choice intact',async()=>{
  const original=directory(),env=fixture(original),store=await env.open()
  env.next=directory('Other','denied')
  await assert.rejects(store.choose(),/Allow read/)
  env.next=null
  assert.equal(await store.choose(),false)
  assert.equal(store.id,'retained')
  assert.equal(store.connected,true)
  assert.equal(env.events,0)
  assert.equal(env.records.get('workspace').projects,original)
})

test('blocked storage allows explicit folder access in this tab and never replaces an existing file',async()=>{
  const env=fixture(),dir=directory()
  env.blocked=true
  const store=await env.open()
  assert.equal(store.connected,false)
  env.next=dir
  await store.choose()
  assert.equal(store.sessionOnly,true)
  const original=dir.files.get(file),next=bundle('new')
  await assert.rejects(store.save(file,next,null,store.id),{status:409})
  await store.save('New.humanoit',next,null,store.id)
  assert.deepEqual(dir.files.get(file),original)
  assert.deepEqual(dir.files.get('New.humanoit'),next)
  assert.equal((await env.open()).projectsName,null)
})

test('mesh preview reads only single OBJ and GLB names in the authorized folder',async()=>{
  const dir=directory(),store=await fixture(dir).open()
  dir.files.set('Test mesh.obj',strToU8('v 1 2 3'))
  const mesh=await store.readMesh('Test mesh.obj',store.id)
  assert.equal(await mesh.text(),'v 1 2 3')
  for(const invalid of [file,'/Target.obj','../Target.glb','archive.zip'])
    await assert.rejects(store.readMesh(invalid,store.id),{status:400})
  await assert.rejects(store.readMesh('Test mesh.obj','previous'),{status:409})
  await store.forget()
  await assert.rejects(store.readMesh('Test mesh.obj',store.id),{status:409})
})
