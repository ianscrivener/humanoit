import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {crc32,deflateSync} from 'node:zlib'
import {createServer} from 'node:http'
import {createLipService,lipMiddleware} from '../../services/lips.mjs'

function png(h=288){
  function chunk(kind,content){
    const bytes=Buffer.concat([Buffer.from(kind),content]),out=Buffer.alloc(8+bytes.length)
    out.writeUInt32BE(content.length)
    bytes.copy(out,4)
    out.writeUInt32BE(crc32(bytes),4+bytes.length)
    return out
  }
  const header=Buffer.alloc(13)
  header.writeUInt32BE(512);header.writeUInt32BE(h,4);header[8]=8;header[9]=6
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(Buffer.alloc(h*(1+512*4)))),chunk('IEND',Buffer.alloc(0))]).toString('base64')
}
const image=png(),chart='data:image/png;base64,'+image
const input=()=>({requestId:randomUUID(),chart})
const result=()=>Response.json({candidates:[{content:{parts:[
  {thought:true,inlineData:{mimeType:'image/png',data:'AA=='}},
  {inlineData:{mimeType:'image/png',data:image}}
]}}]})

test('lip generation accepts only the editor transport chart and sends one fixed prompt per id',async()=>{
  const calls=[]
  const service=createLipService({GEMINI_API_KEY:'mock'},async(url,init)=>{
    calls.push([url,init])
    return result()
  })
  const item=input()
  for(const bad of ['https://example.org',chart+'x','data:image/png;base64,'+png(256)]){
    await assert.rejects(service.height({...item,chart:bad}),/normalized/)
  }
  assert.equal(calls.length,0)
  assert.deepEqual(await service.height({...item,reference:'other image',prompt:'client text'}),{image:chart})
  await assert.rejects(service.height(item),/already submitted/)
  assert.equal(calls.length,1)
  const [[url,init]]=calls
  assert.match(url,/generativelanguage\.googleapis\.com.*nano-banana-3:generateContent$/)
  assert.equal(init.headers['x-goog-api-key'],'mock')
  assert.ok(!init.body.includes('client text')&&!init.body.includes('other image'))
  const {contents,generationConfig}=JSON.parse(init.body)
  assert.equal(contents[0].parts.length,2)
  assert.equal(contents[0].parts[0].inlineData.data,image)
  assert.match(contents[0].parts[1].text,/grayscale/)
  assert.equal(generationConfig.imageConfig.aspectRatio,'16:9')
})

test('missing credentials, abort, quota and invalid output are recoverable without exposing provider data',async()=>{
  const off=createLipService({},()=>assert.fail('Unexpected call'))
  assert.equal(off.status.available,false)
  await assert.rejects(off.height(input()),/Gemini key/)
  const stub=fn=>createLipService({FORMA_GOOGLE_PROJECT:'test',FORMA_GOOGLE_TOKEN:'private'},fn)
  const cancel=new AbortController()
  cancel.abort()
  await assert.rejects(stub(()=>assert.fail()).height(input(),cancel.signal),{name:'AbortError'})
  await assert.rejects(stub(async(url,opts)=>{
    assert.match(url,/aiplatform.googleapis.com.*projects\/test/)
    assert.equal(opts.headers.Authorization,'Bearer private')
    return Response.json({error:{message:'private'}},{status:429})
  }).height(input()),e=>e.message.includes('quota')&&!e.message.includes('private'))
  await assert.rejects(stub(async()=>Response.json({candidates:[]})).height(input()),/no usable height/)
  await assert.rejects(stub(async()=>{throw Error('private')}).height(input()),/No usable reply/)
})

test('lip routes require the local editor and withhold secrets',async t=>{
  const server=createServer(lipMiddleware(createLipService({GEMINI_API_KEY:'mock'},async()=>result())))
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  const headers={'X-Forma':'lips','Content-Type':'application/json',origin}
  const access=await fetch(origin+'/status',{headers})
  assert.equal(access.headers.get('cache-control'),'no-store')
  const status=await access.json()
  assert.equal(status.available,true)
  assert.ok(!JSON.stringify(status).includes('mock'))
  assert.equal((await fetch(origin+'/status')).status,400)
  assert.equal((await fetch(origin+'/height',{method:'POST',headers:{...headers,origin:'https://example.org'},body:JSON.stringify(input())})).status,400)
  const out=await fetch(origin+'/height',{method:'POST',headers,body:JSON.stringify(input())})
  assert.deepEqual(await out.json(),{image:chart})
})

if(process.env.LIP_BROWSER==='1')test('browser stretches and restores a full normalized atlas, suppresses canceled and invalid submissions',async()=>{
  const {chromium}=await import('playwright-core')
  const {fileURLToPath}=await import('node:url')
  const browser=await chromium.launch({channel:'chrome'})
  try{
    const page=await browser.newPage()
    const service=createLipService({GEMINI_API_KEY:'mock'},async(_,opts)=>{
      const inlineData=JSON.parse(opts.body).contents[0].parts[0].inlineData
      return Response.json({candidates:[{content:{parts:[{inlineData}]}}]})
    })
    let calls=0
    await page.route('**/*',async route=>{
      const request=route.request(),path=new URL(request.url()).pathname
      if(path==='/')return route.fulfill({contentType:'text/html',body:'<title>Lips</title>'})
      if(path==='/nano.js')return route.fulfill({contentType:'text/javascript',path:fileURLToPath(new URL('../../src/lips/nano.js',import.meta.url))})
      if(['/platform/host.js','/platform/companion.js'].includes(path))
        return route.fulfill({contentType:'text/javascript',path:fileURLToPath(new URL('../../src'+path,import.meta.url))})
      if(path==='/api/forma-lips/status')return route.fulfill({json:service.status})
      if(path==='/api/forma-lips/height'){
        calls++
        assert.equal(request.headers()['x-forma'],'lips')
        return route.fulfill({json:await service.height(request.postDataJSON())})
      }
      return route.abort()
    })
    await page.goto('http://127.0.0.1/')
    const out=await page.evaluate(async()=>{
      const {lipServiceStatus,generateLipHeight}=await import('/nano.js')
      const canvas=document.createElement('canvas')
      canvas.width=512;canvas.height=256
      const g=canvas.getContext('2d')
      g.fillStyle='#555';g.fillRect(0,0,512,128);g.fillStyle='#aaa';g.fillRect(0,128,512,128)
      const src=canvas.toDataURL(),img=new Image()
      img.src=await generateLipHeight(src)
      await img.decode();g.drawImage(img,0,0)
      const colors=[6,248].map(y=>g.getImageData(256,y,1,1).data[0])
      const aborted=await generateLipHeight(src,AbortSignal.abort()).catch(e=>e.name)
      canvas.width=100
      const invalid=await generateLipHeight(canvas.toDataURL()).catch(e=>e.message)
      return {colors,aborted,invalid,status:(await lipServiceStatus()).available,size:[img.naturalWidth,img.naturalHeight]}
    })
    assert.deepEqual(out,{colors:[85,170],aborted:'AbortError',invalid:'Unexpected lip atlas dimensions.',status:true,size:[512,256]})
    assert.equal(calls,1)
  }finally{await browser.close()}
})
