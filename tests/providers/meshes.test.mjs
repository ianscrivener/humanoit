import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {createService} from '../../services/hair-studio.mjs'
import {meshModels} from '../../services/providers/models.mjs'
import {fixture,front,glb,left,signal} from './fixture.mjs'

const input=(modelId,extra={})=>({requestId:randomUUID(),nodeId:'head',modelId,images:{front,left},...extra})
const body=call=>JSON.parse(call.body)
const job='0a1b2c3d-1111-2222-3333-444455556666'

test('FAL scans keep the provider in the task and download the GLB without the key',async t=>{
  const {calls,replies,env,service}=await fixture(t)
  replies.push({request_id:job,status:'IN_QUEUE'})
  const {task}=await service().scan(input('fal-tripo-h35'),signal)
  assert.equal(task,'fal-tripo-h35--'+job)
  assert.equal(calls[0].url,'https://queue.fal.run/tripo3d/h3.5/multiview-to-3d')
  assert.deepEqual(body(calls[0]),{image_urls:[front,left],geometry_quality:'detailed',face_limit:5000000,texture:false,pbr:false})
  // The user can select or disable a different provider while the job runs.
  env.integrations.tripoEnabled=false
  replies.push({status:'IN_PROGRESS'},{status:'COMPLETED'},{model_urls:{glb:{url:'https://v3b.fal.media/files/a.glb'}},model_mesh:{url:'https://v3b.fal.media/a.fbx'}},new Response(glb))
  assert.deepEqual(await service().poll({task},signal),{progress:50})
  assert.equal(calls[1].url,'https://queue.fal.run/tripo3d/h3.5/requests/'+job+'/status')
  assert.deepEqual(await service().poll({task},signal),glb)
  assert.equal(calls.at(-1).url,'https://v3b.fal.media/files/a.glb')
  assert.equal(calls.at(-1).headers,undefined)
  assert.equal(calls.filter(c=>c.method==='POST').length,1)
})

test('each FAL model gets its documented fields for several views',async t=>{
  const {calls,replies,service}=await fixture(t)
  replies.push({request_id:job},{request_id:job})
  await service().scan(input('fal-meshy-75',{nodeId:'body'}),signal)
  assert.match(calls[0].url,/meshy\/v7\.5\/multi-image-to-3d$/)
  assert.deepEqual(body(calls[0]),{image_urls:[front,left],should_texture:false,image_enhancement:false,target_formats:['glb'],should_remesh:true,target_polycount:100000})
  await service().scan(input('fal-hunyuan-36'),signal)
  assert.deepEqual(body(calls[1]),{image_url:front,generate_type:'Geometry',face_count:2000000,view_images:[{view:'left',image_url:left}]})
  await assert.rejects(service().scan({requestId:randomUUID(),modelId:'fal-tripo-h35',images:{front,back:left}},signal),/without a gap/)
})

test('Hyper3D works through Replicate and BytePlus',async t=>{
  const {calls,replies,service}=await fixture(t)
  replies.push({id:'prediction1',status:'starting'},{id:'cgt-20261231-abcde'})
  const first=await service().scan(input('replicate-rodin-gen2'),signal)
  assert.equal(first.task,'replicate-rodin-gen2--prediction1')
  assert.deepEqual(body(calls[0]).input.images,[front,left])
  assert.equal(body(calls[0]).input.geometry_file_format,'glb')
  const second=await service().scan(input('byteplus-hyper3d-gen2'),signal)
  assert.equal(second.task,'byteplus-hyper3d-gen2--cgt-20261231-abcde')
  const {model,content}=body(calls[1])
  assert.equal(model,'hyper3d-gen2-260112')
  assert.match(content[0].text,/--mesh_mode Raw --quality_override 1000000 --material None --fileformat glb/)
  assert.deepEqual(content.slice(1).map(c=>c.image_url.url),[front,left])
  replies.push({status:'succeeded',output:'https://replicate.delivery/x/model.glb'},new Response(glb),
    {status:'succeeded',content:{file_url:'https://bucket.tos-ap-southeast-1.volces.com/a.glb?sig=1'}},new Response(glb))
  assert.deepEqual(await service().poll(first,signal),glb)
  assert.deepEqual(await service().poll(second,signal),glb)
})

test('Tripo on Alibaba needs the China region and uploads each view first',async t=>{
  const {calls,replies,env,service}=await fixture(t)
  await assert.rejects(service().scan(input('alibaba-tripo-h31'),signal),/China \(Beijing\)/)
  assert.equal(calls.length,0)
  env.integrations.alibabaChina=true
  const policy={data:{upload_host:'https://dashscope-file.oss-cn-beijing.aliyuncs.com',upload_dir:'temp/x',oss_access_key_id:'id',signature:'s',
    policy:'p',x_oss_object_acl:'private',x_oss_forbid_overwrite:'true'}}
  replies.push(policy,new Response(null),new Response(null),{output:{task_id:job,task_status:'PENDING'}})
  const saved=await service().scan(input('alibaba-tripo-h31'),signal)
  assert.equal(calls[1].headers,undefined)
  assert.equal(calls[1].body.get('key'),'temp/x/front.png')
  assert.equal(calls[3].headers['X-DashScope-OssResourceResolve'],'enable')
  assert.deepEqual(body(calls[3]).input.images,[{type:'png',file_token:'oss://temp/x/front.png'},{type:'png',file_token:'oss://temp/x/left.png'},{},{}])
  replies.push({output:{task_status:'SUCCEEDED',results:[{model_url:'https://openapi.cdn.tripo3d.com/a.glb?auth_key=x'}]}},new Response(glb))
  assert.deepEqual(await service().poll(saved,signal),glb)
})

test('a retry or a provider change never starts a second paid job while the first can still finish',async t=>{
  const {calls,replies,service}=await fixture(t)
  const scan=input('fal-tripo-h35')
  replies.push({request_id:job})
  const saved=await service().scan(scan,signal)
  assert.deepEqual(await service().scan(scan,signal),saved)
  assert.deepEqual(await service().scan({...scan,modelId:'byteplus-hyper3d-gen2'},signal),saved)
  assert.equal(calls.length,1)
  // The provider reports a failure. The same provider still returns the receipt.
  replies.push({status:'COMPLETED',error:'private detail'})
  await assert.rejects(service().poll(saved,signal),e=>/task failed/.test(e.message)&&!/private/.test(e.message))
  assert.deepEqual(await service().scan(scan,signal),saved)
  replies.push({id:'cgt-20261231-abcde'})
  const other=await service().scan({...scan,modelId:'byteplus-hyper3d-gen2'},signal)
  assert.equal(other.task,'byteplus-hyper3d-gen2--cgt-20261231-abcde')
  assert.deepEqual(await service().scan(scan,signal),other)
  assert.equal(calls.length,3)
})

test('a refused job can be sent again, but an uncertain reply stays locked',async t=>{
  const {calls,replies,service}=await fixture(t)
  const scan=input('fal-meshy-75')
  replies.push(Response.json({detail:'private'},{status:402}),{request_id:job})
  await assert.rejects(service().scan(scan,signal),{message:'FAL refused the request (HTTP 402). Check your API key, credits and model access.'})
  await service().scan(scan,signal)
  for(const reply of [Error('private'),new Response(null,{status:500}),{status:'IN_QUEUE'}]){
    const next=input('fal-meshy-75')
    replies.push(reply)
    await assert.rejects(service().scan(next,signal),e=>!/private/.test(e.message))
    const count=calls.length
    await assert.rejects(service().scan(next,signal),/Already submitted/)
    assert.equal(calls.length,count)
  }
})

test('Hair Studio needs approval, sends one image and resumes without a second job',async t=>{
  const {env,calls,replies,fetcher,dir}=await fixture(t)
  const hair=()=>createService(env,join(dir,'hair'),fetcher)
  const shape={provider:'replicate-hunyuan-36',requestId:randomUUID(),image:front}
  await assert.rejects(hair().submit('shape',shape),/Approve the paid 3D job/)
  await assert.rejects(hair().submit('shape',{...shape,approved:true,extra:{back:left},key:'lime'}),/one image/)
  await assert.rejects(hair().submit('shape',{...shape,approved:true,provider:'missing'}),/Unknown 3D model/)
  assert.equal(calls.length,0)
  replies.push({id:'prediction1',status:'starting'})
  const saved=await hair().submit('shape',{...shape,approved:true})
  assert.deepEqual(await hair().submit('shape',{...shape,approved:true}),saved)
  assert.equal(calls.length,1)
  replies.push({status:'processing'},{status:'succeeded',output:'https://replicate.delivery/a.glb'},new Response(glb))
  assert.deepEqual(await hair().poll(saved.task),{progress:50,retryAfter:5})
  assert.deepEqual(await hair().poll(saved.task),glb)
  assert.ok(!hair().status.meshes.some(m=>m.id==='tripo'))
})

test('the scan list offers only suitable models, and every ID is safe in a saved task',async t=>{
  const {service}=await fixture(t)
  const {meshes}=service().models()
  assert.deepEqual(meshes[0],{id:'tripo',shortName:'Tripo',provider:'Tripo',settings:'tripo',status:'ready'})
  assert.equal(meshes.find(m=>m.id==='alibaba-tripo-h31').status,'region')
  assert.ok(!meshes.some(m=>['meshy','replicate-hunyuan-36'].includes(m.id)))
  for(const {id} of meshModels)assert.match(id,/^[a-z\d]+(-[a-z\d]+)*$/)
})
