import test from 'node:test'
import assert from 'node:assert/strict'
import {triangle} from './scan-fixture.mjs'
import {scan,saveScan} from '../../src/wizard/scan.js'
import {createWizard,previewSlots,reduceWizard} from '../../src/wizard/model.js'

function fixture(){
  const state=createWizard()
  state.started=state.tripo=true
  state.nodes.previews.status='approved'
  state.nodes.body.status=state.nodes.head.status='working'
  for(const slot of previewSlots){
    const id=crypto.randomUUID()
    state.nodes.previews.outputs[slot]=id
    state.images[id]={id,name:slot}
  }
  return {state,nodeId:'body',scanId:crypto.randomUUID(),imageUrl:id=>'blob:'+state.images[id].name}
}

function mockProvider(t,poll=()=>new Response(triangle())){
  // Keep the source slot visible through a synthetic canvas.
  globalThis.Image=class{naturalWidth=4;naturalHeight=6;async decode(){}}
  globalThis.document={createElement:()=>({
    getContext(){return {fillRect(){},drawImage:image=>this.source=image.src}},
    toDataURL(){return this.source}
  })}
  t.after(()=>{delete globalThis.Image;delete globalThis.document})
  const jobs=[]
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(init.headers['X-Humanoit'],'wizard')
    assert.equal(init.method,'POST')
    const body=JSON.parse(init.body)
    if(url==='/api/humanoit/wizard/scan'){
      jobs.push(body)
      return Response.json({task:'test-task'})
    }
    assert.equal(url,'/api/humanoit/wizard/poll')
    assert.deepEqual(body,{task:'test-task'})
    return poll()
  })
  return jobs
}

test('no upload for disabled, incomplete, paused, invalid or duplicate views',async t=>{
  const jobs=mockProvider(t)
  const {state,...args}=fixture(),p=state.nodes.previews
  await assert.rejects(scan({...args,state:{...state,tripo:false}}),/Enable 3D scans/)
  await assert.rejects(scan({...args,state:{...state,paused:true}}),/resume fitting/)
  await assert.rejects(scan({...args,state,nodeId:'hair'}),/resume fitting/)
  p.status='review'
  await assert.rejects(scan({...args,state}),/Finish the previews/)
  p.status='approved'
  p.outputs['body-side']=p.outputs['body-front']
  await assert.rejects(scan({...args,state}),/different fitting preview/)
  assert.equal(jobs.length,0)
})

test('body and head scans use distinct fitting views and preserve operation IDs over reload',async t=>{
  const jobs=mockProvider(t)
  const args=fixture(),{state,scanId}=args
  const file=await scan(args)
  await scan({...args,state:{...structuredClone(state),revision:18},scanId:crypto.randomUUID()})
  await scan({...args,nodeId:'head'})
  assert.deepEqual(jobs.map(j=>j.nodeId),['body','body','head'])
  assert.deepEqual(jobs[0].images,{front:'blob:body-front',left:'blob:body-side',back:'blob:body-back'})
  assert.deepEqual(jobs[2].images,{front:'blob:face-front',left:'blob:face-side'})
  assert.equal(jobs[0].requestId,jobs[1].requestId)
  assert.notEqual(jobs[0].requestId,jobs[2].requestId)
  assert.equal(file.type,'model/gltf-binary')
  const store={id:'projects',async saveGlb(name,bytes,id){
    assert.equal(id,'projects')
    assert.equal(bytes.byteLength,triangle().size)
    return {file:name,version:'v1'}
  }}
  const scanFile=await saveScan(file,store,store.id)
  const updated=reduceWizard(state,{type:'scanned',nodeId:'body',scanId,scanFile})
  assert.equal(updated.nodes.body.scanFile,file.name)
})

test('cancel during polling, relay provider failure and reject malformed GLB',async t=>{
  const abort=new AbortController()
  let reply=Response.json({progress:65})
  const jobs=mockProvider(t,()=>reply)
  const args=fixture()
  const onProgress=async message=>{
    assert.match(message,/65%/)
    abort.abort()
  }
  await assert.rejects(scan({...args,signal:abort.signal,onProgress}),{name:'AbortError'})
  reply=Response.json({error:'Key required.'},{status:400})
  await assert.rejects(scan(args),/Key required/)
  reply=new Response('glTF',{headers:{'Content-Type':'model/gltf-binary'}})
  await assert.rejects(scan(args),/readable GLB/)
  assert.equal(jobs.length,3)
  assert.equal(new Set(jobs.map(j=>j.requestId)).size,1)
})

test('verify folder, cancellation and saved scan receipt before returning a filename',async()=>{
  const file=new File([triangle()],'study.glb')
  let writes=0
  const store={id:'projects',async saveGlb(){writes++;return {file:file.name}}}
  await assert.rejects(saveScan(file,store,'other'),/folder changed/)
  await assert.rejects(saveScan(file,store,store.id,AbortSignal.abort()),{name:'AbortError'})
  assert.equal(writes,0)
  await assert.rejects(saveScan(file,store,store.id),/verify/)
  assert.equal(writes,1)
})

// WIZARD_BROWSER=1 node --test tests/wizard/scan.test.mjs
if(process.env.WIZARD_BROWSER==='1')test('browser canvas through local middleware resumes one synthetic Tripo receipt',async t=>{
  const {createServer}=await import('node:http')
  const {mkdtemp,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const {build}=await import('esbuild')
  const {chromium}=await import('playwright-core')
  const {createWizardService,wizardMiddleware}=await import('../../services/wizard.mjs')
  const dir=await mkdtemp(join(tmpdir(),'wizard-scan-'))
  t.after(()=>rm(dir,{force:true,recursive:true}))
  const bundle=await build({entryPoints:['src/wizard/scan.js'],format:'esm',bundle:true,write:false})
  let uploads=0,jobs=0
  const service=createWizardService({TRIPO_API_KEY:'synthetic'},dir,async(url,init)=>{
    if(url.endsWith('/files'))return Response.json({file_token:'upload-'+(++uploads)})
    if(url.endsWith('/multiview-to-model')){
      const {inputs}=JSON.parse(init.body)
      assert.deepEqual(inputs.flatMap(Object.keys),['front','left','back'])
      jobs++
      return Response.json({task_id:'synthetic'})
    }
    if(url.endsWith('/tasks/synthetic'))return Response.json({status:'success',output:{model_url:'https://assets.tripo3d.ai/test.glb'}})
    assert.equal(url,'https://assets.tripo3d.ai/test.glb')
    return new Response(triangle())
  })
  const middleware=wizardMiddleware(service)
  const server=createServer((req,res)=>{
    if(req.url==='/')return res.end('<title>New Human</title>')
    if(req.url==='/scan.js'){
      res.setHeader('Content-Type','text/javascript')
      return res.end(bundle.outputFiles[0].text)
    }
    req.url=req.url.replace(/^\/api\/humanoit\/wizard/,'')
    return middleware(req,res)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.goto('http://127.0.0.1:'+server.address().port)
  const bytes=await page.evaluate(async state=>{
    const {scan}=await import('/scan.js')
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
    const urls={}
    for(const [slot,fill] of Object.entries({'body-front':'red','body-side':'green','body-back':'blue'})){
      ctx.fillStyle=fill
      ctx.fillRect(0,0,canvas.width,canvas.height)
      urls[state.nodes.previews.outputs[slot]]=URL.createObjectURL(await new Promise(done=>canvas.toBlob(done)))
    }
    const run=()=>scan({state,nodeId:'body',imageUrl:id=>urls[id]})
    const first=await run(),second=await run()
    for(const url of Object.values(urls))URL.revokeObjectURL(url)
    return [first.size,second.size]
  },fixture().state)
  assert.deepEqual(bytes,[triangle().size,triangle().size])
  assert.equal(uploads,3)
  assert.equal(jobs,1)
})
