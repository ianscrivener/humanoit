import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {generate,generationPlan} from '../../src/wizard/generation.js'
import {createWizard,fittingTemplateId,previewSlots,reduceWizard} from '../../src/wizard/model.js'

function fixture(){
  let state=createWizard()
  for(const id of ['a','b','c','master',fittingTemplateId,'side'])state.images[id]={id}
  state=reduceWizard(state,{type:'start',text:'Use coat B.',images:['a','b']})
  state=reduceWizard(state,{type:'message',nodeId:'ideation',text:'Additional chat',images:['c']})
  return state
}

function approved(){
  let state=fixture()
  state.nodes.previews.outputs.template=fittingTemplateId
  state=reduceWizard(state,{type:'output',nodeId:'ideation',slot:'master',images:['master']})
  state=reduceWizard(state,{type:'progress',nodeId:'ideation',status:'review'})
  return reduceWizard(state,{type:'approve',nodeId:'ideation'})
}

test('master uses the initial brief and references, with explicit image order for iterations',()=>{
  const args={state:fixture(),nodeId:'ideation',job:'master'}
  const first=generationPlan(args)
  assert.equal(first.aspectRatio,'9:16')
  assert.deepEqual(first.ids,['a','b'])
  assert.match(first.prompt,/Use coat B/)
  assert.doesNotMatch(first.prompt,/Additional chat/)
  const edit=generationPlan({...args,imageIds:['master','c'],prompt:'Use hat 2.'})
  assert.deepEqual(edit.ids,['master','c'])
  assert.match(edit.prompt,/Use hat 2/)
})

test('all six jobs send the fixed fitting template second, ahead of profiles and extra references',()=>{
  const state=approved()
  const outputs=state.nodes.previews.outputs
  outputs['body-side']='side'
  outputs['dressed-side']='a'
  const plan=(job,imageIds)=>generationPlan({state,nodeId:'previews',job,imageIds})
  for(const job of ['body-front','body-back','dressed-front','dressed-back','face','hair']){
    const {ids,aspectRatio,prompt}=plan(job,[fittingTemplateId,'c'])
    const profile=job.endsWith('-back')?[outputs[job.replace('back','side')]]:[]
    assert.deepEqual(ids,['master',fittingTemplateId,...profile,'c'])
    assert.equal(aspectRatio,'16:9')
    assert.match(prompt,/Image 2 is the fitting template/)
    assert.match(prompt,/facing LEFT/)
    assert.doesNotMatch(prompt,/Use coat B/)
    if(profile.length)assert.match(prompt,/from behind[\s\S]*profile in image 3/)
  }
  assert.match(plan('body-front').prompt,/fitting outfit in image 2/)
  assert.match(plan('body-front').prompt,/chest shape and depth exclusively from image 1/)
  assert.match(plan('dressed-front').prompt,/complete original outfit/)
  assert.match(plan('face').prompt,/bald look in image 2/)
  assert.match(plan('hair').prompt,/original hairstyle from image 1/)
  delete outputs.template
  assert.throws(()=>plan('hair'),/template is missing/)
})

test('invalid requests fail before preparing images or submitting a chargeable request',()=>{
  const state=fixture(),args={state,nodeId:'ideation',job:'master'}
  assert.throws(()=>generationPlan({...args,imageIds:['unknown']}),/missing/)
  assert.throws(()=>generationPlan({...args,imageIds:[]}),/1–14/)
  assert.throws(()=>generationPlan({...args,prompt:'x'.repeat(16000)}),/Shorten/)
  assert.throws(()=>generationPlan({...args,job:'body-front'}),/Unknown/)
  assert.throws(()=>generationPlan({...args,nodeId:'previews',job:'hair'}),/not ready/)
  assert.throws(()=>generationPlan({...args,state:reduceWizard(state,{type:'pause'})}),/not ready/)
  assert.throws(()=>generationPlan({...args,state:approved()}),/not ready/)
})

test('revoked and inaccessible images fail before any request',async()=>{
  const options={state:fixture(),nodeId:'ideation',job:'master',imageUrl:()=>''}
  await assert.rejects(generate({...options,signal:AbortSignal.abort()}),{name:'AbortError'})
  await assert.rejects(generate(options),/unavailable/)
})

// WIZARD_BROWSER=1 node --test tests/wizard/generation.test.mjs
if(process.env.WIZARD_BROWSER==='1')test('one synthetic portrait and six paired sheets produce the master and ten full-resolution views',async t=>{
  const bundle=await build({entryPoints:['src/wizard/generation.js'],format:'esm',bundle:true,write:false})
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname
    if(path==='/')return route.fulfill({body:'<title>Wizard</title>',contentType:'text/html'})
    if(path==='/generation.js')return route.fulfill({body:bundle.outputFiles[0].text,contentType:'text/javascript'})
    return route.abort()
  })
  await page.goto('https://editor.test/')
  const results=await page.evaluate(async({initial,approved})=>{
    const {generate}=await import('/generation.js')
    const canvas=document.createElement('canvas'),g=canvas.getContext('2d')
    canvas.width=9
    canvas.height=6
    g.fillStyle='red'
    g.fillRect(0,0,4,6)
    g.fillStyle='blue'
    g.fillRect(4,0,5,6)
    const sheet=canvas.toDataURL()
    canvas.width=4
    const portrait=canvas.toDataURL()
    const url=URL.createObjectURL(await new Promise(resolve=>canvas.toBlob(resolve)))
    const calls=[],fetch=window.fetch.bind(window)
    window.fetch=(uri,init)=>{
      if(uri!=='/api/humanoit/wizard/generate')return fetch(uri,init)
      const {requestId,images,aspectRatio}=JSON.parse(init.body)
      calls.push({requestId,count:images.length,header:init.headers['X-Humanoit']})
      return Response.json({image:aspectRatio==='9:16'?portrait:sheet})
    }
    const outputs={}
    for(const job of ['master','body-front','body-back','dressed-front','dressed-back','face','hair']){
      const files=await generate({
        job,state:job==='master'?initial:approved,nodeId:job==='master'?'ideation':'previews',imageUrl:()=>url
      })
      for(const [slot,file] of Object.entries(files)){
        if(outputs[slot])throw Error('Duplicate output '+slot)
        const image=await createImageBitmap(file)
        canvas.width=image.width
        g.drawImage(image,0,0)
        outputs[slot]=[image.width,image.height,...g.getImageData(0,0,1,1).data]
        image.close()
      }
    }
    const failed=[]
    for(const response of [Response.json({image:portrait}),Response.json({error:'No credits'},{status:400})]){
      window.fetch=()=>Promise.resolve(response)
      try{await generate({job:'face',state:approved,nodeId:'previews',imageUrl:()=>url})}
      catch(error){failed.push(error.message)}
    }
    URL.revokeObjectURL(url)
    return {calls,outputs,failed}
  },{initial:fixture(),approved:approved()})
  assert.match(results.failed[0],/landscape/)
  assert.equal(results.failed[1],'No credits')
  assert.deepEqual(results.calls.map(call=>call.count),[2,2,2,2,2,2,2])
  assert.equal(new Set(results.calls.map(call=>call.requestId)).size,7)
  assert.ok(results.calls.every(call=>call.header==='wizard'))
  assert.deepEqual(results.outputs.master,[4,6,0,0,0,0])
  assert.equal(Object.keys(results.outputs).length,11)
  for(const slot of previewSlots){
    assert.deepEqual(results.outputs[slot],slot.endsWith('-side')?[5,6,0,0,255,255]:[4,6,255,0,0,255])
  }
})
