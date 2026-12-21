import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {triangle} from './scan-fixture.mjs'
import {fittingTemplateId,previewSlots} from '../../src/wizard/model.js'

// WIZARD_BROWSER=1 node --test tests/wizard/recovery.test.mjs
async function fixture(t){
  const bundle=await build({
    stdin:{contents:`
      export * from './src/wizard/controller.js'
      export {assistantRecovery} from './src/app/assistant-recovery.js'
      export {headFit} from './src/automation/headfit.js'
      export {headOrbit} from './src/precision/solve/head-orbit.js'
      export {SphereGeometry} from 'three'
      export {MeshBVH} from 'three-mesh-bvh'
      export {loadWizard,saveWizard} from './src/wizard/storage.js'
    `,resolveDir:process.cwd()},
    format:'esm',bundle:true,write:false,define:{'import.meta.env.DEV':'false'},
    external:['../automation/review-capture.js','./local-hair.js','./photo-fit.js','./portrait-fit.js','../app/precision-reference.js']
  })
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const context=await browser.newContext()
  const requests=[]
  await context.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname
    if(path==='/')return route.fulfill({body:'<title>Wizard recovery</title>',contentType:'text/html'})
    if(path==='/wizard/fitting-template.png')return route.fulfill({contentType:'image/png',
      body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+3jzbsQAAAABJRU5ErkJggg==','base64')})
    if(path==='/controller.js')return route.fulfill({body:bundle.outputFiles[0].text,contentType:'text/javascript'})
    // Simulate a local solve paused mid-calculation, without any model or project.
    if(path==='/photo-fit.js')return route.fulfill({contentType:'text/javascript',body:`
      export async function fitPhotos({onProgress}){
        await onProgress('Matching the shoulder line')
        return new Promise(()=>{})
      }
    `})
    requests.push(path)
    // Leave the synthetic provider response pending until its page goes away.
    if(path!=='/api/humanoit/wizard/generate')return route.abort()
  })
  const page=await context.newPage()
  await page.goto('https://editor.test/')
  const command=(tab,name,args)=>tab.evaluate(async({name,args})=>{
    const {wizardCommand}=await import('/controller.js')
    return wizardCommand('humanoit_wizard_'+name,args,new AbortController().signal,{})
  },{name,args})
  const saved=()=>page.evaluate(async()=>{
    const {loadWizard}=await import('/controller.js')
    return (await loadWizard())?.state
  })
  const dispatch=event=>page.evaluate(async event=>(await import('/controller.js')).dispatch(event),event)
  const wrong=()=>command(page,'poll',{wizardId:crypto.randomUUID()})
  await assert.rejects(wrong(),/wizard/i)
  assert.equal(await saved(),undefined)
  const wizardId=await page.evaluate(async()=>{
    const {openWizard,dispatch}=await import('/controller.js')
    const {id}=await openWizard()
    const canvas=document.createElement('canvas')
    canvas.width=4
    canvas.height=6
    const image=await new Promise(resolve=>canvas.toBlob(resolve))
    const file=new File([image],'reference.png',{type:'image/png'})
    await dispatch({type:'start',files:[file],text:'Check the jacket'})
    return id
  })
  const poll=(since,tab=page)=>command(tab,'poll',{wizardId,since})
  const update=(revision,event)=>command(page,'update',{wizardId,revision,event})
  return {page,requests,saved,dispatch,wrong,poll,update,command,wizardId}
}

async function prepareViews({saved,dispatch},slots=previewSlots){
  const images=(await saved()).nodes.ideation.messages[0].images
  await dispatch({type:'output',nodeId:'ideation',slot:'master',images})
  await dispatch({type:'progress',nodeId:'ideation',status:'review'})
  await dispatch({type:'approve',nodeId:'ideation'})
  for(const slot of slots)await dispatch({type:'output',nodeId:'previews',slot,images})
  return saved()
}

if(process.env.WIZARD_BROWSER==='1'){
  test('editor recovery follows one tab, checks revisions, and survives a failed write and a disconnect',async t=>{
    const {page}=await fixture(t)
    const other=await page.context().newPage()
    await other.goto(page.url())
    const key=await page.evaluate(async()=>{
      const {assistantRecovery}=await import('/controller.js')
      const origin={id:'saved-browser-project',updated:42}
      const ctx={origin,assistant:{control:false,linked:true},s:{engine:'epic',preset:'neutral',change:0},
        snapshot(){return structuredClone(this.s)},warnings:[],notify(message){this.warnings.push(message)}}
      const recovery=assistantRecovery(ctx,()=>({id:origin.id}),()=>ctx.s.change!==0)
      history.replaceState({wizardOpen:true},'')
      ctx.s.change=1
      recovery.changed()
      if(history.state.assistantRecovery)throw Error('Inspection alone should never back up edits')
      ctx.assistant.control=true
      for(let i=2;i<=6;i++){
        ctx.s.change=i
        recovery.changed()
      }
      ctx.s.change=7
      await recovery.flush()
      if((await recovery.read(origin,ctx.s)).state.change!==6)throw Error('A pending edit leaked into the backup')
      const put=IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put=function(...args){
        if(this.name==='edits')this.transaction.abort()
        return put.apply(this,args)
      }
      try{recovery.changed();await recovery.flush()}finally{IDBObjectStore.prototype.put=put}
      if(!ctx.warnings.at(-1)?.includes('Save the project'))throw Error('Missing write warning')
      if((await recovery.read(origin,ctx.s)).state.change!==6)throw Error('Prior recovery was lost')
      ctx.assistant.linked=false
      recovery.changed()
      await recovery.flush()
      if(!history.state.wizardOpen||JSON.stringify(localStorage).includes(recovery.key))throw Error('Recovery escaped this tab')
      return recovery.key
    })
    assert.ok(key)
    assert.equal(await other.evaluate(()=>history.state?.assistantRecovery),undefined)
    await page.reload()
    const result=await page.evaluate(async key=>{
      const {assistantRecovery}=await import('/controller.js')
      const origin={id:'saved-browser-project',updated:42}
      const ctx={origin,assistant:{linked:false}}
      const recovery=assistantRecovery(ctx,()=>({id:origin.id}),()=>false)
      const row=await recovery.read(origin)
      const changed=await recovery.read({...origin,updated:43})
      let refused=false
      try{await recovery.read({...origin,id:'unrelated'})}catch{refused=true}
      recovery.resume(key)
      recovery.changed()
      return [row.state.change,row.conflict,changed.conflict,refused,!!history.state.assistantRecovery,history.state.wizardOpen]
    },key)
    assert.deepEqual(result,[7,false,true,true,false,true])
  })

  test('a wizard poll restores progress for updates before the dialog reopens',async t=>{
    const {page,requests,dispatch,wrong,poll,update,command,wizardId}=await fixture(t)
    const copied=await dispatch({type:'instructionsCopied',wizardId})
    await page.reload()
    const waiting=(await poll()).state
    assert.deepEqual(waiting,copied)
    assert.equal(waiting.instructionsCopied,true)
    assert.equal(waiting.nodes.ideation.status,'ready')
    for(const type of ['generation','tripo','researchHair'])await dispatch({type,enabled:true})
    const before=await dispatch({type:'progress',nodeId:'ideation',summary:'Reading references',agents:[{id:'one',name:'Artist'}]})
    await page.reload()
    await assert.rejects(wrong(),/wizard/i)
    const {state}=await poll(before.revision)
    assert.deepEqual(state,{...before,allowHair:false})
    assert.equal((await poll(state.revision)).state,undefined)
    const imageId=state.nodes.ideation.messages[0].images[0]
    const {image}=await command(page,'image',{wizardId,imageId})
    assert.equal(image.mimeType,'image/png')
    assert.ok(image.data.length)
    const reply=await update(state.revision,{type:'reply',nodeId:'ideation',text:'Checking the sleeves'})
    assert.equal(reply.revision,state.revision+1)
    const opened=await page.evaluate(async()=> (await import('/controller.js')).openWizard())
    assert.equal(opened.nodes.ideation.messages.at(-1).text,'Checking the sleeves')

    for(const type of ['generation','tripo'])await dispatch({type,enabled:false})
    await page.reload()
    const disabled=await page.evaluate(async()=> (await import('/controller.js')).openWizard())
    assert.equal(disabled.allowGeneration,false)
    assert.equal(disabled.tripo,false)
    assert.deepEqual((await poll(disabled.revision)).state,disabled)
    await assert.rejects(update(disabled.revision,{type:'generate',nodeId:'ideation',job:'master'}),/Enable image generation/)
    for(const type of ['generation','tripo'])await dispatch({type,enabled:true})
    const fresh=await page.evaluate(async()=> (await import('/controller.js')).newWizard())
    assert.notEqual(fresh.id,wizardId)
    assert.equal(fresh.instructionsCopied,false)
    assert.equal(fresh.allowGeneration,false)
    assert.equal(fresh.tripo,false)
    await assert.rejects(poll(),/wizard/i)
    assert.deepEqual(requests,[])
  })

  test('another tab cannot interrupt a live job and a reload never repeats a provider request',async t=>{
    const {page,requests,saved,dispatch,wrong,poll,update}=await fixture(t)
    const granted=await dispatch({type:'generation',enabled:true})
    const pending=page.waitForRequest('**/wizard/generate')
    const job=await update(granted.revision,{type:'generate',nodeId:'ideation',job:'master'})
    await pending
    assert.equal((await saved()).nodes.ideation.job,'master')
    const other=await page.context().newPage()
    await other.goto(page.url())
    await assert.rejects(poll(undefined,other),/another tab/)
    assert.equal((await saved()).revision,job.revision)
    await other.close()

    await page.reload()
    await assert.rejects(wrong(),/wizard/i)
    assert.equal((await saved()).revision,job.revision)
    const {state:recovered}=await poll(job.revision)
    assert.equal(recovered.revision,job.revision+1)
    assert.equal(recovered.allowGeneration,true)
    const node=recovered.nodes.ideation
    assert.equal(node.status,'error')
    assert.equal(node.job,undefined)
    assert.match(node.summary,/interrupted/i)
    assert.match(node.summary,/Generating master/)
    assert.deepEqual(await saved(),recovered)
    await assert.rejects(update(job.revision,{type:'progress',nodeId:'ideation'}),/changed/)
    await page.reload()
    assert.deepEqual((await poll()).state,recovered)
    const resumed=await update(recovered.revision,{type:'progress',nodeId:'ideation',summary:'Checking the previous request'})
    const opened=await page.evaluate(async()=> (await import('/controller.js')).openWizard())
    assert.equal(opened.nodes.ideation.status,'working')
    assert.equal(opened.revision,resumed.revision)
    assert.deepEqual(requests,['/api/humanoit/wizard/generate'])
  })

  test('a lost local solve retains its last update and leaves parallel node decisions untouched',async t=>{
    const f=await fixture(t)
    const {page,requests,saved,dispatch,poll,update}=f
    await prepareViews(f)
    await dispatch({type:'approve',nodeId:'previews'})
    await dispatch({type:'progress',nodeId:'head',status:'working',summary:'Matching the jaw'})
    const prepared=await dispatch({type:'pause',nodeId:'hair'})
    await update(prepared.revision,{type:'fitPhotos',nodeId:'body'})
    await page.waitForFunction(async()=> (await import('/controller.js')).snapshot().nodes.body.summary==='Matching the shoulder line')
    const pending=await saved()
    await page.reload()
    const {state}=await poll(pending.revision)
    assert.equal(state.nodes.body.status,'error')
    assert.match(state.nodes.body.summary,/Matching the shoulder line/)
    for(const [id,node] of Object.entries(prepared.nodes))if(id!=='body')assert.deepEqual(state.nodes[id],node)
    assert.deepEqual(requests,[])
  })

  test('the final generated pair requests review and a waiting assistant wakes on approval',async t=>{
    const f=await fixture(t)
    const {page,dispatch,update,command,wizardId}=f
    await prepareViews(f,previewSlots.slice(0,-2))
    const image=await page.evaluate(()=>{
      const canvas=document.createElement('canvas')
      canvas.width=10
      canvas.height=6
      return canvas.toDataURL()
    })
    await page.route('**/wizard/generate',route=>route.fulfill({json:{image}}))
    const granted=await dispatch({type:'generation',enabled:true})
    async function generateHair(revision){
      const job=await update(revision,{type:'generate',nodeId:'previews',job:'hair'})
      const {state}=await command(page,'poll',{wizardId,since:job.revision,waitMs:2500})
      return state
    }
    const state=await generateHair(granted.revision)
    const {previews}=state.nodes
    assert.equal(previews.status,'review')
    assert.equal(previews.job,undefined)
    assert.ok(previews.outputs['hair-front']&&previews.outputs['hair-side'])
    assert.notEqual(previews.outputs['hair-front'],previews.outputs['hair-side'])
    assert.equal(state.nodes.body.status,'locked')
    const rejected=await dispatch({type:'reject',nodeId:'previews',text:'Shorter hair'})
    await page.reload()
    assert.deepEqual((await f.poll()).state,rejected)
    const revised=await generateHair(rejected.revision)
    assert.equal(revised.nodes.previews.status,'review')
    for(const slot of ['hair-front','hair-side'])
      assert.notEqual(revised.nodes.previews.outputs[slot],previews.outputs[slot])
    assert.equal(revised.nodes.previews.outputs['body-front'],previews.outputs['body-front'])
    const waiting=command(page,'poll',{wizardId,since:revised.revision,waitMs:2500})
    const approved=await dispatch({type:'approve',nodeId:'previews'})
    assert.deepEqual((await waiting).state,approved)
    assert.equal(approved.nodes.body.status,'ready')
  })

  test('long polls time out, cancel and reject a replaced wizard without exposing its data',async t=>{
    const {page,wizardId,saved}=await fixture(t)
    const result=await page.evaluate(async({wizardId,revision})=>{
      const {wizardCommand,newWizard}=await import('/controller.js')
      const poll=(waitMs,signal=new AbortController().signal)=>wizardCommand(
        'humanoit_wizard_poll',{wizardId,since:revision,waitMs},signal,{})
      const start=performance.now()
      const unchanged=await poll(40)
      const elapsed=performance.now()-start
      const controller=new AbortController()
      const abort=poll(2000,controller.signal).catch(e=>e.name)
      setTimeout(()=>controller.abort(),0)
      const aborted=await abort
      const replaced=poll(2000).catch(e=>e.message)
      await newWizard()
      return {unchanged,elapsed,aborted,replaced:await replaced}
    },{wizardId,revision:(await saved()).revision})
    assert.equal(result.unchanged.id,wizardId)
    assert.equal(result.unchanged.state,undefined)
    assert.ok(result.elapsed>=30)
    assert.equal(result.aborted,'AbortError')
    assert.match(result.replaced,/wizard changed/)
  })

  test('new and legacy wizards expose the fixed template without resetting existing fits',async t=>{
    const f=await fixture(t)
    const {page,saved,poll,command,wizardId}=f
    const review=await prepareViews(f)
    assert.equal(review.nodes.previews.outputs.template,fittingTemplateId)
    await f.dispatch({type:'approve',nodeId:'previews'})
    await f.dispatch({type:'progress',nodeId:'body',summary:'Checking posture'})
    const previous=await saved()
    await page.evaluate(async id=>{
      const {loadWizard,saveWizard}=await import('/controller.js')
      const {state}=await loadWizard()
      const legacy=structuredClone(state)
      delete legacy.nodes.previews.outputs.template
      delete legacy.images[id]
      legacy.revision++
      await saveWizard(state,legacy)
    },fittingTemplateId)
    await page.reload()
    const {state}=await poll()
    assert.deepEqual(state.nodes,previous.nodes)
    assert.deepEqual(state.images,previous.images)
    assert.equal(state.revision,previous.revision+2)
    const {image}=await command(page,'image',{wizardId,imageId:fittingTemplateId})
    assert.equal(image.mimeType,'image/png')
    assert.ok(image.data.startsWith('iVBOR'))
    await page.reload()
    assert.deepEqual((await poll()).state,state)
  })

  test('legacy completed previews migrate once, preserving rejected views and downstream work',async t=>{
    const f=await fixture(t)
    const {page,poll,saved}=f
    const review=await prepareViews(f)
    async function reloadWith(legacy){
      const stored=await page.evaluate(async input=>{
        const {loadWizard,saveWizard}=await import('/controller.js')
        const previous=(await loadWizard()).state
        input.revision=previous.revision+1
        await saveWizard(previous,input)
        return input
      },legacy)
      await page.reload()
      const {state}=await poll(stored.revision)
      assert.deepEqual(await saved(),state)
      return {stored,state}
    }
    const branches=['body','head','hair','clothing']
    for(const status of ['ready','working','done']){
      const legacy=structuredClone(review)
      legacy.nodes.previews.status=status
      if(status==='done')for(const key of branches)legacy.nodes[key].status='ready'
      const {state,stored}=await reloadWith(legacy)
      assert.equal(state.revision,stored.revision+1)
      assert.equal(state.nodes.previews.status,'review')
      for(const key of branches)assert.equal(state.nodes[key].status,'locked')
      await page.reload()
      assert.deepEqual((await poll()).state,state)
    }
    const progressed=structuredClone(review)
    progressed.nodes.previews.status='done'
    for(const key of branches)progressed.nodes[key].status='ready'
    progressed.nodes.hair.status='working'
    const rejected=structuredClone(review)
    rejected.nodes.previews.status='ready'
    rejected.nodes.previews.summary='Changes requested'
    const existing=await reloadWith(progressed)
    assert.deepEqual(existing.state,existing.stored)
    const {state}=await reloadWith(rejected)
    assert.equal(state.nodes.previews.status,'ready')
    assert.deepEqual(state.nodes.previews.rejectedOutputs,state.nodes.previews.outputs)
    const revising=await f.dispatch({type:'progress',nodeId:'previews',summary:'Checking the changes'})
    await page.reload()
    assert.deepEqual((await poll()).state,revising)
    await assert.rejects(f.dispatch({type:'progress',nodeId:'previews',status:'review'}),/Replace/)
  })
}

if(process.env.WIZARD_BROWSER==='1')test('approval without shared project access leaves the opted-in scan ready across reload',async t=>{
  const f=await fixture(t)
  await f.dispatch({type:'tripo',enabled:true})
  await prepareViews(f)
  const approved=await f.page.evaluate(async()=>{
    const {approveViews,snapshot}=await import('/controller.js')
    return approveViews({assistant:{}},snapshot())
  })
  assert.equal(approved.nodes.head.status,'ready')
  assert.equal(approved.nodes.head.job,undefined)
  await f.page.reload()
  assert.deepEqual((await f.poll()).state,approved)
  assert.equal(f.requests.some(path=>path.includes('/wizard/scan')),false)
})

if(process.env.WIZARD_BROWSER==='1')test('approval starts a single enabled head scan, preserves its receipt and tracks the actual mesh through apply',async t=>{
  const f=await fixture(t)
  const {page,dispatch,saved,poll,update,wizardId}=f
  const calls=[]
  let submitted=0,saves=0
  const bytes=Buffer.from(await triangle().arrayBuffer())
  await page.route('**/api/humanoit/wizard/scan',route=>{
    const payload=route.request().postDataJSON()
    assert.equal(payload.nodeId,'head')
    assert.deepEqual(Object.keys(payload.images),['front','left'])
    if(!calls.includes(payload.requestId))submitted++
    calls.push(payload.requestId)
    return route.fulfill({json:{task:'already-submitted'}})
  })
  await page.route('**/api/humanoit/wizard/poll',route=>calls.length===1?
    route.fulfill({status:400,json:{error:'Invalid Tripo download host.'}}):
    route.fulfill({body:bytes,contentType:'model/gltf-binary'}))
  await page.route('**/api/humanoit/projects?file=*',route=>{
    saves++
    const file=new URL(route.request().url()).searchParams.get('file')
    assert.match(file,/^wizard-head-.*\.glb$/)
    assert.deepEqual(route.request().postDataBuffer(),bytes)
    return route.fulfill({json:{file,version:'one'}})
  })
  await dispatch({type:'tripo',enabled:true})
  await prepareViews(f,previewSlots.filter(slot=>!slot.startsWith('face-')))
  // Use distinct, synthetic portraits without submitting them to a provider.
  await page.evaluate(async()=>{
    const {dispatch}=await import('/controller.js')
    const canvas=document.createElement('canvas')
    for(const [slot,color] of [['face-front','salmon'],['face-side','blue']]){
      const ctx=canvas.getContext('2d')
      ctx.fillStyle=color
      ctx.fillRect(0,0,canvas.width,canvas.height)
      const png=await new Promise(done=>canvas.toBlob(done))
      await dispatch({type:'output',nodeId:'previews',slot,files:[new File([png],slot+'.png',{type:'image/png'})]})
    }
  })
  assert.equal((await saved()).nodes.previews.status,'review')
  assert.equal(calls.length,0)
  const launched=await page.evaluate(async()=>{
    const {approveViews,snapshot}=await import('/controller.js')
    return approveViews({assistant:{scanSignal:new AbortController().signal}},snapshot())
  })
  assert.equal(launched.nodes.head.job,'scan')
  assert.equal(launched.nodes.body.status,'ready')
  const idle=()=>page.evaluate(async()=>{
    const {snapshot,subscribe}=await import('/controller.js')
    if(!snapshot().nodes.head.job)return
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error(JSON.stringify(snapshot().nodes.head))),5000)
      const off=subscribe(()=>{
        if(snapshot().nodes.head.job)return
        clearTimeout(timer)
        off()
        resolve()
      })
    })
  })
  await idle()
  assert.equal((await saved()).nodes.head.summary,'Invalid Tripo download host.')
  assert.equal((await saved()).nodes.head.status,'error')
  await page.reload()
  const recovered=(await poll()).state
  assert.equal(calls.length,1)
  await update(recovered.revision,{type:'scan',nodeId:'head'})
  await idle()
  const scanned=await saved()
  assert.equal(calls.length,2)
  assert.equal(submitted,1)
  assert.equal(saves,1)
  assert.ok(scanned.nodes.head.scanFile)
  await assert.rejects(update(scanned.revision,{type:'scan',nodeId:'head'}),/already available/)
  await assert.rejects(update(scanned.revision,{type:'progress',nodeId:'head',status:'done'}),/3D surface/)
  const head=await page.evaluate(async wizardId=>{
    const {snapshot,headFit,headOrbit,SphereGeometry,MeshBVH}=await import('/controller.js')
    const g=new SphereGeometry(1,32,16).scale(70,110,90).translate(0,-5,-45)
    const scan=new MeshBVH(g),data={triangles:g.index.array}
    const p=g.attributes.position.array.map((v,i)=>(v+[0,1602,55][i%3])/1000)
    const registration={rms:1.3,matrix:[1]}
    const file=snapshot().nodes.head.scanFile
    const ctx={origin:{},s:{engine:'epic',head:{preset:'neutral'}},snapshot(){return structuredClone(this.s)},edit(fn){fn(this.s)}}
    const report={All:{n:5,mean:.42,p90:.82,withinMm:{'0.5':2,'1':5,'2':5}}}
    const motion={channel:'blink',steps:101,extraPoses:16,flaggedSteps:0,threshold:.07,flags:[],
      worst:{expression:'smile',measured:6,vertices:[0,1,2],low:0,reversed:0,degenerate:0,min:.81}}
    const worker=async(_ctx,_file,item,args)=>item.verify?
      (item.frozen===registration?{...headOrbit(data,scan,p),registration,rms:1.3}:null):
      args.marks?{...headOrbit(data,scan,p,p),registration,rms:1.3,fit:{head:{preset:'neutral',changed:true},
      report:{history:[{},{}],samples:95,excludedSamples:1,limits:[],controls:8,stop:'ok',
        review:{initial:report,sliders:report,final:report,regressions:[],normalWarnings:0,
          guardMotion:null,refinement:null,addedPoints:0,safetyFlags:[],motion}}}}:{sha256:'synthetic'}
    const encode=()=>({mimeType:'image/png',data:document.createElement('canvas').toDataURL().split(',')[1]})
    const call=(name,args)=>headFit(ctx,'humanoit_'+name,args,{guard(){},signal:new AbortController().signal},
      {id:'test',readMesh:async()=>new File(['mock'],file)},worker,encode)
    const {overviewId}=await call('head_overview',{file,wizardId,turn:0})
    const {fitId,image,orbit}=await call('fit_head',{overviewId,marks:Array(7).fill([400,400]),intensive:true})
    if(!image.data||orbit.angles.length!==42)throw Error('Missing diagnostics')
    await call('apply_head_fit',{fitId})
    if(!ctx.s.head.changed)throw Error('No edit applied')
    const revision=snapshot().revision
    ctx.s.head.laterEdit=true
    const check=await call('verify_head',{overviewId})
    if(check.orbit.before||check.orbit.after.measured!==42||snapshot().revision!==revision||!ctx.s.head.laterEdit)
      throw Error('Expected a read-only recheck in the original frame')
    return snapshot().nodes.head
  },wizardId)
  assert.equal(head.surface.decision,'applied')
  assert.equal(head.surface.blinkSteps,101)
  assert.equal(head.surface.meanMm,.42)
  assert.ok(head.outputs['scan-view'])
  assert.ok(head.outputs['scan-orbit'])
  assert.equal(head.surface.orbit.after.measured,42)
  assert.equal(head.surface.orbit.angles,undefined)
  await page.reload()
  assert.deepEqual((await poll()).state.nodes.head,head)
  assert.equal(calls.length,2)
})


if(process.env.WIZARD_BROWSER==='1')test('a failed local comparison cannot create an empty review or approve a fit',async t=>{
  const f=await fixture(t)
  await prepareViews(f)
  const state=await f.dispatch({type:'approve',nodeId:'previews'})
  await f.page.route('**/automation/review-capture.js',route=>route.fulfill({contentType:'text/javascript',body:
    "export async function captureBranch(){throw Error('Synthetic camera failure')}"
  }))
  await assert.rejects(f.update(state.revision,{type:'fitPreview',nodeId:'head'}),/Synthetic camera failure/)
  await assert.rejects(f.update(state.revision,{type:'progress',nodeId:'hair',status:'done'}),/Synthetic camera failure/)
  assert.deepEqual(await f.saved(),state)
  assert.equal((await f.poll()).state.nodes.assembly.status,'locked')
  await assert.rejects(f.dispatch({type:'approve',nodeId:'hair'}),/awaiting review/)
})
