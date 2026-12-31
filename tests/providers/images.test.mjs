import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {createService} from '../../services/hair-studio.mjs'
import {createLipService} from '../../services/lips.mjs'
import {imageModels,listImageModels} from '../../services/providers/models.mjs'
import {fixture,front,keys,left,png,signal} from './fixture.mjs'

const input=(modelId,extra={})=>({requestId:randomUUID(),modelId,images:[front,left],prompt:'Studio portrait',aspectRatio:'9:16',...extra})
const body=call=>JSON.parse(call.body)

test('new image providers stay off until the user enables them, and each needs its own key',async t=>{
  const {env,calls,service}=await fixture(t)
  env.integrations={}
  for(const id of ['byteplus-seedream-55','fal-seedream-55','replicate-nano-banana-3','alibaba-qwen-image-30-pro'])
    await assert.rejects(service().generate(input(id),signal),/^Error: Enable (BytePlus|FAL|Replicate|Alibaba) in Settings\.$/)
  env.integrations={falEnabled:true}
  env.keyFor=()=>undefined
  await assert.rejects(service().generate(input('fal-seedream-55'),signal),/Add your FAL key in Settings → FAL/)
  assert.equal(calls.length,0)
})

test('Seedream on BytePlus sends the documented options for each model',async t=>{
  const {calls,replies,service}=await fixture(t)
  replies.push({data:[{b64_json:png}]},{data:[{b64_json:png}]})
  assert.deepEqual(await service().generate(input('byteplus-seedream-40'),signal),{image:front})
  assert.equal(calls[0].url,'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations')
  assert.equal(calls[0].headers.Authorization,'Bearer fake-ark')
  assert.deepEqual(body(calls[0]),{model:'seedream-4-0-250828',prompt:'Studio portrait',image:[front,left],size:'1440x2560',
    response_format:'b64_json',watermark:false,sequential_image_generation:'disabled'})
  await service().generate(input('byteplus-seedream-55'),signal)
  assert.equal(body(calls[1]).output_format,'png')
  assert.equal(body(calls[1]).background,'opaque')
  assert.ok(!('sequential_image_generation' in body(calls[1])))
})

test('a reply keeps its real image type, and an empty reply is an error',async t=>{
  const {replies,service}=await fixture(t)
  const jpeg=Buffer.concat([Buffer.from('ffd8ffe000104a464946','hex'),Buffer.alloc(8)]).toString('base64')
  replies.push({data:[{b64_json:jpeg}]},{data:[{error:{code:'x'}}]})
  assert.deepEqual(await service().generate(input('byteplus-seedream-40'),signal),{image:'data:image/jpeg;base64,'+jpeg})
  await assert.rejects(service().generate(input('byteplus-seedream-40'),signal),/returned no image/)
})

test('FAL uses one synchronous request and does not leave the image in its history',async t=>{
  const {calls,replies,service}=await fixture(t)
  replies.push({images:[{url:front}]},{images:[{url:front}]})
  assert.deepEqual(await service().generate(input('fal-nano-banana-3'),signal),{image:front})
  assert.equal(calls[0].url,'https://fal.run/google/nano-banana-3/edit')
  assert.equal(calls[0].headers.Authorization,'Key fake-fal')
  assert.deepEqual(body(calls[0]),{prompt:'Studio portrait',image_urls:[front,left],num_images:1,output_format:'png',sync_mode:true,
    aspect_ratio:'9:16',resolution:'2K',background:'opaque'})
  await service().generate(input('fal-qwen-image-3'),signal)
  assert.deepEqual(body(calls[1]).image_size,{width:1440,height:2560})
  assert.equal(body(calls[1]).enable_prompt_expansion,false)
})

test('Replicate uploads large references, waits for one prediction and downloads without the key',async t=>{
  const {calls,replies,service}=await fixture(t)
  const large='data:image/png;base64,'+Buffer.concat([Buffer.from(png,'base64'),Buffer.alloc(200e3)]).toString('base64')
  replies.push({urls:{get:'https://api.replicate.com/v1/files/abc'}},{id:'prediction1',status:'succeeded',output:['https://replicate.delivery/a/out.png']},
    new Response(Buffer.from(png,'base64')))
  assert.deepEqual(await service().generate(input('replicate-seedream-50-pro',{images:[front,large]}),signal),{image:front})
  assert.equal(calls[0].url,'https://api.replicate.com/v1/files')
  assert.equal(calls[1].url,'https://api.replicate.com/v1/models/bytedance/seedream-5-pro/predictions')
  assert.equal(calls[1].headers.Prefer,'wait=60')
  assert.deepEqual(body(calls[1]).input.image_input,[front,'https://api.replicate.com/v1/files/abc'])
  assert.equal(calls[2].headers,undefined)
})

test('a Replicate prediction that is still running is polled and never sent again',async t=>{
  const {calls,replies,service}=await fixture(t)
  replies.push({id:'prediction1',status:'processing'},{id:'prediction1',status:'failed',error:'private detail'})
  await assert.rejects(service().generate(input('replicate-nano-banana-3'),signal),e=>/did not complete/.test(e.message)&&!/private/.test(e.message))
  assert.equal(calls[1].url,'https://api.replicate.com/v1/predictions/prediction1')
  assert.equal(calls.filter(c=>c.method==='POST').length,1)
})

test('Alibaba uses the region of the key and returns the image in the reply',async t=>{
  const {calls,replies,env,service}=await fixture(t)
  const reply={output:{choices:[{message:{content:[{image:front}]}}]}}
  replies.push(reply,reply)
  assert.deepEqual(await service().generate(input('alibaba-qwen-image-30-pro'),signal),{image:front})
  assert.equal(calls[0].url,'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation')
  assert.deepEqual(body(calls[0]).input.messages[0].content,[{image:front},{image:left},{text:'Studio portrait'}])
  assert.equal(body(calls[0]).parameters.size,'1440*2560')
  assert.equal(body(calls[0]).parameters.prompt_extend,false)
  env.integrations.alibabaChina=true
  await service().generate(input('alibaba-qwen-image-30-pro'),signal)
  assert.match(calls[1].url,/^https:\/\/dashscope\.aliyuncs\.com\//)
})

test('downloads from an unknown host are refused',async t=>{
  const {calls,replies,service}=await fixture(t)
  for(const url of ['https://example.test/a.png','http://v3.fal.media/a.png','https://fal.media.example.test/a.png','https://user@v3.fal.media/a.png']){
    replies.push({images:[{url}]})
    await assert.rejects(service().generate(input('fal-seedream-55'),signal),/returned no image/)
  }
  assert.equal(calls.length,4)
})

test('model limits stop a request before it is sent',async t=>{
  const {calls,service}=await fixture(t)
  const refuse=(id,extra,message)=>assert.rejects(service().generate(input(id,extra),signal),message)
  await refuse('missing',{},/Unknown image model/)
  await refuse('byteplus-seedream-55',{images:Array(11).fill(front)},/accepts up to 10/)
  await refuse('byteplus-seedream-55',{aspectRatio:'3:4'},/aspect ratio/)
  await refuse('fal-qwen-image-3',{prompt:'x'.repeat(5001)},/up to 5000/)
  await refuse('replicate-qwen-image-3-pro',{},/cannot do this task/)
  assert.equal(calls.length,0)
})

test('provider failures show a short code or status, but never provider text or keys',async t=>{
  const {replies,service}=await fixture(t)
  const secret='private '+keys.FAL_KEY
  replies.push(Response.json({error:{code:'ModelNotOpen',message:secret}},{status:404}),Response.json({detail:secret},{status:402}),
    Response.json({detail:secret},{status:401}),Error(secret))
  await assert.rejects(service().generate(input('byteplus-seedream-55'),signal),e=>/HTTP 404, ModelNotOpen/.test(e.message)&&!/private/.test(e.message))
  await assert.rejects(service().generate(input('fal-seedream-55'),signal),{message:'FAL refused the request (HTTP 402). Check your API key, credits and model access.'})
  await assert.rejects(service().generate(input('fal-seedream-55'),signal),/did not accept your API key/)
  await assert.rejects(service().generate(input('fal-seedream-55'),signal),{message:'No usable reply from FAL. Check the previous job before trying again.'})
})

test('the model list offers only suitable models and exposes no key or model address',async t=>{
  const {env,service}=await fixture(t)
  env.integrations.replicateEnabled=false
  const {models}=service().models()
  assert.deepEqual(models[0],{id:'nano-banana',shortName:'Nano Banana',provider:'Google',settings:'gemini',status:'ready'})
  assert.equal(models.find(m=>m.id==='fal-seedream-55').status,'ready')
  assert.equal(models.find(m=>m.id==='replicate-nano-banana-3').status,'disabled')
  assert.ok(!models.some(m=>m.id==='replicate-qwen-image-3-pro'))
  assert.ok(listImageModels(env,'hair').some(m=>m.id==='replicate-qwen-image-3-pro'))
  assert.ok(!/fake-|https|260628/.test(JSON.stringify(models)))
  assert.equal(new Set(imageModels.map(m=>m.id)).size,imageModels.length)
})

test('Hair Studio and lip textures use the selected provider with the same prompt',async t=>{
  const {env,calls,replies,fetcher,dir}=await fixture(t)
  env.integrations.geminiEnabled=false
  const hair=createService(env,join(dir,'hair'),fetcher)
  const design={requestId:randomUUID(),prompt:'Short bob',variant:0,portrait:true}
  replies.push({images:[{url:front}]})
  assert.deepEqual(await hair.submit('concept',{...design,modelId:'fal-seedream-55'}),{image:front})
  // The edit endpoint needs a reference. This design has only text.
  assert.equal(calls[0].url,'https://fal.run/bytedance/seedream/v5.5/text-to-image')
  assert.match(body(calls[0]).prompt,/Short bob/)
  await assert.rejects(hair.submit('concept',design),/Nano Banana/)
  const lips=createLipService(env,fetcher)
  assert.equal(lips.status.available,false)
  assert.equal(lips.status.models.find(m=>m.id==='alibaba-qwen-image-30-pro').status,'ready')
  const chart=Buffer.alloc(57)
  Buffer.from('89504e470d0a1a0a0000000d49484452','hex').copy(chart)
  chart.writeUInt32BE(512,16);chart.writeUInt32BE(288,20)
  Buffer.from('0000000049454e44ae426082','hex').copy(chart,45)
  const request={requestId:randomUUID(),chart:'data:image/png;base64,'+chart.toString('base64'),modelId:'alibaba-qwen-image-30-pro'}
  replies.push({output:{choices:[{message:{content:[{image:front}]}}]}})
  assert.deepEqual(await lips.height(request),{image:front})
  assert.equal(body(calls[1]).parameters.size,'1280*720')
  await assert.rejects(lips.height(request),/already submitted/)
  assert.equal(calls.length,2)
})
