import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {registerHooks} from 'node:module'
import {deflateSync} from 'fflate'
import {managed,modelRoute} from '../../services/package-catalog.mjs'
import files from '../../services/pack-files.json' with {type:'json'}

test('Calf loads the direct feature with an empty inventory and can retry after failure',async t=>{
  // One triangle. Pin the converted bytes, not the size of the publisher download.
  const triangle=name=>deflateSync(Buffer.concat([
    Buffer.from('LEG1'+name+'\0'),Buffer.from([3,0,0,0,3,0,0,0]),Buffer.alloc(18),Buffer.from([0,0,1,0,2,0])
  ]))
  const bytes=triangle('test'),other=triangle('rest')
  assert.equal(other.length,bytes.length) // Decodable, but the wrong digest.
  const pin=files[managed.lowerLeg.key],saved={...pin}
  pin.bytes=bytes.length
  pin.sha256=createHash('sha256').update(bytes).digest('hex')
  const hooks=registerHooks({load(url,context,next){
    const result=next(url,context)
    if(/\/platform\/(host|library-cache)\.js$/.test(url))
      return {...result,source:"import.meta.env={MODE:'web',HUMANOIT_WEB_LIBRARY:true};\n"+result.source}
    return result
  }})
  t.after(()=>{hooks.deregister();Object.assign(pin,saved)})
  const path='library/'+pin.sha256
  let reply
  const requests=t.mock.method(globalThis,'fetch',async()=>reply?new Response(reply):new Response(null,{status:404}))
  const {setPackageInventory}=await import('../../src/platform/pack-reader.js')
  const {installCompanion}=await import('../../src/platform/companion.js')
  t.after(()=>installCompanion(undefined))
  const {legAtlas}=await import('../../src/platform/leg-atlas.js')
  const {webObjects}=await import('../../services/feature-objects.mjs')
  setPackageInventory([])
  assert.equal(webObjects.get(path).bytes,bytes.length)
  assert.equal(requests.mock.callCount(),0)
  assert.equal(await legAtlas(),undefined)
  assert.equal(requests.mock.calls[0].arguments[0],'/'+path)
  reply=other
  assert.equal(await legAtlas(),undefined)
  reply=bytes
  const [left,right]=await Promise.all([legAtlas(),legAtlas()])
  assert.ok(left.has('test'))
  assert.equal(right,left)
  assert.equal(requests.mock.callCount(),3)

  // A fresh inspector session with no hosted object. Never open the installer
  // or send an unsupported route to a previous Companion.
  reply=null
  const {legAtlas:paired}=await import('../../src/platform/leg-atlas.js?paired')
  const service={},calls=[]
  let local
  installCompanion({connected:true,services:{packages:service},
    ensure:async(key,options)=>key==='packages'&&!options.interactive,
    request:async(key,url)=>{calls.push(url);return local?new Response(local):new Response(null,{status:404})}})
  assert.equal(await paired(),undefined)
  assert.deepEqual(calls,[])
  service.lowerLeg=true
  assert.equal(await paired(),undefined)
  local=other
  assert.equal(await paired(),undefined)
  local=bytes
  assert.ok((await paired()).has('test'))
  assert.deepEqual(calls,Array(3).fill(modelRoute('lowerLeg')))
})
