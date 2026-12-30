import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {test} from 'node:test'
import {companionObject,hostedDownload} from '../../deploy/bucket.mjs'
import {webServer} from '../../deploy/web.mjs'
import {publishArchive} from '../../scripts/publish-companion.mjs'
import {companionCommand} from '../../src/platform/web/install-command.js'

const bytes=Buffer.from('test package')
const sha256=createHash('sha256').update(bytes).digest('hex')
const file='humanoit-companion-cli-'+sha256.slice(0,16)+'.zip'
const item={platform:'cli',arch:'any',size:bytes.length,sha256,file}
const manifest={protocol:1,downloads:[item]}
const config={bucketName:'test-bucket',region:'auto',endpoint:'https://t3.storageapi.dev',
  accessKeyId:'id-for-testing',secretAccessKey:'synthetic-only',urlStyle:'virtual-host'}
const env={AWS_S3_BUCKET_NAME:config.bucketName,AWS_DEFAULT_REGION:config.region,AWS_ENDPOINT_URL:config.endpoint,
  AWS_ACCESS_KEY_ID:config.accessKeyId,AWS_SECRET_ACCESS_KEY:config.secretAccessKey}

test('Railway signs only the current CLI release and never puts a signed URL into the clipboard',async t=>{
  const download=hostedDownload(env,manifest)
  const server=webServer(download)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  const route=origin+'/companion/'+file
  for(const platform of ['macos','windows','linux']){
    const {command}=companionCommand(manifest,origin,platform)
    assert(command.includes(route))
    assert.match(command,/--proto-redir ['"]?=https['"]? --max-redirs 1/)
    assert(!/storageapi|X-Amz|synthetic-only|id-for-testing/i.test(command))
  }
  let lastSignature
  for(const method of ['GET','HEAD']){
    const result=await fetch(route+'?key=another-file',{method,redirect:'manual'})
    assert.equal(result.status,307)
    assert.match(result.headers.get('cache-control'),/no-store/)
    const url=new URL(result.headers.get('location'))
    assert.equal(url.origin,'https://test-bucket.t3.storageapi.dev')
    assert.equal(url.pathname,'/companion/'+file)
    assert.equal(url.searchParams.get('X-Amz-Expires'),'300')
    assert(!url.href.includes('synthetic-only'))
    assert(!url.href.includes('another-file'))
    const signed=url.searchParams.get('X-Amz-Signature')
    assert.match(signed,/^[a-f0-9]{64}$/)
    assert.notEqual(signed,lastSignature)
    lastSignature=signed
  }
  assert.equal((await fetch(route,{method:'POST'})).status,405)
  for(const path of ['/companion/humanoit-companion-cli-0000000000000000.zip','/companion/other.zip','/deploy/web.mjs']){
    const res=await fetch(origin+path,{redirect:'manual'})
    assert.equal(res.status,404)
    assert(!res.headers.has('location'))
  }
})

test('reject incomplete bucket config, foreign endpoints and non-release paths',async()=>{
  assert.throws(()=>hostedDownload({},manifest))
  for(const patch of [{endpoint:'https://unrelated.test'},{endpoint:'http://t3.storageapi.dev'},{bucketName:'../../x'},{urlStyle:'none'}])
    assert.throws(()=>companionObject({...config,...patch},file))
  for(const patch of [{file:'../other'},{file:'humanoit-companion-cli-0123456789abcdef.zip'},{sha256:'bad'}])
    assert.throws(()=>hostedDownload(env,{...manifest,downloads:[{...item,...patch}]}))
  const object=companionObject({...config,urlStyle:'path'},file)
  assert.equal(new URL(await object.location('GET')).pathname,'/test-bucket/companion/'+file)
  await assert.rejects(object.location('PUT'))
})

test('publish checks existing objects, writes only missing bytes and verifies the downloaded release',async()=>{
  const calls=[]
  let head=404,put=200,download=bytes
  const object={
    async request(method,init){
      calls.push(method)
      if(method==='HEAD')return new Response(null,{status:head})
      assert.equal(init.headers['If-None-Match'],'*')
      assert.equal(init.headers['x-amz-content-sha256'],sha256)
      assert.deepEqual(init.body,bytes)
      return new Response(null,{status:put})
    },
    location:async method=>{assert.equal(method,'GET');return 'https://storage.test/file'}
  }
  const request=async(url,opts)=>{
    calls.push('GET')
    assert.equal(opts.redirect,'error')
    return new Response(download,{headers:{'Content-Length':String(download.length)}})
  }
  const publish=(archive=bytes)=>publishArchive(object,item,archive,request)
  await publish()
  assert.deepEqual(calls.splice(0),['HEAD','PUT','GET'])
  head=200
  await publish()
  assert.deepEqual(calls.splice(0),['HEAD','GET'])
  download=Buffer.alloc(bytes.length)
  await assert.rejects(publish(),/does not match/)
  assert.deepEqual(calls.splice(0),['HEAD','GET'])
  head=403
  await assert.rejects(publish(),/HTTP 403/)
  assert.deepEqual(calls.splice(0),['HEAD'])
  head=404
  put=500
  await assert.rejects(publish(),/HTTP 500/)
  assert.deepEqual(calls.splice(0),['HEAD','PUT'])
  await assert.rejects(publish(download),/changed/)
  assert.deepEqual(calls,[])
})

test('browser character hosting requires an explicit release and verifies even named worker inputs',async t=>{
  const {characterHost}=await import('../../deploy/character.mjs')
  const files=Object.fromEntries(['model.json','calibration.bin','pose.student','body.student',
    'face.student','skinning.student','detail.student','layout.bin','lining.bin','studio/epic.ao',
    'studio/epic.skin','foot.gz','makeup-Test.gz'].map(key=>[key,{bytes:bytes.length,sha256}]))
  const revision=createHash('sha256').update(JSON.stringify(files)).digest('hex')
  const release={version:1,revision,files}
  assert.equal(hostedDownload(env,manifest).character,undefined)
  assert.throws(()=>hostedDownload({...env,HUMANOIT_CHARACTER_MANIFEST:'{}'},manifest))
  assert.equal(typeof hostedDownload({...env,HUMANOIT_CHARACTER_MANIFEST:JSON.stringify(release)},manifest).character,'function')
  let body=bytes
  const requests=[]
  const character=characterHost(release,async(key,method)=>{
    requests.push([key,method])
    return new Response(method==='HEAD'?null:body,{headers:{'Content-Length':body.length}})
  })
  const server=webServer({character})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const get=(name,method='GET')=>fetch('http://127.0.0.1:'+server.address().port+'/character/'+name,{method})
  assert.deepEqual(await (await get('manifest.json')).json(),release)
  for(const name of ['unknown','body.student','a'.repeat(64)])assert.equal((await get(name)).status,404)
  assert.equal(requests.length,0)
  assert.equal((await get(sha256,'HEAD')).status,200)
  assert.equal(await (await get(sha256)).text(),bytes.toString())
  assert.equal(await (await get('pose.student')).text(),bytes.toString())
  assert.deepEqual(requests,['HEAD','GET','GET'].map(method=>['character/'+sha256,method]))
  body=Buffer.alloc(bytes.length)
  assert.equal((await get('model.json')).status,502)
  body=Buffer.alloc(1)
  assert.equal((await get(sha256)).status,502)
})

test('existing tabs and fitted editors keep separate manifests, worker aliases and object allowlists',async t=>{
  const release=tag=>{
    const files=Object.fromEntries(['model.json','calibration.bin','pose.student','body.student','face.student',
      'skinning.student','detail.student','layout.bin','lining.bin','studio/epic.ao','studio/epic.skin','foot.gz']
      .map(name=>[name,{bytes:1,sha256:createHash('sha256').update(tag+name).digest('hex')}]))
    return {version:1,files,revision:createHash('sha256').update(JSON.stringify(files)).digest('hex')}
  }
  const original=release('original'),fitted=release('fitted')
  const config={...env,HUMANOIT_CHARACTER_MANIFEST:JSON.stringify(original),HUMANOIT_FITTED_CHARACTER_MANIFEST:JSON.stringify(fitted)}
  const server=webServer(hostedDownload(config,manifest))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port+'/character/'
  const request=globalThis.fetch
  const keys=[]
  t.mock.method(globalThis,'fetch',async req=>{
    keys.push(new URL(req.url).pathname)
    return new Response(null,{headers:{'content-length':'1'}})
  })
  for(const [prefix,own,other] of [['',original,fitted],['fitted/',fitted,original]]){
    const get=(name,method='GET')=>request(origin+prefix+name,{method})
    assert.deepEqual(await (await get('manifest.json')).json(),own)
    assert.equal((await get(other.files['model.json'].sha256)).status,404)
    for(const name of ['model.json','calibration.bin','pose.student']){
      assert.equal((await get(name,'HEAD')).status,200)
      assert.equal(keys.at(-1),'/character/'+own.files[name].sha256)
    }
  }
})
