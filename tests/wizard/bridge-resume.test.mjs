import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtemp,readdir,rm,stat} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {WebSocket} from 'ws'
import {createBridge} from '../../mcp/bridge.mjs'
import {pairedEditor} from '../../mcp/paired-editor.mjs'
import {mcpPorts} from '../../companion/ports.mjs'
import {endpoint,sign,signingKey,editorSuspend} from '../../src/automation/protocol.js'
import {editorSession} from '../../src/automation/session.js'
import {pairedTab} from './paired-tab.mjs'

const origin='http://127.0.0.1:5850'
const inspect='humanoit_inspect',poll='humanoit_wizard_poll'
const result={access:'inspect',panel:'Body',engine:'epic',busy:false,hairColor:null,garments:[]}

async function reservePort(){
  const server=createServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const port=server.address().port
  await new Promise(resolve=>server.close(resolve))
  return port
}

async function session(t){
  const port=await reservePort()
  const url='ws://127.0.0.1:'+port+endpoint
  const bridge=createBridge(origin,port)
  t.after(()=>bridge.close())
  const original=crypto.randomUUID()
  let key=original
  async function connect(secret=key){
    const socket=new WebSocket(url,{origin})
    await once(socket,'open')
    const nonce=crypto.randomUUID()
    socket.send(JSON.stringify({nonce}))
    const challenge=await receive(socket)
    assert.deepEqual(challenge,{signature:await sign(key,nonce,'bridge')})
    if(secret===key)key=await signingKey(await sign(key,nonce,'wizard-reload'))
    socket.send(JSON.stringify({signature:await sign(secret,nonce,'editor')}))
    return socket
  }
  const pairing=bridge.pair(original)
  const socket=await connect()
  await pairing
  async function replace(){
    key=crypto.randomUUID()
    const pairing=bridge.pair(key)
    const socket=await connect()
    await pairing
    return socket
  }
  return {bridge,url,socket,connect,original,replace}
}

async function receive(socket){
  const [message]=await once(socket,'message')
  return JSON.parse(message)
}

async function disconnect(socket,code=editorSuspend){
  socket.close(code)
  await once(socket,'close')
  await setImmediate()
}

async function respond(socket,request){
  const {name,id}=await receive(socket)
  assert.equal(name,inspect)
  socket.send(JSON.stringify({id,result}))
  assert.deepEqual(await request,result)
}

test('only a new read waits while the editor is closed, with a fresh secret on every connection',async t=>{
  const {bridge,url,socket,connect}=await session(t)
  const interrupted=assert.rejects(bridge.call('humanoit_open_panel',{panel:'Hair'}),/disconnected.*Poll/)
  assert.equal((await receive(socket)).name,'humanoit_open_panel')
  await disconnect(socket)
  await interrupted
  assert.throws(()=>bridge.call('humanoit_open_panel',{panel:'Body'}),/disconnected.*poll/)
  const wrong=new WebSocket(url,{origin:'https://example.org'})
  assert.match((await once(wrong,'error'))[0].message,/401/)
  const wizardId=crypto.randomUUID()
  const waiting=bridge.call(poll,{wizardId})
  assert.throws(()=>bridge.call(inspect,{}),/previous/)
  const second=await connect()
  const request=await receive(second)
  assert.equal(request.name,poll)
  assert.deepEqual(request.args,{wizardId})
  second.send(JSON.stringify({id:request.id,result:{id:wizardId,revision:3}}))
  assert.deepEqual(await waiting,{id:wizardId,revision:3})
  const extra=new WebSocket(url,{origin})
  assert.match((await once(extra,'error'))[0].message,/401/)
  await disconnect(second)
  const current=bridge.call(inspect,{})
  const third=await connect()
  const next=await receive(third)
  assert.equal(next.name,inspect)
  third.send(JSON.stringify({id:next.id,result}))
  assert.deepEqual(await current,result)
  await disconnect(third,1000)
  await assert.rejects(async()=>bridge.call(inspect,{}),/pair/i)
})

test('stale proofs, invalid frames and unverified disconnects do not revoke a suspended editor',async t=>{
  const {bridge,socket,url,connect,original}=await session(t)
  await disconnect(socket)
  const pending=bridge.call(inspect,{})
  const stale=await connect(original)
  await once(stale,'close')
  const other=new WebSocket(url,{origin})
  await once(other,'open')
  other.send('bad packet')
  await once(other,'close')
  const unpaired=new WebSocket(url,{origin})
  await once(unpaired,'open')
  await disconnect(unpaired,1000)
  await respond(await connect(),pending)
})

test('an unverified connection cannot hold the suspended listener indefinitely',async t=>{
  const {bridge,socket,url,connect}=await session(t)
  t.mock.timers.enable({apis:['setTimeout']})
  await disconnect(socket)
  const idle=new WebSocket(url,{origin})
  await once(idle,'open')
  const closed=once(idle,'close')
  t.mock.timers.tick(10000)
  await closed
  const read=bridge.call(inspect,{})
  await respond(await connect(),read)
})

test('aborting a waiting inspection leaves the listener available',async t=>{
  const {bridge,socket,connect}=await session(t)
  await disconnect(socket)
  const controller=new AbortController()
  const pending=assert.rejects(bridge.call(inspect,{},controller.signal),/cancelled/)
  controller.abort()
  await pending
  const retry=bridge.call(inspect,{})
  await respond(await connect(),retry)
})

test('an aborted sent read drains its reply without requiring pairing again',async t=>{
  const {bridge,socket}=await session(t)
  const controller=new AbortController()
  const pending=assert.rejects(bridge.call(inspect,{},controller.signal),/cancelled/)
  const {id}=await receive(socket)
  controller.abort()
  await pending
  assert.throws(()=>bridge.call(inspect,{}),/previous/)
  socket.send(JSON.stringify({id,result}))
  // Pong follows the reply on the same connection.
  socket.ping()
  await once(socket,'pong')
  await respond(socket,bridge.call(inspect,{}))
})

test('a timed out read leaves the editor paired beyond the original reload window',async t=>{
  const {bridge,socket,connect}=await session(t)
  t.mock.timers.enable({apis:['setTimeout']})
  const interrupted=assert.rejects(bridge.call(inspect,{}),/disconnected/)
  await receive(socket)
  await disconnect(socket)
  await interrupted
  const pending=assert.rejects(bridge.call(inspect,{}),/Timed out waiting/)
  t.mock.timers.tick(59999)
  assert.throws(()=>bridge.call(inspect,{}),/previous/)
  t.mock.timers.tick(1)
  await pending
  t.mock.timers.tick(24*60*60*1000)
  const retry=bridge.call(inspect,{})
  await respond(await connect(),retry)
})

test('an unexpected transport loss suspends the editor without replaying writes',async t=>{
  const {bridge,socket,connect}=await session(t)
  const write=assert.rejects(bridge.call('humanoit_open_panel',{panel:'Hair'}),/disconnected/)
  await receive(socket)
  socket.terminate()
  await write
  const retry=bridge.call(inspect,{})
  await respond(await connect(),retry)
})

test('a fresh pairing replaces a suspended listener and any pending read on the same port',async t=>{
  const {bridge,socket,replace}=await session(t)
  assert.throws(()=>bridge.pair(crypto.randomUUID()),/already connected/)
  const interrupted=assert.rejects(bridge.call(inspect,{}),/disconnected/)
  await receive(socket)
  await disconnect(socket)
  await interrupted
  const pending=assert.rejects(bridge.call(inspect,{}),/replaced/)
  const fresh=await replace()
  await pending
  await respond(fresh,bridge.call(inspect,{}))
})

test('a resumed peer cannot answer a fresh request with an earlier packet',async t=>{
  const {bridge,socket,connect}=await session(t)
  const first=bridge.call(inspect,{})
  const {id}=await receive(socket)
  const response=JSON.stringify({id,result})
  socket.send(response)
  await first
  await disconnect(socket)
  const rejected=assert.rejects(bridge.call(inspect,{}),/Invalid pairing or editor response/)
  const resumed=await connect()
  assert.notEqual((await receive(resumed)).id,id)
  resumed.send(response)
  await rejected
  assert.throws(()=>bridge.call(inspect,{}),/pair/)
})

test('missing pairing and occupied listener give different recovery instructions',async t=>{
  const bridge=createBridge(origin)
  t.after(()=>bridge.close())
  bridge.restore({load:()=>undefined})
  assert.throws(()=>bridge.call(inspect,{}),/No saved MCP pairing.*--profile.*Renew pairing and copy/)
  const server=createServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const port=server.address().port
  await bridge.restore({load:()=>({port,key:'1'.repeat(64)})})
  await assert.rejects(async()=>bridge.call(inspect,{}),/already in use.*existing assistant/)
  await assert.rejects(async()=>bridge.call(inspect,{}),/already in use/)
})

test('a tool result from an incompatible version is rejected without losing the authenticated link',async t=>{
  const {bridge,socket}=await session(t)
  const rejected=assert.rejects(bridge.call(inspect,{}),/Invalid editor result.*Do not replay/)
  const {id}=await receive(socket)
  socket.send(JSON.stringify({id,result:{...result,unknown:true}}))
  await rejected
  await respond(socket,bridge.call(inspect,{}))
})

test('a newer tool cannot switch off MCP, and renewal keeps an authorized scan revocable',async t=>{
  const {assistant,socket,code}=await pairedTab(t,editorSession,{files:{folderId:'fixture'},origin:{id:'fixture'}})
  const scan=assistant.scanSignal
  assert.equal(scan.aborted,false)
  const id=crypto.randomUUID()
  await socket.onmessage({data:JSON.stringify({id,name:'humanoit_future_tool',api:2,args:{}})})
  assert.equal(socket.last.id,id)
  assert.match(socket.last.error,/does not support/)
  assert.equal(assistant.paired,true)
  socket.onclose()
  assistant.replacePairing()
  assert.equal(scan.aborted,false)
  assert.ok(assistant.enabled&&assistant.control&&assistant.files&&assistant.capture)
  assert.equal(assistant.linked,false)
  assert.ok(!(await assistant.pairingLine()).includes(code))
  assistant.disable()
  assert.equal(scan.aborted,true)
})

test('a browser going away or closing without a status preserves the saved listener',async t=>{
  const {bridge,socket,connect}=await session(t)
  await disconnect(socket,1001)
  const first=bridge.call(inspect,{})
  const next=await connect()
  await respond(next,first)
  next.close()
  await once(next,'close')
  await setImmediate()
  const second=bridge.call(inspect,{})
  await respond(await connect(),second)
})

test('a cancelled write drops its socket and accepts inspection without pairing again',async t=>{
  const {bridge,socket,connect}=await session(t)
  const controller=new AbortController()
  const write=assert.rejects(bridge.call('humanoit_open_panel',{panel:'Hair'},controller.signal),/cancelled/)
  await receive(socket)
  const closed=once(socket,'close')
  controller.abort()
  await Promise.all([closed,write])
  const current=bridge.call(inspect,{})
  await respond(await connect(),current)
})

test('a sent command timing out keeps the listener available for recovery',async t=>{
  const {bridge,socket,connect}=await session(t)
  t.mock.timers.enable({apis:['setTimeout']})
  const command=assert.rejects(bridge.call(inspect,{}),/timed out/)
  await receive(socket)
  const closed=once(socket,'close')
  t.mock.timers.tick(12000)
  await Promise.all([closed,command])
  const current=bridge.call(inspect,{})
  await respond(await connect(),current)
})

test('restart credentials rotate per profile and origin, without storing a one-time code',async t=>{
  const home=await mkdtemp(join(tmpdir(),'humanoit-profile-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const port=mcpPorts[0],store=pairedEditor(origin,'one',home)
  assert.equal(store.save(port,crypto.randomUUID()),false)
  assert.deepEqual(await readdir(home),[])
  const first='1'.repeat(64),second='2'.repeat(64)
  assert.equal(store.save(port,first),true)
  assert.deepEqual(pairedEditor(origin,'one',home).load(),{port,key:first})
  assert.equal(pairedEditor(origin,'two',home).load(),undefined)
  assert.equal(pairedEditor('http://localhost:5850','one',home).load(),undefined)
  store.save(port,second)
  store.revoke(first)
  assert.deepEqual(store.load(),{port,key:second})
  const files=await readdir(home)
  assert.equal(files.length,1)
  const unwritable=pairedEditor(origin,'one',join(home,files[0]))
  assert.equal(unwritable.save(port,first),false)
  if(process.platform!=='win32')assert.equal((await stat(join(home,files[0]))).mode&0o077,0)
  store.revoke(second)
  assert.deepEqual(await readdir(home),[])
})

test('a later call listens again, with the current record, after the port was busy',async t=>{
  const old=createServer()
  old.listen(0,'127.0.0.1')
  await once(old,'listening')
  t.after(()=>old.close())
  const port=old.address().port
  const bridge=createBridge(origin,port)
  t.after(()=>bridge.close())
  let key=crypto.randomUUID()
  await bridge.restore({load:()=>({port,key}),save:()=>true,revoke(){}})
  await assert.rejects(async()=>bridge.call(inspect,{}),/already in use/)
  await assert.rejects(async()=>bridge.call(inspect,{}),/already in use.*existing assistant/)
  // The old process rotates the key, then exits.
  key=crypto.randomUUID()
  await new Promise(resolve=>old.close(resolve))
  await assert.rejects(async()=>bridge.call('humanoit_open_panel',{panel:'Hair'}),/disconnected.*poll/)
  const socket=new WebSocket('ws://127.0.0.1:'+port+endpoint,{origin})
  await once(socket,'open')
  const nonce=crypto.randomUUID()
  socket.send(JSON.stringify({nonce}))
  assert.deepEqual(await receive(socket),{signature:await sign(key,nonce,'bridge')})
  socket.send(JSON.stringify({signature:await sign(key,nonce,'editor')}))
  // The write that failed above is not replayed. The next request is this read.
  await respond(socket,bridge.call(inspect,{}))
})

test('an explicit disconnect is not resumed until a new record exists',async t=>{
  const port=await reservePort()
  const bridge=createBridge(origin,port)
  t.after(()=>bridge.close())
  // A store that cannot remove its record, as on a read-only host.
  let record={port,key:crypto.randomUUID()}
  const url='ws://127.0.0.1:'+port+endpoint
  async function connect(){
    let key=record.key
    const socket=new WebSocket(url,{origin})
    await once(socket,'open')
    const nonce=crypto.randomUUID()
    socket.send(JSON.stringify({nonce}))
    await receive(socket)
    socket.send(JSON.stringify({signature:await sign(key,nonce,'editor')}))
    return socket
  }
  await bridge.restore({load:()=>record,save:()=>false,revoke(){}})
  const read=bridge.call(inspect,{})
  const socket=await connect()
  await respond(socket,read)
  await disconnect(socket,1000)
  // The server's close event can follow the client's.
  await new Promise(resolve=>setTimeout(resolve,50))
  assert.throws(()=>bridge.call(inspect,{}),/ended this pairing/)
  await assert.rejects(once(new WebSocket(url,{origin}),'open'),/ECONNREFUSED/)
  record={port,key:crypto.randomUUID()}
  const resumed=bridge.call(inspect,{})
  await new Promise(resolve=>setTimeout(resolve,50))
  await respond(await connect(),resumed)
})
