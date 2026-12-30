import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {setImmediate as settled} from 'node:timers/promises'
import {commands} from '../../src/automation/files-protocol.js'

// Exercise the real workspace, recovery transactions and MCP handler without
// a renderer, filesystem, or any character data.
const result=await build({
  stdin:{resolveDir:process.cwd(),contents:`
    export {projectWorkspace} from './src/app/projects.js'
    export {run} from './src/automation/files.js'
  `},
  bundle:true,format:'esm',write:false,plugins:[{name:'fixtures',setup(build){
    const mocks={
      'project-catalog':'export const projectStore={id:"root",save:(...args)=>globalThis.write(...args)},recordVisit=()=>{}',
      'project-dialogs':'export let launcher,saveAs,unsavedChanges',
      storage:'export let bundle=(...args)=>globalThis.pack(...args),forkProjectHistory=()=>{},readProject,needsPrivateCopy,listProjects,rememberSavedProject,normalizeProject,saveOutfit',
      runtime:'export let engineFor,openPreset',
      reset:'export let resetPoint',
      photo:'export const thumbnail=()=>"thumb"',
      export:'export let exportAsset'
    }
    build.onResolve({filter:/\.js$/},({path})=>{
      const key=path.split('/').at(-1).slice(0,-3)
      if(Object.hasOwn(mocks,key))return {namespace:'fixture',path:key}
    })
    build.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:mocks[path]}))
  }}]
})
const fixtureModule=()=>import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64')+"#"+crypto.randomUUID())
const file='Working.humanoit'
async function fixture(t){
  const {projectWorkspace,run}=await fixtureModule()
  t.mock.timers.enable({apis:['setTimeout','Date']})
  const rows=new Map(),writes=[],notices=[]
  let puts=0
  const ctx={origin:{file,version:'v0',folderId:'root'},s:{name:'Work',targets:{},look:{},hairHistoryId:'original',edit:0},
    task:async(_,fn)=>{ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},
    motion:{still:fn=>fn()},dom:{library(){}},repaint(){},notify:text=>notices.push(text),
    assistant:{paired:true,linked:true,control:true,files:true},snapshot:()=>structuredClone(ctx.s)}
  Object.assign(globalThis,{
    document:{querySelector:()=>null},window:{addEventListener(){}},location:{pathname:'/'},
    history:{state:{},replaceState(state){this.state=state}},
    IDBKeyRange:{upperBound(){}},
    indexedDB:{open(){
      const request={result:{transaction(){
        const tx={objectStore:()=>({
          index:()=>({openKeyCursor:()=>({})}),
          get:key=>({result:rows.get(key)}),
          delete:key=>{rows.delete(key);return {}},
          put:(value,key)=>{puts++;if(ctx.fail)throw Error('quota');rows.set(key,value);return {}}
        })}
        queueMicrotask(()=>tx.oncomplete?.())
        return tx
      }}}
      queueMicrotask(()=>request.onsuccess())
      return request
    }},
    pack:async(snapshot,thumb)=>({snapshot:structuredClone(snapshot),thumb}),
    write:async(name,data,expected,folder)=>{
      writes.push({name,data,expected,folder})
      if(ctx.conflict)throw Object.assign(Error('Conflict'),{status:409})
      ctx.duringWrite?.()
      return {file:name,version:'v'+writes.length}
    }
  })
  ctx.files=projectWorkspace(ctx)
  ctx.files.mark()
  const signal=new AbortController().signal
  const save=(mode,name)=>run(ctx,'humanoit_save_project',{mode,name,expectedFile:file},{signal,progress(){}})
  const edit=async()=>{
    ctx.s.edit++
    ctx.files.recovery.changed()
    await ctx.files.recovery.flush()
    assert.deepEqual(await save('autosave'),{file,status:'queued'})
  }
  const tick=async ms=>{t.mock.timers.tick(ms);await settled()}
  return {ctx,save,edit,tick,writes,notices,rows,puts:()=>puts,projectWorkspace}
}
test('an unsupported recovery stays available to its original editor',async t=>{
  const {ctx,edit,rows,writes,projectWorkspace}=await fixture(t)
  await edit()
  const key=history.state.assistantRecovery
  const row=rows.get(key)
  row.state.engine='example'
  const original=structuredClone(row)
  const reload=projectWorkspace(ctx)
  await assert.rejects(reload.recovery.read(ctx.origin,ctx.s),/example/)
  assert.deepEqual(rows.get(key),original)
  assert.equal(history.state.assistantRecovery,key)
  assert.equal(writes.length,0)
})

test('strict mode options preserve legacy saves and require an existing target',()=>{
  const accepts=args=>commands.humanoit_save_project.inputSchema.safeParse(args).success
  for(const mode of ['autosave','flush','checkpoint']){
    assert(!accepts({mode}))
    assert.equal(accepts({mode,expectedFile:file}),mode!=='checkpoint')
    assert.equal(accepts({mode,name:'Copy',expectedFile:file}),mode==='checkpoint')
    assert(!accepts({mode,expectedFile:'Work.forma'}))
  }
})
test('eleven edits reuse eleven recovery writes, coalesce, respect cooldown, flush immediately and fork a checkpoint',async t=>{
  const {ctx,save,edit,tick,writes,puts}=await fixture(t)
  const origin=ctx.origin
  for(let i=0;i<11;i++)await edit()
  assert.equal(puts(),11)
  await tick(2999)
  assert.equal(writes.length,0)
  await tick(1)
  assert.equal(writes.length,1)
  assert.equal(writes[0].data.thumb,undefined)
  assert.equal(origin.state.edit,11)
  assert.equal(ctx.files.dirty(),false)
  assert.equal(history.state.workspace.version,'v1')
  await edit()
  await tick(9000)
  assert.equal(writes.length,1)
  assert.deepEqual(await save('checkpoint','Copy'),{file:'Copy.humanoit',status:'saved'})
  assert.equal(writes[1].expected,null)
  assert.notEqual(writes[1].data.snapshot.hairHistoryId,ctx.s.hairHistoryId)
  assert.equal(ctx.origin,origin)
  assert.equal(origin.version,'v1')
  assert(ctx.files.dirty())
  assert.deepEqual(await save('flush'),{file,status:'saved'})
  assert.equal(writes[2].expected,'v1')
  assert.equal(writes[2].data.thumb,'thumb')
  await tick(30000)
  assert.equal(writes.length,3)
})
test('continuous edits reach maximum delay and switching origin during compression invalidates the write',async t=>{
  const {ctx,edit,tick,writes}=await fixture(t)
  for(let i=0;i<10;i++){await edit();await tick(2000)}
  assert.equal(writes.length,1)
  assert.equal(ctx.origin.state.edit,10)
  await edit()
  const gate=Promise.withResolvers()
  globalThis.pack=()=>gate.promise
  await tick(10000)
  ctx.origin={...ctx.origin}
  gate.resolve({})
  await settled()
  assert.equal(writes.length,1)
})
test('failed recovery and disk conflicts never acknowledge a save and newer edits survive a flush',async t=>{
  const {ctx,save,edit,tick,writes,notices}=await fixture(t)
  ctx.fail=true
  await assert.rejects(edit(),/could not be verified/)
  await tick(5000)
  assert.equal(writes.length,0)
  ctx.fail=false
  await edit()
  ctx.conflict=true
  await tick(3000)
  assert(notices.some(n=>n.includes('Autosave failed')))
  await assert.rejects(save('autosave'),/changed on disk/)
  assert.equal(ctx.origin.version,'v0')
  assert(ctx.files.dirty())
  ctx.conflict=false
  ctx.duringWrite=()=>ctx.s.edit++
  await assert.rejects(save('flush'),/Could not save/)
  assert.equal(ctx.origin.version,'v2')
  assert.equal(ctx.origin.state.edit,2)
  assert(ctx.files.dirty())
  assert(history.state.assistantRecovery)
})

test('revocation cancels an already acknowledged timer without discarding recovery',async t=>{
  const {ctx,edit,tick,writes}=await fixture(t)
  await edit()
  ctx.files.cancelAutosave()
  await tick(30000)
  assert.equal(writes.length,0)
  assert(ctx.files.dirty())
  assert(history.state.assistantRecovery)
})

test('continuous one-second edits cannot starve a slow 1.5-second archive at the deadline',async t=>{
  const {ctx,edit,tick,writes}=await fixture(t)
  let packs=0
  globalThis.pack=snapshot=>new Promise(resolve=>{
    packs++
    setTimeout(()=>resolve({snapshot}),1500)
  })
  for(let i=0;i<62;i++){
    await edit()
    await tick(1000)
    if(i===21){
      assert.equal(writes.length,1)
      assert.equal(ctx.origin.state.edit,20)
      assert.equal(ctx.s.edit,22)
      assert(ctx.files.dirty())
      assert.equal((await ctx.files.recovery.read(ctx.origin,ctx.s)).state.edit,22)
    }
  }
  assert.equal(packs,3)
  assert.deepEqual(writes.map(w=>w.expected),['v0','v1','v2'])
  assert.deepEqual(writes.map(w=>w.data.snapshot.edit),[20,40,60])
  await tick(10000)
  await tick(1500)
  assert.equal(ctx.origin.state.edit,62)
  assert.equal(ctx.files.dirty(),false)
})

test('a disconnected session or inline rename defers the timer without moving the file version',async t=>{
  const {ctx,edit,tick,writes}=await fixture(t)
  await edit()
  ctx.assistant.paired=false
  await tick(3000)
  assert.equal(writes.length,0)
  assert.equal(ctx.origin.version,'v0')
  ctx.assistant.paired=true
  document.activeElement={matches:selector=>selector==='.project-name'}
  await tick(500)
  assert.equal(writes.length,0)
  document.activeElement=null
  await tick(500)
  assert.equal(writes.length,1)
})

for(const action of ['undo','flush','revoke','switch']){
  test(action+' cancels a maximum-age snapshot despite a later acknowledged request',async t=>{
    const {ctx,edit,tick,writes,save}=await fixture(t)
    const gate=Promise.withResolvers(),pack=globalThis.pack
    globalThis.pack=(snapshot,thumb)=>thumb?pack(snapshot,thumb):gate.promise
    for(let i=0;i<20;i++){await edit();await tick(1000)}
    await edit()
    if(action==='undo'){
      ctx.s.edit=0
      ctx.files.recovery.changed()
      assert(!ctx.files.dirty())
    }
    if(action==='flush')await save('flush')
    if(action==='revoke')ctx.files.cancelAutosave()
    if(action==='switch')ctx.origin={...ctx.origin}
    gate.resolve({})
    await settled()
    await tick(30000)
    assert.deepEqual(writes.map(w=>w.data.snapshot.edit),action==='flush'?[21]:[])
  })
}

test('duplicated tabs fork recovery on first successful write and save only discards their own row',async t=>{
  const {ctx,edit,save,projectWorkspace}=await fixture(t)
  await edit()
  const a=history.state
  function duplicate(){
    const tab={...ctx,origin:{...ctx.origin},s:{...ctx.s},snapshot(){return structuredClone(this.s)}}
    tab.files=projectWorkspace(tab)
    tab.files.mark(ctx.origin.state)
    tab.files.recovery.resume(a.assistantRecovery)
    return tab
  }
  const discard=duplicate()
  discard.files.recovery.discard(discard.origin)
  await settled()
  history.state=a
  const tab=duplicate(),recovery=tab.files.recovery
  assert.equal((await recovery.read(tab.origin,tab.s)).state.edit,1)
  tab.s.edit=2
  ctx.fail=true
  recovery.changed()
  await recovery.flush()
  assert.equal(history.state.assistantRecovery,a.assistantRecovery)
  assert.equal((await recovery.read(tab.origin,tab.s)).state.edit,1)
  ctx.fail=false
  recovery.changed()
  await recovery.flush()
  const b=history.state
  assert.notEqual(b.assistantRecovery,a.assistantRecovery)
  history.state=a
  await save('autosave')
  assert.equal((await ctx.files.recovery.read(ctx.origin,ctx.s)).state.edit,1)
  await save('flush')
  await settled()
  history.state=b
  const reload=projectWorkspace(tab).recovery
  assert.equal((await reload.read(tab.origin,tab.s)).state.edit,2)
  assert.equal((await reload.read(ctx.origin,ctx.s)).conflict,true)
})
