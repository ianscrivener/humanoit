import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createWizardService} from '../../services/wizard.mjs'
import {loadImageModels,defaultImageModelsPath} from '../../services/image-models.mjs'

const front='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const png=front.split(',')[1]
const signal=new AbortController().signal
const yamlEntry=`models:
  - provider_name: BytePlus Ark
    model_name: seedream-4-0-250828
    url: https://ark.example.test/api/v3
    friendly_name: seedream-4.0-test
    api_key_ref: ARK_API_KEY
  - provider_name: BytePlus Ark
    model_name: dola-seedream-5-0-pro-260628
    url: https://ark.example.test/api/v3
    friendly_name: seedream-5-pro-test
    api_key_ref: ARK_API_KEY
  - provider_name: Alibaba Token Plan
    model_name: qwen-image-3.0-pro
    url: https://token-plan.example.test
    friendly_name: Ali - qwen-image-3.0-pro
    api_key_ref:
`

async function fixture(t,yaml=yamlEntry){
  const dir=await mkdtemp(join(tmpdir(),'wizard-image-models-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const path=join(dir,'wizard_image_apis.yaml')
  await writeFile(path,yaml)
  const calls=[],replies=[]
  const env={integrations:{},GEMINI_API_KEY:'unused',keyFor:ref=>ref==='ARK_API_KEY'?'fake-ark-key':undefined}
  const service=()=>createWizardService(env,join(dir,'jobs'),async(url,opts)=>{
    calls.push({url,...opts})
    const data=replies.shift()
    if(!data)throw Error('Unexpected provider request')
    return data instanceof Response?data:Response.json(data)
  },path)
  return {calls,replies,service}
}
const input=(extra={})=>({requestId:randomUUID(),modelId:'seedream-4.0-test',images:[front],prompt:'Studio portrait',aspectRatio:'9:16',...extra})

test('image model list parses the repository file and marks keyless entries',async()=>{
  const models=await loadImageModels(defaultImageModelsPath)
  assert.ok(models.length>0)
  const seed=models.find(m=>m.id==='seedream-4.0-nsfw')
  assert.equal(seed.adapter,'seedream')
  assert.equal(seed.maxReferences,14)
  assert.equal(seed.url,'https://ark.ap-southeast.bytepluses.com/api/v3')
  assert.equal(models.find(m=>m.provider==='Alibaba Token Plan').adapter,null)
})

test('Seedream sends an OpenAI-style images request with data URI references and bearer key',async t=>{
  const {calls,replies,service}=await fixture(t)
  replies.push({data:[{b64_json:png}]})
  const result=await service().generate(input(),signal)
  assert.deepEqual(result,{image:front})
  assert.equal(calls.length,1)
  assert.equal(calls[0].url,'https://ark.example.test/api/v3/images/generations')
  assert.equal(calls[0].headers.Authorization,'Bearer fake-ark-key')
  const body=JSON.parse(calls[0].body)
  assert.equal(body.model,'seedream-4-0-250828')
  assert.deepEqual(body.image,[front])
  assert.equal(body.size,'1440x2560')
  assert.equal(body.response_format,'b64_json')
  assert.equal(body.sequential_image_generation,'disabled')
  assert.equal(body.watermark,false)
})

test('recent Seedream models get only the options that they support',async t=>{
  const {calls,replies,service}=await fixture(t)
  replies.push({data:[{b64_json:png}]})
  await service().generate(input({modelId:'seedream-5-pro-test'}),signal)
  const body=JSON.parse(calls[0].body)
  assert.equal(body.output_format,'png')
  assert.equal(body.background,'opaque')
  assert.ok(!('sequential_image_generation' in body))
})

test('Seedream JPEG replies keep their real image type',async t=>{
  const {replies,service}=await fixture(t)
  const jpeg=Buffer.concat([Buffer.from('ffd8ffe000104a464946','hex'),Buffer.alloc(8)]).toString('base64')
  replies.push({data:[{b64_json:jpeg}]})
  assert.deepEqual(await service().generate(input(),signal),{image:'data:image/jpeg;base64,'+jpeg})
})

test('a provider failure shows its code but not its message',async t=>{
  const {replies,service}=await fixture(t)
  replies.push(Response.json({error:{code:'ModelNotOpen',message:'private detail'}},{status:404}))
  await assert.rejects(service().generate(input(),signal),e=>/HTTP 404, ModelNotOpen/.test(e.message)&&!/private/.test(e.message))
})

test('the Nano Banana choice uses the Gemini request',async t=>{
  const {calls,replies,service}=await fixture(t)
  replies.push({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:png}}]}}]})
  assert.deepEqual(await service().generate(input({modelId:'nano-banana'}),signal),{image:front})
  assert.match(calls[0].url,/generativelanguage/)
})

test('Seedream rejects an unknown model, a keyless provider and too many references',async t=>{
  const {replies,service}=await fixture(t)
  await assert.rejects(service().generate(input({modelId:'missing'}),signal),/Unknown image model/)
  await assert.rejects(service().generate(input({modelId:'Ali - qwen-image-3.0-pro'}),signal),/not supported yet/)
  await assert.rejects(service().generate(input({images:Array(15).fill(front)}),signal),/Choose between 1 and 14/)
  await assert.rejects(service().generate(input({modelId:'seedream-5-pro-test',images:Array(11).fill(front)}),signal),/accepts up to 10/)
  assert.equal(replies.length,0)
})

test('Seedream reports a missing key without calling the provider',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wizard-image-nokey-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const path=join(dir,'m.yaml');await writeFile(path,yamlEntry)
  const calls=[]
  const api=createWizardService({integrations:{},keyFor:()=>undefined},join(dir,'jobs'),async url=>{calls.push(url);throw Error('no')},path)
  await assert.rejects(api.generate(input(),signal),/Add the API key/)
  assert.equal(calls.length,0)
})

test('Seedream returns no image when the reply has no b64_json',async t=>{
  const {replies,service}=await fixture(t)
  replies.push({data:[{error:{code:'x',message:'y'}}]})
  await assert.rejects(service().generate(input(),signal),/returned no image/)
})

test('model list exposes names and status but never URLs or key values',async t=>{
  const {service}=await fixture(t)
  const list=await service().models()
  const seed=list.find(m=>m.id==='seedream-4.0-test')
  assert.deepEqual(seed,{id:'seedream-4.0-test',shortName:'seedream-4.0-test',provider:'BytePlus Ark',settings:'ARK_API_KEY',status:'ready'})
  assert.equal(list.find(m=>m.id==='Ali - qwen-image-3.0-pro').status,'unsupported')
  assert.deepEqual(list[0],{id:'nano-banana',shortName:'Nano Banana',provider:'Google',settings:'gemini',status:'ready'})
  assert.ok(!JSON.stringify(list).includes('example.test'))
  assert.ok(!JSON.stringify(list).includes('fake-ark-key'))
})
