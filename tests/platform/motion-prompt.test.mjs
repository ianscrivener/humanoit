import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer,request} from 'node:http'
import {randomUUID} from 'node:crypto'
import {registerHooks} from 'node:module'
import {once} from 'node:events'
import {webServer} from '../../deploy/web.mjs'
import {companionServer} from '../../companion/main.mjs'
import {pairing} from '../../companion/pairing.mjs'
import {promptedMotion} from '../../services/motion-prompt.mjs'

// The importer needs character tables. Hand its input back instead.
const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('/src/motion/external.js'))return {format:'module',shortCircuit:true,source:'export const readMotion=bytes=>Buffer.from(bytes)'}
  return next(url,ctx)
}})
await import('../../src/motion/prompted.js')
hooks.deregister()

async function listen(t,server,port=0){
  server.listen(port,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  return server.address().port
}
async function provider(t,handler){
  const seen=[]
  const server=createServer(async(req,res)=>{
    let body=''
    for await(const part of req)body+=part
    const {origin,authorization}=req.headers
    seen.push({method:req.method,url:req.url,origin,authorization,body})
    handler(req,res)
  })
  return {port:await listen(t,server),server,seen}
}
// The two ways to a provider. Each returns its address and the headers that a
// page there sends with a request.
async function local(t,port,wait){
  const server=webServer({motion:promptedMotion(port,wait)}),url='http://127.0.0.1:'+await listen(t,server)
  return {url,server,headers:{Origin:url,'Sec-Fetch-Site':'same-origin'},hostname:'127.0.0.1'}
}
async function website(t,port){
  const origin='https://editor.example',before=process.env.HUMANOIT_MOTION_PORT
  process.env.HUMANOIT_MOTION_PORT=port
  let server
  try{server=companionServer({origins:[origin],port:0,grants:pairing()})}
  finally{before===undefined?delete process.env.HUMANOIT_MOTION_PORT:process.env.HUMANOIT_MOTION_PORT=before}
  const url='http://127.0.0.1:'+await listen(t,server)
  const approval=await (await fetch(url+'/connect?'+new URLSearchParams({origin,nonce:randomUUID()}))).text()
  assert.match(approval,/send prompts to a motion provider on this computer/)
  const {token}=await (await fetch(url+'/v1/approve',{method:'POST',
    headers:{Origin:url,'X-Humanoit-Approval':approval.match(/'X-Humanoit-Approval':'([\w-]+)'/)[1]}})).json()
  return {url,headers:{Origin:origin,'Sec-Fetch-Site':'cross-site',Authorization:'Bearer '+token},hostname:'editor.example'}
}
// Run the editor's own code as a page would, afresh for every visit. Outside
// a browser build it sends both kinds of request the same way.
const {fetch}=globalThis
let visits=0
function visit(t,{url,headers,hostname}){
  t.after(()=>{globalThis.fetch=fetch;delete globalThis.location})
  globalThis.location={hostname}
  globalThis.fetch=(path,options)=>fetch(url+path,{...options,headers:{...headers,...options?.headers}})
  return import('../../src/motion/prompted.js?'+ ++visits)
}
const json={'Content-Type':'application/json'}
const answer=(res,code,body)=>res.writeHead(code,json).end(JSON.stringify(body))
const clip=Buffer.from('glTF\0\xff\r\n','latin1')

for(const [name,entry] of Object.entries({'the local editor':local,'Companion':website})){
  test('a prompt goes through '+name+' and its clip comes back unchanged',async t=>{
    // A wrong content type must not turn an answer into a page.
    const {port,seen}=await provider(t,(req,res)=>res.writeHead(200,{'Content-Type':'text/html'}).end(req.method==='POST'?clip:'{"ready":true}'))
    const at=await entry(t,port)
    const status=await fetch(at.url+'/motion-prompt/status',{headers:at.headers})
    assert.equal(status.headers.get('content-type'),'application/json')
    const made=await fetch(at.url+'/motion-prompt/motions',{method:'POST',headers:{...json,...at.headers},body:'{}'})
    assert.equal(made.headers.get('content-type'),'model/gltf-binary')
    assert.equal(made.headers.get('x-content-type-options'),'nosniff')
    const {promptStatus,makeMotion}=await visit(t,at)
    assert.deepEqual(await promptStatus(),{state:'ready'})
    assert.deepEqual(await makeMotion('waves',4),clip)
    const sent=(method,url,body)=>({method,url,origin:undefined,authorization:undefined,body})
    assert.deepEqual(seen,[sent('GET','/status',''),sent('POST','/motions','{}'),
      sent('GET','/status',''),sent('POST','/motions','{"prompt":"waves","seconds":4}')])
  })
  test('nothing else reaches a provider through '+name,async t=>{
    const {port,seen}=await provider(t,(_,res)=>res.end())
    const {url,headers}=await entry(t,port)
    const send=(path,options)=>fetch(url+'/motion-prompt/'+path,{method:'POST',body:'{}',...options,headers:{...json,...headers,...options?.headers}}).then(r=>r.status)
    assert.equal(await send('motions',{headers:{Origin:'https://example.com'}}),403)
    assert.equal(await send('motions',{headers:{'Content-Type':'text/plain'}}),403)
    assert.equal(await send('motions',{body:'x'.repeat(8193)}),413)
    assert.equal(await send('motions',{body:'x'.repeat(200000)}),413)
    assert.equal(await send('status'),entry===local?404:405)
    for(const path of ['..%2fsecret','status/','status?x','motions/1'])
      assert.equal(await send(path,{method:'GET',body:undefined}),404)
    // A page that points its own name at this computer keeps that name, and
    // counts as the same origin.
    for(const host of ['example.com','example.localhost','127.0.0.1.example.com','localhost.example.com:80']){
      const own=entry===local?{Origin:'http://'+host}:{}
      const [reply]=await once(request(url+'/motion-prompt/status',{headers:{...headers,...own,Host:host}}).end(),'response')
      assert.equal(reply.resume().statusCode,403)
    }
    assert.equal(seen.length,0)
  })
  test('a provider that stops can be started again behind '+name,async t=>{
    const gone=createServer(),port=await listen(t,gone)
    gone.close();await once(gone,'close')
    const {promptStatus,makeMotion}=await visit(t,await entry(t,port))
    assert.deepEqual(await promptStatus(),{state:'off'})
    await assert.rejects(makeMotion('waves',4),{status:503,message:'The motion provider is not running.'})
    await listen(t,createServer((req,res)=>res.end(req.method==='POST'?clip:'{"ready":true,"error":null}')),port)
    assert.deepEqual(await promptStatus(),{state:'ready'})
    assert.deepEqual(await makeMotion('waves',4),clip)
  })
  test('a prompt that nobody waits for is dropped by '+name,async t=>{
    const {port,server}=await provider(t,()=>{})
    const {url,headers}=await entry(t,port),leave=new AbortController()
    const made=fetch(url+'/motion-prompt/motions',{method:'POST',headers:{...json,...headers},body:'{}',signal:leave.signal})
    const [,res]=await Promise.race([once(server,'request'),made]),closed=once(res,'close')
    leave.abort()
    await assert.rejects(made)
    await closed
  })
}

test('Companion asks for a connection first, and says that it passes prompts on',async t=>{
  const {port,seen}=await provider(t,(_,res)=>res.end())
  const {url,headers:{Authorization,...headers}}=await website(t,port)
  for(const [method,path] of [['GET','status'],['POST','motions']])
    assert.equal((await fetch(url+'/motion-prompt/'+path,{method,headers:{...json,...headers}})).status,401)
  assert.equal(seen.length,0)
  // Browsers ask before they send a prompt to another address.
  const ask=method=>fetch(url+'/motion-prompt/motions',{method:'OPTIONS',headers:{...headers,
    'Access-Control-Request-Method':method,'Access-Control-Request-Headers':'authorization,content-type'}}).then(r=>r.status)
  assert.equal(await ask('POST'),204)
  assert.equal(await ask('GET'),403)
  // Older versions reject a status request for a feature they do not know.
  const status=await fetch(url+'/v1/status?feature=connection',{headers:{...headers,Authorization}})
  assert.equal((await status.json()).capabilities.connection.motion,1)
})
test('the panel can tell what is wrong with a provider',async t=>{
  let reply
  const {port}=await provider(t,(_,res)=>reply(res))
  let {promptStatus,makeMotion}=await visit(t,await local(t,port))
  const status=async handler=>{reply=handler;return promptStatus()}
  const message=async handler=>{reply=handler;return makeMotion('waves',4).then(()=>'made',e=>e.status+' '+e.message)}
  assert.deepEqual(await status(res=>answer(res,200,{ready:false,error:null})),{state:'loading'})
  assert.deepEqual(await status(res=>answer(res,200,{ready:false})),{state:'loading'})
  assert.deepEqual(await status(res=>answer(res,200,{ready:false,error:'Out of memory.'})),{state:'failed',error:'Out of memory.'})
  assert.deepEqual(await status(res=>answer(res,500,{error:'Out of memory.'})),{state:'failed',error:'Out of memory.'})
  // Only a real yes or no counts, or the panel would wait for ever or offer
  // Make too soon.
  for(const body of [{},{ready:'false'},{ready:1},{ready:null},{error:'Out of memory.'},{ready:true,error:7},{ready:false,error:{}},[],null,'ready'])
    assert.deepEqual(await status(res=>answer(res,200,body)),{state:'invalid'},JSON.stringify(body))
  // Nor does another program on the port.
  for(const handler of [res=>res.end('<html>'),res=>res.writeHead(302).end('<html>'),res=>res.writeHead(404).end('<html>')])
    assert.deepEqual(await status(handler),{state:'invalid'})
  assert.equal(await message(res=>answer(res,400,{error:'Use at most 8 actions.'})),'400 Use at most 8 actions.')
  assert.match(await message(res=>answer(res,422,{error:{code:7}})),/^422 .*an error \(422\)/)
  assert.match(await message(res=>res.destroy()),/^502 .*stopped/)
  assert.match(await message(res=>{res.writeHead(200,{'Content-Length':100}).write('glTF');setTimeout(()=>res.destroy(),20)}),/stopped/)
  for(const body of ['','<html>'])assert.match(await message(res=>res.end(body)),/not return a GLB/)
  // Nobody waits for ever. A provider that makes one clip at a time cannot
  // answer meanwhile, and an answer may never end.
  const editor=await local(t,port,{status:500,motions:500})
  const trickle=res=>{const drip=setInterval(()=>res.write(' '),20);res.on('close',()=>clearInterval(drip))};
  ({promptStatus,makeMotion}=await visit(t,editor))
  assert.deepEqual(await status(()=>{}),{state:'loading'})
  assert.deepEqual(await status(trickle),{state:'invalid'})
  assert.match(await message(()=>{}),/^504 .*too long/)
  assert.match(await message(trickle),/stopped/)
  // The provider is not to blame for an editor that has stopped.
  editor.server.close();editor.server.closeAllConnections()
  assert.deepEqual(await promptStatus(),{state:'lost'})
})
test('a copy of the editor without the route goes to Companion instead',async t=>{
  const {port}=await provider(t,(_,res)=>res.end('{"ready":true}'))
  const companion=await website(t,port)
  // Some hosts answer every unknown path with a page.
  for(const copy of [webServer(),createServer((_,res)=>res.writeHead(200,{'Content-Type':'text/html'}).end('<html>'))]){
    const {promptStatus}=await visit(t,{...companion,hostname:'localhost'})
    const url='http://127.0.0.1:'+await listen(t,copy),{fetch:next}=globalThis
    let asked=0
    globalThis.fetch=(path,options)=>asked++?next(path,options):fetch(url+path,options)
    assert.deepEqual(await promptStatus(),{state:'ready'})
    assert.equal(asked,2)
    // The next check does not ask the copy again.
    assert.deepEqual(await promptStatus(),{state:'ready'})
    assert.equal(asked,3)
  }
})
