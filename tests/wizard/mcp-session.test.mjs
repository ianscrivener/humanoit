import assert from 'node:assert/strict'
import test from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {sign} from '../../src/automation/protocol.js'
import {editorSession} from '../../src/automation/session.js'
import {preference} from '../../src/automation/session-store.js'

async function settle(){
  for(let i=0;i<20;i++)await setImmediate()
}

// The session store keeps its database open, so all tests share one.
const rows=new Map()
// Transactions complete in the order of their creation, as in IndexedDB.
const db={transaction(){
  const tx={objectStore:()=>({
    get:key=>request(()=>rows.get(key)),
    put:(row,key)=>request(()=>{rows.set(key,row)}),
    delete:key=>request(()=>{rows.delete(key)})
  })}
  function request(run){
    const result={}
    queueMicrotask(()=>{result.result=run();tx.oncomplete()})
    return result
  }
  return tx
}}
// One browser: preferences, keys and locks are shared by every tab and reload.
function browser(t){
  rows.clear()
  const prefs=new Map(),held=new Map(),sockets=[]
  const set=(key,value)=>{
    const original=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true,writable:true})
    t.after(()=>original?Object.defineProperty(globalThis,key,original):delete globalThis[key])
  }
  class TabSocket{
    static OPEN=1
    static CLOSING=2
    readyState=1
    constructor(){sockets.push(this)}
    send(data){this.last=JSON.parse(data)}
    close(code){this.readyState=3;this.code=code}
  }
  set('indexedDB',{open(){
    const request={result:db}
    queueMicrotask(()=>request.onsuccess())
    return request
  }})
  set('navigator',{locks:{request(name,options,callback){
    if(!callback)[callback,options]=[options,{}]
    const tail=held.get(name)
    if(tail&&options.ifAvailable)return Promise.resolve(callback(null))
    const next=(tail??Promise.resolve()).then(()=>callback({name}))
    held.set(name,next)
    next.then(()=>{if(held.get(name)===next)held.delete(name)})
    return next
  }}})
  set('localStorage',{getItem:key=>prefs.get(key),setItem:(key,value)=>prefs.set(key,value),removeItem:key=>prefs.delete(key)})
  set('location',{origin:'http://127.0.0.1:5850',pathname:'/editor'})
  set('document',{querySelector:()=>null})
  set('WebSocket',TabSocket)
  // The session starts to listen for events in the window that creates it.
  function tab(origin,state={engine:'epic',preset:'neutral'}){
    const window=new EventTarget()
    set('window',window)
    const ctx={files:{folderId:'fixture'},origin,s:state}
    return {ctx,window,assistant:editorSession(ctx)}
  }
  const saved=()=>JSON.parse(prefs.get(preference))
  async function handshake(secret){
    const socket=sockets.at(-1)
    socket.onopen()
    await socket.onmessage({data:JSON.stringify({signature:await sign(secret,socket.last.nonce,'bridge')})})
    return socket
  }
  async function pair(tab){
    const line=await tab.assistant.pairingLine()
    const code=line.match(/with code ([a-f0-9-]+)/)[1]
    t.mock.timers.tick(2000)
    await handshake(code)
    assert.equal(tab.assistant.paired,true)
    return {line,code}
  }
  // Reload: the old page goes away and a new one restores from storage.
  async function reload(old,origin,state){
    old.window.dispatchEvent(new Event('pagehide'))
    const next=tab(origin,state)
    await next.assistant.restore()
    await settle()
    return next
  }
  t.mock.timers.enable({apis:['setTimeout']})
  return {tab,saved,pair,reload,rows}
}
const profile=line=>line.match(/--profile=([a-f0-9-]+)/)[1]

test('disable, enable and renew keep the profile and still need a new code',async t=>{
  const {tab,saved,pair,rows}=browser(t)
  const page=tab({id:'one'})
  page.assistant.enable(true,null)
  const first=await pair(page)
  const link=saved().link,key=rows.get(link).key
  page.assistant.disable()
  await settle()
  assert.equal(rows.has(link),false)
  page.assistant.enable(true,null)
  await settle()
  const second=await pair(page)
  assert.equal(profile(second.line),profile(first.line))
  assert.notEqual(second.code,first.code)
  assert.notEqual(rows.get(link).key,key)
  page.assistant.replacePairing()
  await settle()
  const third=await pair(page)
  assert.equal(profile(third.line),link)
  assert.notEqual(third.code,second.code)
  // The deletion of the old key did not remove the new one.
  assert.equal(rows.has(link),true)
  assert.match(third.line,/register this one permanently/)
})

test('renewing a disconnected pairing gets the lock again after the release',async t=>{
  const {tab,saved,pair,reload}=browser(t)
  let page=tab({id:'one'})
  page.assistant.enable(true,null)
  await settle()
  await pair(page)
  page=await reload(page,{id:'one'})
  assert.equal(page.assistant.linked,true)
  page.assistant.replacePairing()
  await settle()
  await pair(page)
  // The new run owns the lock, so another tab cannot resume it.
  const other=tab({id:'one'})
  await other.assistant.restore()
  await settle()
  assert.equal(other.assistant.enabled,false)
  assert.equal(other.assistant.status,'MCP is active in another editor tab')
  assert.equal(saved().enabled,true)
})

test('enabling in a second tab stops the first one',async t=>{
  const {tab,pair,saved,rows}=browser(t)
  const one=tab({id:'one'})
  one.assistant.enable(true,null)
  await pair(one)
  const link=saved().link
  const two=tab({id:'two'})
  two.assistant.enable(true,null)
  await two.assistant.pairingLine()
  const ticket=rows.get(link)
  assert.ok(ticket)
  // Before the storage event arrives, the old tab cannot replace the new key.
  await one.assistant.rememberProject()
  assert.equal(rows.get(link),ticket)
  one.window.dispatchEvent(Object.assign(new Event('storage'),{key:preference}))
  assert.equal(saved().link,link)
  assert.equal(one.assistant.enabled,false)
  assert.equal(one.assistant.status,'MCP settings changed in another tab')
  assert.equal(two.assistant.enabled,true)
})

test('preferences without a run ID still restore',async t=>{
  const {tab,pair,saved,reload}=browser(t)
  const page=tab({id:'one'})
  page.assistant.enable(true,null)
  await pair(page)
  const {run,...old}=saved()
  localStorage.setItem(preference,JSON.stringify(old))
  const next=await reload(page,{id:'one'})
  next.window.dispatchEvent(Object.assign(new Event('storage'),{key:preference}))
  assert.equal(next.assistant.enabled,true)
  assert.equal(next.assistant.linked,true)
})

const file={file:'a.humanoit',folderId:'fixture',version:'1',updated:1}
for(const [kind,origin,revised,other] of [
  ['file',file,{...file,version:'2',updated:2},{...file,file:'b.humanoit'}],
  ['browser save',{id:'one',updated:1},{id:'one',updated:2},{id:'two',updated:1}]
])test('a new revision of the same '+kind+' keeps the pairing, another project does not',async t=>{
  const {tab,pair,reload}=browser(t)
  const page=tab({...origin})
  page.assistant.enable(true,null)
  await pair(page)
  const same=await reload(page,revised)
  assert.equal(same.assistant.linked,true)
  const different=await reload(same,other)
  assert.equal(different.assistant.enabled,true)
  assert.equal(different.assistant.linked,false)
})

test('a first save while the assistant is away keeps the pairing',async t=>{
  const {tab,pair,reload}=browser(t)
  const page=tab({state:{name:'Untitled'},fresh:true})
  page.assistant.enable(true,null)
  await pair(page)
  const socket=await reload(page,{state:{name:'Untitled'},fresh:true})
  assert.equal(socket.assistant.linked,true)
  Object.assign(socket.ctx.origin,file)
  await socket.assistant.rememberProject()
  const next=await reload(socket,{...file})
  assert.equal(next.assistant.linked,true)
})

test('a pairing follows the user to another project only when the setting is on',async t=>{
  const {tab,pair,reload,saved}=browser(t)
  const page=tab({id:'one'})
  assert.equal(page.assistant.projects,false)
  page.assistant.setPermission('projects',true)
  assert.equal(page.assistant.enabled,false)
  page.assistant.enable(true,null)
  assert.equal(page.assistant.projects,true)
  await pair(page)
  // Open another project in the same tab.
  page.assistant.leaveProject()
  assert.equal(page.assistant.enabled,false)
  page.ctx.origin={id:'two'}
  await page.assistant.restore()
  await settle()
  assert.equal(page.assistant.linked,true)
  assert.equal(page.assistant.control,true)
  const next=await reload(page,{id:'three'})
  assert.equal(next.assistant.linked,true)
  // Renew keeps the choice.
  next.assistant.replacePairing()
  await settle()
  await pair(next)
  assert.equal(saved().projects,true)
  next.assistant.setPermission('projects',false)
  assert.equal(next.assistant.paired,true)
  const same=await reload(next,{id:'three'})
  assert.equal(same.assistant.linked,true)
  const other=await reload(same,{id:'four'})
  assert.equal(other.assistant.linked,false)
})

test('project file access does not follow the pairing to another folder',async t=>{
  const {tab,pair}=browser(t)
  const page=tab({id:'one'})
  page.assistant.setPermission('projects',true)
  page.assistant.enable(true,null,{files:true})
  await pair(page)
  page.assistant.leaveProject()
  page.ctx.origin={id:'two'}
  page.ctx.files.folderId='other'
  await page.assistant.restore()
  await settle()
  assert.equal(page.assistant.linked,true)
  assert.equal(page.assistant.files,false)
})
