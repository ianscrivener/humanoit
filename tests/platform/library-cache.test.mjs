import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createLibraryReader,directFile} from '../../src/platform/library-cache.js'

const pin=data=>({bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')})
function fixture(request){
  const data=new Map(),activity=[]
  const cache={
    match:key=>data.get(key)?.clone(),
    put:(key,response)=>data.set(key,response),
    delete:key=>data.delete(key)
  }
  const options={open:async()=>cache,request,notify:title=>{activity.push(title);return ()=>activity.pop()}}
  return {options,cache,data,activity,read:createLibraryReader(options)}
}

test('simultaneous consumers share a transfer, receive separate buffers and can reopen offline',async()=>{
  const record=pin('abc'),calls=[]
  const {read,options,activity}=fixture(async(path,init)=>{
    calls.push(path)
    assert.equal(init.redirect,'error')
    assert.equal(init.credentials,'omit')
    return new Response('abc')
  })
  const [a,b]=await Promise.all([read(record,'Demo'),read(record,'Demo')])
  structuredClone(a,{transfer:[a]})
  assert.equal(new TextDecoder().decode(b),'abc')
  assert.deepEqual(calls,['/library/'+record.sha256])
  const offline=createLibraryReader({...options,request:()=>assert.fail('unexpected request')})
  assert.deepEqual(await offline(record),b)
  assert.deepEqual(activity,[])
})

test('corrupt and truncated downloads never enter the cache, and a poisoned cache is repaired',async()=>{
  const responses=['bad','xy','xxxx','abc','abc']
  const {read,data,activity}=fixture(async()=>new Response(responses.shift()))
  for(let i=0;i<3;i++)await assert.rejects(read(pin('abc')),/download/)
  assert.equal(data.size,0)
  const good=await read(pin('abc'))
  data.set('/library/'+pin('abc').sha256,new Response('bad'))
  assert.deepEqual(await read(pin('abc')),good)
  assert.equal(responses.length,0)
  assert.deepEqual(activity,[])
})

test('cancelling a panel cannot cancel another user of the same download',async()=>{
  let count=0
  const {read}=fixture(async()=>{count++;return new Response('abc')})
  const controller=new AbortController()
  const one=read(pin('abc'),'face',controller.signal)
  const two=read(pin('abc'),'face')
  controller.abort()
  await assert.rejects(one,{name:'AbortError'})
  assert.equal((await two).byteLength,3)
  assert.equal(count,1)
})

test('a blocked or full cache still permits editing, and old private study keys cannot use this route',async()=>{
  const {cache,options,read}=fixture(async()=>new Response('abc'))
  cache.put=()=>{throw Error('quota')}
  const blocked=createLibraryReader({...options,open(){throw Error('blocked')}})
  assert.deepEqual(await read(pin('abc')),await blocked(pin('abc')))
  assert.throws(()=>directFile('Addons/footsie2/fit.bin'),/Unknown/)
  assert.throws(()=>directFile('Addons/faces/unknown.face'),/Unknown/)
})

test('missing local face files explain setup while hosted failures keep the network hint',async t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'location')
  t.after(()=>{if(original)Object.defineProperty(globalThis,'location',original);else delete globalThis.location})
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:502}))
  const {directFile}=await import('../../src/platform/library-cache.js?missing-face')
  globalThis.location={hostname:'localhost'}
  await assert.rejects(directFile('Addons/faces/sora-05.face'),/npm run setup:local -- --faces-only/)
  await assert.rejects(directFile('Addons/faces/lexi.face'),/npm run setup:local -- --faces-only/)
  globalThis.location.hostname='humanoit.dev'
  await assert.rejects(directFile('Addons/faces/sora-05.face'),/Check your connection/)
})
