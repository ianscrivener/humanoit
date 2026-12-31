// Run against npm run dev:backend. Disposable browser, no paid requests,
// simulated project storage, synthetic references and response sheets.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {resolve} from 'node:path'
import {createBridge} from '../../mcp/bridge.mjs'
import {previewSlots} from '../../src/wizard/model.js'

const origin=new URL(process.env.HUMANOIT_URL||'http://127.0.0.1:5848').origin
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
const context=await browser.newContext({viewport:{width:1390,height:860}})
let page=await context.newPage()
// Keep disposable QA away from the default port used by live assistants.
const port=25867
await context.route('**/companion/ports.mjs*',route=>route.fulfill({
  contentType:'application/javascript',body:'export const mcpPorts=['+port+']'
}))
const bridge=createBridge(origin,port)
const errors=[]
context.on('weberror',event=>errors.push(event.error().message))
const button=name=>page.getByRole('button',{name,exact:true})
const click=async name=>button(name).click()
const zoomButton=name=>page.locator('.hw-graph-controls').getByRole('button',{name,exact:true})
const ideation=page.locator('[data-node="ideation"]')
const selection=()=>page.evaluate(()=>getSelection().toString())
async function dragText(locator,dx,dy=0){
  const {x,y,height}=await locator.boundingBox()
  await page.mouse.move(x+2,y+height/2)
  await page.mouse.down()
  await page.mouse.move(x+2+dx,y+height/2+dy,{steps:6})
  await page.mouse.up()
}
async function checkPorts(){
  const result=await page.locator('.hw-graph-scene').evaluate(scene=>{
    const wires=scene.querySelectorAll('.hw-graph-wires path')
    const ports=scene.querySelectorAll('.hw-graph-port')
    if(!wires.length||ports.length!==2*wires.length)return 'Missing ports'
    for(const path of wires){
      const {from,to}=path.dataset
      for(const [node,peer,side,distance] of [[from,to,'out',0],[to,from,'in',path.getTotalLength()]]){
        const port=scene.querySelector(`[data-node="${node}"] .hw-graph-port[data-side="${side}"][data-peer="${peer}"]`)
        const rect=port.getBoundingClientRect()
        const point=path.getPointAtLength(distance).matrixTransform(path.getScreenCTM())
        if(!rect.width||Math.hypot(point.x-rect.x-rect.width/2,point.y-rect.y-rect.height/2)>.5)return `Misaligned ${from} → ${to} on ${node}`
        if(port.style.getPropertyValue('--hw-cable')!==path.getAttribute('stroke'))return `Wrong port color on ${node}`
      }
    }
    return 'ok'
  })
  assert.equal(result,'ok')
}
async function fitAll(){
  await zoomButton('Fit all').click()
  await checkPorts()
  assert.ok(await page.locator('.hw-graph-viewport').evaluate(view=>{
    const bounds=view.getBoundingClientRect()
    return [...view.querySelectorAll('.hw-graph-card')].every(card=>{
      const rect=card.getBoundingClientRect()
      return rect.top>=bounds.top&&rect.bottom<=bounds.bottom&&rect.left>=bounds.left&&rect.right<=bounds.right
    })
  }),'Every node fits inside the visible canvas')
}
async function checkNavigation(){
  const initial=await ideation.boundingBox()
  await dragText(ideation.locator('.hw-card-header h3'),80,30)
  assert.equal(await selection(),'')
  assert.equal((await ideation.boundingBox()).x,initial.x+80)
  await page.mouse.move(90,230)
  await page.mouse.wheel(0,100)
  await page.waitForFunction(width=>document.querySelector('[data-node=ideation]').getBoundingClientRect().width<width,initial.width)
  await zoomButton('Actual size').click()
  await zoomButton('Zoom out').click()
  assert.equal(await zoomButton('Actual size').innerText(),'95%')
  await zoomButton('Zoom in').click()
  assert.equal(await zoomButton('Actual size').innerText(),'100%')
  await checkPorts()
  const input=ideation.locator('textarea')
  await input.fill('Use the coat from photo 1')
  await input.press('0')
  await input.press('ControlOrMeta+a')
  assert.ok(await input.evaluate(el=>el.selectionEnd-el.selectionStart===el.value.length))
  await fitAll()
  await ideation.click()
  assert.equal(await input.inputValue(),'Use the coat from photo 10')
  assert.equal((await ideation.boundingBox()).width,initial.width)
}
try{
  let requests=0,portrait,sheet,project
  const filename='Wizard QA.humanoit'
  await context.route('**/api/humanoit/projects**',route=>{
    const req=route.request(),url=new URL(req.url())
    if(url.pathname.endsWith('/hairstyles'))return route.fulfill({json:{hairstyles:[]}})
    if(!url.search)return route.fulfill({json:{projects:[]}})
    if(url.searchParams.get('file')!==filename)return route.abort()
    if(req.method()==='POST'){
      project=req.postDataBuffer()
      return route.fulfill({json:{file:filename,version:'v1',updated:Date.now()}})
    }
    return route.fulfill({body:project,contentType:'application/octet-stream',headers:{'X-Project-Version':'v1'}})
  })
  await context.route('**/api/humanoit/keys',route=>route.fulfill({json:{gemini:true,tripo:true}}))
  await context.route('**/api/humanoit/wizard/**',async route=>{
    const path=new URL(route.request().url()).pathname
    if(path.endsWith('/template'))return route.fulfill({contentType:'image/png',body:Buffer.from(sheet.split(',')[1],'base64')})
    if(path.endsWith('/models'))return route.fulfill({json:{models:[{id:'nano-banana',shortName:'Nano Banana',provider:'Google',settings:'gemini',status:'ready'}],
      meshes:[{id:'tripo',shortName:'Tripo',provider:'Tripo',settings:'tripo',status:'ready'}]}})
    if(!path.endsWith('/generate'))return route.abort()
    requests++
    const {aspectRatio}=route.request().postDataJSON()
    // Give every approved view its own color, distinct from the uploaded
    // portrait, so checking the comparison also checks which source it used.
    // Plain boxes on a light backdrop give registration a crown, neck, feet
    // and the outstretched arms of a front T without depicting a person.
    const image=aspectRatio==='9:16'?portrait:await page.evaluate(job=>{
      const canvas=document.createElement('canvas')
      canvas.width=640
      canvas.height=360
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='#eee'
      ctx.fillRect(0,0,640,360)
      const figure=[[142,20,36,50],[128,70,64,130],[128,200,28,140],[164,200,28,140]]
      const head=[[85,60,150,200],[125,260,70,60],[50,320,220,40]]
      for(const [i,g] of [90,180].entries()){
        ctx.fillStyle=`rgb(${job*25},${g},130)`
        const boxes=job>5?head:i?figure:[...figure,[20,72,280,18]]
        for(const [x,y,w,h] of boxes)ctx.fillRect(i*320+x,y,w,h)
      }
      return canvas.toDataURL()
    },requests)
    return route.fulfill({json:{image}})
  })
  await page.goto(origin)
  ;[portrait,sheet]=await page.evaluate(()=>[false,true].map(wide=>{
    const canvas=document.createElement('canvas')
    canvas.width=wide?200:80
    canvas.height=140
    const ctx=canvas.getContext('2d')
    ctx.fillStyle='#c86429'
    ctx.fillRect(0,0,100,140)
    return canvas.toDataURL()
  }))
  await click('New Project')
  await page.waitForFunction(()=>document.documentElement.dataset.ready==='true',null,{timeout:60000})
  await click('Open wizard')
  await page.waitForSelector('.hw-drop',{timeout:60000})
  await checkNavigation()
  assert.equal(await ideation.locator('.hw-guide li').count(),3)
  assert.equal(await page.locator('.pg-open-wizard').getAttribute('aria-pressed'),'true')
  await click('Open wizard')
  assert.equal(await page.locator('.hw-root').count(),0)
  await click('Open wizard')
  await page.waitForSelector('.hw-drop')
  assert.equal(await ideation.locator('textarea').inputValue(),'Use the coat from photo 10')
  await page.evaluate(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('Clipboard unavailable')}}})
  })
  await click('Copy LLM instructions')
  await page.locator('.hw-copy-manual textarea').waitFor()
  assert.ok(await page.locator('.hw-copy-manual textarea').evaluate(({value})=>{
    const [wizard,mcp]=value.split('\n\nMCP instructions\n')
    return wizard.includes('humanoit_wizard_poll')&&mcp?.includes('humanoit_pair with code')
  }))
  await click('Done')
  assert.equal(await ideation.getAttribute('data-phase'),'ready')
  await ideation.locator('input[type=file]').setInputFiles({
    name:'reference.png',mimeType:'image/png',buffer:Buffer.from(portrait.split(',')[1],'base64')
  })
  await click('Start')
  await page.waitForSelector('[data-node=ideation][data-phase=handoff]')
  await page.evaluate(()=>{
    navigator.clipboard.writeText=async text=>{window.copied=text}
  })
  await page.locator('#hw-pair-code').waitFor()
  await page.locator('.hw-pair').click()
  for(const name of ['Allow editor control','Allow viewport captures','Allow project files'])
    assert.ok(await page.getByRole('checkbox',{name}).isChecked())
  await click('Copy pairing and wizard instructions')
  await page.waitForFunction(()=>!!window.copied)
  assert.ok(await page.evaluate(()=>window.copied.includes('humanoit_wizard_poll')&&
    !/wait for my instructions/i.test(window.copied)&&window.copied.includes('humanoit_pair with code')))
  await page.locator('.settings-footer').getByRole('button',{name:'Cancel'}).click()
  await page.evaluate(()=>{window.copied=''})
  await click('Copy LLM instructions')
  await page.waitForFunction(()=>!!window.copied)
  await page.waitForSelector('[data-node=ideation][data-phase=waiting]')
  const {id,code}=await page.evaluate(()=>{
    const text=window.copied
    const [wizard,mcp]=text.split('\n\nMCP instructions\n')
    if(!wizard.includes('humanoit://wizard')||!wizard.includes('humanoit_wizard_poll')||!mcp?.includes('humanoit_pair with code')||
      !text.includes('"status":"working"')||/wait for my instructions/i.test(text))throw Error('Missing wizard start instructions')
    return {id:text.match(/"wizardId":"([a-f0-9-]+)"/)[1],code:text.match(/code ([a-f0-9-]+)/)[1]}
  })
  assert.ok(await page.evaluate(path=>window.copied.includes(path),resolve('mcp/server.mjs')))
  await bridge.pair(code)
  const call=(name,args)=>bridge.call('humanoit_'+name,args)
  const wizard=(name,args={})=>call('wizard_'+name,{wizardId:id,...args})
  const poll=async()=> (await wizard('poll')).state
  const update=async event=>wizard('update',{event,revision:(await poll()).revision})
  const progress=(nodeId,status='done')=>update({type:'progress',nodeId,status})
  assert.equal((await poll()).started,true)
  await update({type:'progress',nodeId:'ideation',status:'working',summary:'Checking the character against your references',
    agents:['Coordinator','Portrait','Wardrobe'].map(name=>({id:name,name,tokens:null,summary:'Reviewing references'}))})
  await ideation.locator('.hw-graph-edge').waitFor()
  const last=await poll()
  await page.reload({waitUntil:'domcontentloaded'})
  const connection=await call('inspect',{})
  assert.ok(connection.capture&&connection.files&&connection.access==='control')
  await assert.rejects(wizard('update',{revision:last.revision,event:{type:'reply',nodeId:'ideation',text:'Unsafe replay'}}),/Poll the current wizard/)
  const restored=(await wizard('poll',{since:last.revision})).state
  assert.deepEqual(restored,last)
  assert.ok(await page.evaluate(code=>![JSON.stringify(localStorage),JSON.stringify(sessionStorage)].some(s=>s.includes(code)),code))
  assert.ok(await page.evaluate(async()=>{
    const {link}=JSON.parse(localStorage.getItem('humanoit.mcp.preferences'))
    const db=await new Promise(resolve=>{indexedDB.open('humanoit.mcp').onsuccess=e=>resolve(e.target.result)})
    const record=await new Promise(resolve=>{db.transaction('links').objectStore('links').get(link).onsuccess=e=>resolve(e.target.result)})
    db.close()
    return record.key instanceof CryptoKey&&!record.key.extractable&&record.previous===undefined
  }))
  await ideation.locator('.hw-graph-edge').waitFor()
  assert.equal(await ideation.getAttribute('data-phase'),'working')
  assert.equal(await ideation.locator('.hw-activity[open],.hw-card-wait').count(),0)
  const chat=ideation.locator('.hw-messages')
  assert.ok((await chat.boundingBox()).height>350)
  const gap=()=>chat.evaluate(el=>el.getBoundingClientRect().bottom-el.querySelector('.hw-message:last-child').getBoundingClientRect().bottom)
  assert.ok(Math.abs(await gap())<4,'A short chat sits against the composer')
  await ideation.locator('.hw-activity summary').click()
  assert.equal(await ideation.locator('.hw-agent').count(),3)
  await ideation.locator('.hw-activity summary').click()
  await click('Pause all')
  await page.waitForSelector('[data-node=ideation][data-phase=paused]')
  assert.equal(await ideation.locator('.hw-graph-edge').count(),0)
  await assert.rejects(update({type:'reply',nodeId:'ideation',text:'Wait'}),/paused/)
  await click('Resume')
  await page.waitForSelector('.hw-header button:has-text("Pause all")')
  await dragText(ideation.locator('.hw-message p').first(),120)
  assert.ok((await selection()).includes('coat'),'Chat messages remain selectable')
  await update({type:'reply',nodeId:'ideation',text:'A long conversation.\n'.repeat(24)})
  const messages=ideation.locator('.hw-messages')
  await page.waitForFunction(()=>document.querySelector('[data-node=ideation] .hw-messages').scrollTop>0)
  const offset=await messages.evaluate(el=>el.scrollTop)
  await messages.hover()
  await page.mouse.wheel(0,-95)
  await page.waitForFunction(y=>document.querySelector('[data-node=ideation] .hw-messages').scrollTop<y,offset)
  assert.equal(await zoomButton('Actual size').innerText(),'100%')
  const position=await messages.evaluate(el=>el.scrollTop)
  await update({type:'reply',nodeId:'ideation',text:'Another update'})
  await ideation.getByText('Another update').waitFor()
  assert.equal(await messages.evaluate(el=>el.scrollTop),position)
  await ideation.getByRole('button',{name:'Latest'}).click()
  assert.ok(Math.abs(await gap())<4,'Latest returns to the newest message')
  const ref=(await poll()).nodes.ideation.messages[0].images[0]
  assert.equal((await wizard('image',{imageId:ref})).image.data,portrait.split(',')[1])
  const generate=async(nodeId,job)=>{
    await update({type:'generate',nodeId,job})
    for(let i=0;i<100;++i){
      const node=(await poll()).nodes[nodeId]
      if(!node.job){assert.equal(node.status,job==='hair'?'review':'working',node.summary);return}
      await page.waitForTimeout(50)
    }
    assert.fail('Generation did not settle')
  }
  await assert.rejects(generate('ideation','master'),/Enable image generation/)
  await page.locator('.hw-allow').first().click()
  await page.waitForSelector('.hw-allow[aria-checked=true]')
  await generate('ideation','master')
  await progress('ideation','review')
  await click('Approve')
  await page.waitForSelector('[data-node="previews"] [data-status="ready"]')
  const overview=id=>page.locator('[data-node="'+id+'"] .hw-graph-label')
  await fitAll()
  for(const job of ['body-front','body-back','dressed-front','dressed-back','face','hair']){
    await generate('previews',job)
    if(job==='body-front'){
      await overview('previews').getByText('2/10',{exact:true}).waitFor()
      assert.equal(await overview('previews').locator('img').count(),2)
    }
  }
  const grid=overview('previews')
  assert.deepEqual(await grid.locator('[data-slot] img').evaluateAll(els=>els.map(el=>el.parentElement.dataset.slot)),previewSlots)
  assert.deepEqual(await grid.locator('[data-slot]').evaluateAll(els=>{
    const rows=new Map()
    for(const el of els)rows.set(el.offsetTop,1+(rows.get(el.offsetTop)||0))
    return [...rows.values()]
  }),[3,3,4])
  assert.equal(await grid.locator('small').innerText(),'10/10')
  await page.locator('.hw-graph-card[data-node="previews"]').click()
  await page.locator('.hw-review-sheet img').last().waitFor()
  assert.equal(requests,7)
  const previews=(await poll()).nodes.previews
  for(const slot of previewSlots)assert.ok(previews.outputs[slot])
  const branches=['body','head','hair','clothing']
  const review=await poll()
  assert.equal(review.nodes.previews.status,'review')
  for(const id of branches)assert.equal(review.nodes[id].status,'locked')
  await assert.rejects(progress('previews'),/approval/)
  await click('Review 10 views')
  const views=page.locator('.hw-review-sheet')
  assert.equal(await views.locator('img').count(),10)
  await views.locator('button').last().click()
  await click('Close preview')
  const waiting=wizard('poll',{since:review.revision,waitMs:25000})
  await click('Approve 10 views')
  const after=(await waiting).state
  assert.equal(after.nodes.previews.status,'approved')
  for(const id of branches){
    assert.equal(after.nodes[id].status,'ready')
    await progress(id,'working')
  }
  await assert.rejects(update({type:'fitHair',nodeId:'hair'}),/internal research/)
  await assert.rejects(update({type:'scan',nodeId:'body'}),/Enable 3D scans/)
  await update({type:'add',title:'Coat'})
  const garment=Object.keys((await poll()).nodes).find(id=>id.startsWith('apparel-'))
  assert.ok(garment)
  const garmentNode=page.locator('[data-node="'+garment+'"]')
  const reportPiece=agents=>update({type:'progress',nodeId:garment,agents,
    summary:agents.length?'Fitting the collar':'Waiting for the base layer'})
  const maker={id:'maker',name:'Coat maker',tokens:null,summary:'Checking the collar'}
  await reportPiece([maker])
  await garmentNode.locator('.hw-graph-edge').waitFor({state:'attached'})
  await reportPiece([])
  await garmentNode.locator('.hw-card[data-phase=queued]').waitFor({state:'attached'})
  assert.equal(await garmentNode.locator('.hw-graph-edge').count(),0)
  assert.equal((await poll()).nodes[garment].activity,'queued')
  await reportPiece([maker])
  await garmentNode.locator('.hw-graph-edge').waitFor({state:'attached'})
  assert.equal((await poll()).nodes[garment].activity,'working')
  if(process.env.WIZARD_QA_TIMEOUT==='1'){
    const before=await poll()
    await garmentNode.locator('.hw-card[data-phase=inactive]').waitFor({state:'attached',timeout:135000})
    assert.equal(await garmentNode.locator('.hw-graph-edge').count(),0)
    const after=await poll()
    assert.equal(after.revision,before.revision)
    assert.equal(after.nodes[garment].activity,'inactive')
    assert.deepEqual(after.nodes[garment].agents,[])
    await reportPiece([maker])
    await garmentNode.locator('.hw-graph-edge').waitFor({state:'attached'})
    console.log('Silent maker expired without a revision change and resumed on a fresh report.')
  }
  await update({type:'reply',nodeId:garment,text:'Checking seams'})
  const {presets,version}=await call('list_outfit',{})
  const preset=presets.find(p=>p.type==='sandTop')||presets[0]
  const outfit=await call('wear_garment',{preset:preset.id,version})
  assert.ok(outfit.layers.some(item=>item.id===outfit.added))
  const {styles,current}=await call('list_hairstyles',{})
  const cut=styles.find(s=>s.id.startsWith('preset:'))
  const applied=await call('apply_hairstyle',{expected:current.revision,id:cut.id})
  const edited=await call('groom_hair',{expected:applied.revision,changes:{gloss:46}})
  assert.equal(edited.settings.gloss,46)
  const working=await poll()
  // Wizard revisions and the character are stored independently. Reload
  // with a live MCP link before saving any project or submitting the fit.
  page.once('dialog',dialog=>dialog.accept())
  await page.reload()
  assert.ok((await call('inspect',{})).capture)
  assert.deepEqual(await poll(),working)
  await page.locator('.hw-root').waitFor()
  assert.deepEqual(await page.evaluate(id=>[
    humanoit.s.look.groom?.gloss,humanoit.s.wardrobe?.items.some(layer=>layer.id===id),humanoit.files.dirty()
  ],outfit.added),[46,true,true])
  assert.equal(project,undefined)
  console.log('Recovered in-progress hair and clothing with the same wizard revision and MCP link.')
  assert.deepEqual(working.nodes.head.referenceViews,{front:previews.outputs['face-front'],side:previews.outputs['face-side']})
  const previewHead=()=>wizard('publish',{nodeId:'head',slot:'fit-preview',revision:working.revision,capture:{}})
  // Matched views render a private figure on the editor's GPU context. Fail
  // the profile after the front was drawn. No half-comparison, changed
  // revision, borrowed target or hidden groom should survive.
  await page.evaluate(()=>{
    const {renderer,figure}=window.humanoit.stage
    const {render}=renderer,target=renderer.getRenderTarget()
    const live=()=>figure.portrait.hair.visible||figure.studio.root.visible
    const frames=[]
    window.restoreCapture=()=>{
      renderer.render=render
      return {frames,live:live(),target:renderer.getRenderTarget()===target}
    }
    renderer.render=(scene,camera)=>{
      const size=renderer.getRenderTarget()
      if(size?.width===1024&&size.height===1152){
        const hair=scene.getObjectByName('Hair Studio')
        frames.push({private:hair!==figure.studio.root,hair:hair.visible,live:live()})
        if(frames.length===2)throw Error('Interrupted profile')
      }
      return render.call(renderer,scene,camera)
    }
  })
  await assert.rejects(previewHead(),/Interrupted profile/)
  const frame={private:true,hair:false,live:true}
  assert.deepEqual(await page.evaluate(()=>window.restoreCapture()),{frames:[frame,frame],live:true,target:true})
  assert.ok((await call('list_hairstyles',{})).current.visible)
  assert.deepEqual(await poll(),working)
  await previewHead()
  const interim=(await poll()).nodes.head
  assert.equal(interim.status,'working')
  assert.equal(interim.outputs['review-sheet'],undefined)
  assert.ok(interim.outputs['fit-preview'])
  assert.ok((await call('list_hairstyles',{})).current.visible)
  assert.equal(requests,7)
  const checkSheet=async(id,job,portrait)=>{
    const {image}=await wizard('image',{imageId:id})
    const colors=await page.evaluate(async({image,portrait})=>{
      const img=new Image()
      img.src='data:'+image.mimeType+';base64,'+image.data
      await img.decode()
      const canvas=document.createElement('canvas')
      canvas.width=img.width
      canvas.height=img.height
      const ctx=canvas.getContext('2d')
      ctx.drawImage(img,0,0)
      const pixel=(x,y)=>[...ctx.getImageData(x,y,1,1).data].slice(0,3)
      return portrait?[pixel(616,600),pixel(616,1800)]:[pixel(412,805),pixel(2012,805)]
    },{image,portrait})
    assert.deepEqual(colors,[[job*25,90,130],[job*25,180,130]])
  }
  await checkSheet(interim.outputs['fit-preview'],6,true)
  await fitAll()
  await overview('head').locator('[data-angle=side] img').waitFor()
  assert.equal(await overview('head').locator('.hw-graph-angle img').count(),2)
  assert.equal(await overview('assembly').locator('.hw-graph-progress>div').count(),4)
  assert.equal(await overview('clothing').locator('.hw-graph-progress b').innerText(),'Coat')
  // Drafts repose the preset's own stance privately. A Body review needs the
  // full T on the working copy, which save_project stores before submission.
  const drafted=await poll()
  await assert.rejects(progress('body'),/Save the corrected full T/)
  assert.deepEqual(await poll(),drafted)
  await page.evaluate(()=>humanoit.setPose('t'))
  await page.waitForFunction(()=>humanoit.s.pose==='t'&&!humanoit.pending&&!humanoit.loading)
  // A current matched pair can be inspected immediately. An open defect
  // blocks submission and accepting the draft must preserve that finding.
  const preview=async nodeId=>wizard('publish',{nodeId,slot:'fit-preview',revision:(await poll()).revision,capture:{}})
  await update({type:'apparelBrief',nodeId:garment,maker:'Tailor',features:['collar'],weakest:'collar',layerIds:[outfit.added]})
  await preview(garment)
  const coat=(await poll()).nodes[garment]
  assert.notEqual(coat.status,'review')
  assert.deepEqual(coat.referenceViews,{front:previews.outputs['dressed-front'],side:previews.outputs['dressed-side']})
  await checkSheet(coat.outputs['fit-preview'],4,false)
  await assert.rejects(progress(garment))
  await call('capture_garment_detail',{id:outfit.added,version:(await call('list_outfit',{})).version,
    angle:'front',size:512,roi:{x:.35,y:.2,width:.3,height:.26},
    wizard:{wizardId:id,revision:(await poll()).revision,nodeId:garment,feature:'collar'}})
  await update({type:'apparelVerdict',nodeId:garment,role:'critic',reviewer:'Pat',verdict:'REWORK',notes:'The collar lies flat.'})
  await assert.rejects(progress(garment,'review'))
  await preview('clothing')
  const jumpOutfit=()=>page.locator('.hw-graph-steps').getByRole('button',{name:'Clothing',exact:true}).click()
  await jumpOutfit()
  const card=id=>page.locator('[data-node="'+id+'"] .hw-card')
  const decide=(id,name)=>card(id).getByRole('button',{name,exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Inspect image'})
  await decide('clothing','Preview draft')
  await dialog.locator('.hw-draft-footer').waitFor()
  assert.equal(await button('Accept as shown').count(),0)
  await click('Close preview')
  await page.getByLabel('Jump to garment').selectOption(garment)
  const garmentAction=name=>garmentNode.getByRole('button',{name,exact:true}).click()
  await garmentAction('Inspect Previous · collar · Weakest view')
  await dialog.locator('img').waitFor()
  assert.equal(await button('Accept as shown').count(),0)
  await click('Close preview')
  await garmentNode.getByText('The collar lies flat.',{exact:true}).first().waitFor()
  await garmentNode.getByText('Review history').click()
  await garmentNode.getByText('Pat · critic · REWORK').waitFor()
  await garmentNode.getByText('Review history').click()
  if(process.env.WIZARD_QA_DIR)await garmentNode.screenshot({path:resolve(process.env.WIZARD_QA_DIR,'garment-review.png')})
  await garmentAction('Preview draft')
  await dialog.getByText(/The collar lies flat/).first().waitFor()
  await assert.rejects(preview(garment),/Finish the open dialog/)
  await click('Accept as shown')
  await garmentNode.locator('.hw-card[data-phase=acceptedDraft]').waitFor()
  // A second click on Approve lands on this button. It must only ask why.
  await garmentAction('Request changes')
  await garmentNode.getByText('Explain what needs to change.',{exact:true}).waitFor()
  assert.equal((await poll()).nodes[garment].status,'approved')
  await garmentNode.locator('textarea').fill('Lower the collar.')
  await garmentAction('Reject')
  await garmentNode.locator('.hw-card[data-phase=rejected]').waitFor()
  await preview(garment)
  const revised=(await poll()).nodes[garment]
  assert.notEqual(revised.outputs['fit-preview'],coat.outputs['fit-preview'])
  await garmentAction('Preview draft')
  await click('Accept as shown')
  await garmentNode.locator('.hw-card[data-phase=acceptedDraft]').waitFor()
  const accepted=(await poll()).nodes[garment]
  assert.equal(accepted.status,'approved')
  assert.equal(accepted.apparel.verdict,'REWORK')
  assert.equal(accepted.apparel.draft,true)
  await preview('clothing')
  await assert.rejects(progress('clothing','review'))
  await jumpOutfit()
  await decide('clothing','Preview draft')
  await dialog.getByText(/The collar lies flat/).first().waitFor()
  await click('Accept as shown')
  await card('clothing').getByText('Draft accepted',{exact:true}).waitFor()
  const saved=await call('save_project',{name:'Wizard QA'})
  assert.equal(saved.file,filename)
  assert.equal(project.subarray(0,2).toString(),'PK')
  for(const branch of ['body','head','hair']){
    if(branch==='head'){
      await assert.rejects(progress(branch,'review'))
      for(const [slot,focus] of [['triptych','head'],['eyes','eyes'],['lips','mouth']])
        await wizard('publish',{nodeId:branch,slot,revision:(await poll()).revision,capture:{focus,angle:slot==='triptych'?slot:'front'}})
      await preview(branch)
      const id=(await poll()).nodes.head.outputs['fit-preview']
      for(const role of ['critic','lead'])await update({type:'headVerdict',nodeId:branch,role,reviewer:role,preview:id,
        verdict:'PASS',notes:'Synthetic verification',geometry:'Shape',portrait:'Skin',motion:'Smile'})
    }
    await progress(branch,branch==='hair'?'review':'done')
    const current=(await poll()).nodes
    assert.equal(current[branch].status,'review')
    assert.equal(current.assembly.status,'locked')
    assert.ok(current[branch].outputs['review-sheet'])
    assert.equal(current[branch].outputs['fit-preview'],undefined)
    assert.notEqual(current[branch].outputs['review-sheet'],interim.outputs['fit-preview'])
    await checkSheet(current[branch].outputs['review-sheet'],{body:2,head:6,hair:7}[branch],branch==='head'||branch==='hair')
  }
  assert.equal(requests,7)
  await page.getByLabel('Review submitted fits').selectOption('hair')
  const hair=card('hair')
  const message='Shorten the fringe and keep the part.'
  await hair.locator('textarea').fill(message)
  await decide('hair','Send')
  await hair.getByRole('log').getByText(message,{exact:true}).waitFor()
  await decide('hair','Left profile')
  assert.match(await hair.locator('.hw-compare-frame img').evaluate(el=>el.style.objectPosition),/bottom$/)
  await decide('hair','Front')
  assert.match(await hair.locator('.hw-compare-frame img').evaluate(el=>el.style.objectPosition),/top$/)
  if(process.env.WIZARD_QA_DIR)await hair.screenshot({path:resolve(process.env.WIZARD_QA_DIR,'hair-review-card.png')})
  const previous=(await poll()).nodes.hair.outputs['review-sheet']
  await decide('hair','Inspect reference vs result')
  assert.deepEqual(await dialog.locator('img').evaluate(async img=>{
    await img.decode()
    return [img.naturalWidth,img.naturalHeight]
  }),[2400,2400])
  if(process.env.WIZARD_QA_DIR)await dialog.screenshot({path:resolve(process.env.WIZARD_QA_DIR,'hair-review-modal.png')})
  await dialog.getByRole('button',{name:'Reject',exact:true}).click()
  await hair.getByText('Rejected',{exact:true}).waitFor()
  assert.equal((await poll()).nodes.hair.decision,'rejected')
  // Simulate one completed branch restored from the build before comparisons.
  await page.evaluate(async()=>{
    const {loadWizard,saveWizard}=await import('/src/wizard/storage.js')
    const {state}=await loadWizard()
    const next=structuredClone(state)
    const body=next.nodes.body
    delete next.images[body.outputs['review-sheet']]
    delete body.outputs['review-sheet']
    body.status='done'
    next.revision++
    await saveWizard(state,next)
  })
  await page.reload()
  assert.ok((await call('inspect',{})).capture)
  const restoredFits=(await poll()).nodes
  assert.equal(restoredFits.hair.decision,'rejected')
  assert.deepEqual(restoredFits.hair.messages.filter(m=>m.role==='user').map(m=>m.text),[message])
  assert.equal(restoredFits.hair.outputs['review-sheet'],previous)
  assert.equal(restoredFits.clothing.apparel.draft,true)
  assert.equal(restoredFits[garment].apparel.verdict,'REWORK')
  for(const id of ['body','head']){
    await page.locator('.hw-graph-steps').getByRole('button',{name:restoredFits[id].title,exact:true}).click()
    if(id==='body'){
      assert.equal(restoredFits.body.status,'review')
      assert.equal(restoredFits.body.legacyReview,true)
      await decide(id,'Compare current fit')
      await card(id).getByRole('button',{name:'Inspect reference vs result'}).waitFor()
      assert.ok((await poll()).nodes.body.outputs['review-sheet'])
    }
    await decide(id,'Approve '+restoredFits[id].title)
    await page.waitForSelector('[data-node="'+id+'"] [data-status=approved]')
  }
  assert.equal((await poll()).nodes.assembly.status,'locked')
  await progress('hair','working')
  await progress('hair','review')
  assert.notEqual((await poll()).nodes.hair.outputs['review-sheet'],previous)
  await click('Review Hair')
  await decide('hair','Inspect reference vs result')
  await dialog.getByRole('button',{name:'Approve Hair',exact:true}).click()
  await page.waitForSelector('[data-node="assembly"] [data-status="ready"]')
  assert.equal((await poll()).nodes.assembly.status,'ready')
  assert.equal(requests,7)
  await wizard('publish',{nodeId:'assembly',slot:'front',revision:(await poll()).revision,
    capture:{angle:'front',focus:'full',width:384,height:512}})
  const front=(await poll()).nodes.assembly.outputs.front
  await wizard('publish',{nodeId:'assembly',slot:'brief',revision:(await poll()).revision,
    chunk:{mimeType:'image/png',data:portrait.split(',')[1],offset:0,final:true}})
  await progress('assembly')
  await update({type:'output',nodeId:'result',slot:'front',images:[front]})
  await wizard('publish',{nodeId:'result',slot:'side',revision:(await poll()).revision,
    capture:{angle:'left',focus:'full',width:384,height:512}})
  await progress('result','review')
  await fitAll()
  await ideation.locator('.hw-graph-label img').waitFor()
  assert.equal(await overview('result').locator('img').count(),2)
  assert.equal(await overview('previews').locator('img').count(),10)
  await page.locator('[data-node="'+garment+'"] .hw-graph-label').waitFor()
  await click('Final result')
  await card('result').getByText(/Includes a clothing draft/).waitFor()
  await click('Approve character')
  await page.waitForSelector('[data-node="result"] [data-status="approved"]')
  assert.equal((await poll()).nodes.result.status,'approved')
  await page.locator('.hw-allow').nth(1).click()
  await page.waitForSelector('.hw-allow[aria-checked=true] >> nth=1')
  // Close the tab completely. A new editor tab in this browser should
  // reconnect even without wizard history or a fresh handoff code.
  await page.close()
  page=await context.newPage()
  await page.goto(origin+'/editor')
  await page.waitForFunction(()=>window.humanoit?.assistant.paired,null,{timeout:60000}).catch(async error=>{
    console.error('Reopen check',await page.evaluate(()=>({path:location.pathname,status:window.humanoit?.assistant.status,
      ready:document.documentElement.dataset.ready,restored:!!window.humanoit?.origin?.file})),errors)
    throw error
  })
  const reopened=await call('inspect',{})
  assert.ok(reopened.files&&reopened.capture&&reopened.access==='control')
  assert.ok((await call('list_outfit',{})).layers.length)
  await assert.rejects(wizard('update',{revision:0,event:{type:'reply',nodeId:'result',text:'Do not replay'}}),/Poll the current wizard/)
  const resumed=await poll()
  assert.ok(resumed.allowGeneration&&resumed.tripo)
  if(!await page.locator('.hw-root').count())await click('Open wizard')
  await page.waitForFunction(()=>window.humanoit?.origin?.file==='Wizard QA.humanoit')
  assert.equal(await page.evaluate(()=>window.humanoit.s.look.groom.gloss),46)
  assert.ok(await page.evaluate(id=>window.humanoit.s.wardrobe.items.some(i=>i.id===id),outfit.added))
  await page.waitForSelector('[data-node="result"] [data-status="approved"]')
  assert.equal(await page.locator('.hw-allow[aria-checked=true]').count(),2)
  await click('Back to editor')
  await page.evaluate(()=>window.humanoit.assistant.setPermission('files',false))
  await page.reload()
  await page.waitForFunction(()=>window.humanoit?.assistant.paired)
  const limited=await call('inspect',{})
  assert.ok(limited.capture&&!limited.files)
  await page.evaluate(()=>window.humanoit.assistant.disable())
  await page.reload()
  await page.waitForFunction(()=>window.humanoit?.origin?.file==='Wizard QA.humanoit')
  assert.equal(await page.evaluate(()=>window.humanoit.assistant.enabled),false)
  assert.deepEqual(errors,[])
  console.log('New Human passed navigation, chat, pairing, preview grid, matched comparisons, interrupted capture recovery, clothing draft exceptions, branch approvals, rejection and reload.')
}finally{
  bridge.close()
  await browser.close()
}
