// node scripts/qa/face-fidelity.mjs http://127.0.0.1:5848/editor
// Include live skin and GPU checks on a dev server with /editor.html?qa=1.
// Run against an existing build. Save only to the disposable browser profile.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'

const url=new URL(process.argv[2]||process.env.HUMANOIT_URL||'http://127.0.0.1:5848/editor')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.protocol==='http:')
assert.ok(['/editor','/editor.html'].includes(url.pathname))
for(const key of url.searchParams.keys())assert.ok(['qa','motion'].includes(key),'Use the default project')
url.searchParams.set('motion','off')
const browser=await chromium.launch({channel:'chrome'})
try{
  const context=await browser.newContext({
    viewport:{width:1440,height:980},serviceWorkers:'block',locale:'en-US',reducedMotion:'reduce'
  })
  const errors=[]
  const report=message=>{errors.push(message);console.error(message)}
  await context.route('**/*',route=>{
    const req=route.request(),target=new URL(req.url())
    // The dev Hair tab looks for custom hairstyles on disk. Never call that endpoint.
    if(target.origin===url.origin&&target.pathname==='/api/humanoit/projects/hairstyles'&&!target.search&&req.method()==='GET')
      return route.fulfill({json:{hairstyles:[]}})
    const privateApi=target.pathname.startsWith('/api/')&&!target.pathname.startsWith('/api/humanoit/character-runtime/')
    if(target.origin!==url.origin||!['GET','HEAD'].includes(req.method())||privateApi){
      report('Blocked '+req.method()+' '+target.pathname)
      return route.abort()
    }
    return route.continue()
  })
  // Also isolate this run from Companion, dev-server reloads and local automation.
  await context.routeWebSocket('**/*',()=>{})
  const page=await context.newPage()
  page.setDefaultTimeout(15000)

  page.on('pageerror',e=>report(e.message))
  page.on('console',m=>{
    if(m.type()==='error'||/GL_INVALID|WebGL.*(?:context lost|invalid_|out of memory)|shader error/i.test(m.text()))
      report(m.text())
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const label=name=>page.getByLabel(name,{exact:true})
  const clickText=text=>page.getByText(text,{exact:true}).click()
  async function travel(name){
    await button(name).click()
    await page.locator('#app:not([inert])').waitFor()
  }
  const undo=()=>travel('Undo (⌘Z)'),redo=()=>travel('Redo (⇧⌘Z)')
  const length=async group=>Number(await label(group+' length value').inputValue())
  const canvas=page.locator('#view canvas').first()
  const stubble=button('Stubble')
  async function openHair(){
    await page.locator('html[data-ready=true]').waitFor({state:'attached',timeout:60000})
    await button('Hair').click()
    await clickText('Brows & lashes')
  }
  async function toggle(enabled){
    await clickText('Face fidelity')
    assert.equal(await label('Face fidelity').isChecked(),enabled)
    assert.equal(await button('Groom on face').isVisible(),enabled)
  }
  async function count(n){
    await page.getByText(new RegExp('^'+n+' strokes?\\b')).waitFor()
    if(await label('Groom region').inputValue()==='auto')assert.ok(await button('Clear region').isHidden())
    else assert.equal(await button('Clear region').isEnabled(),n>0)
  }
  async function checkRender(){
    assert.equal(await canvas.evaluate(el=>{
      const gl=el.getContext('webgl2')
      return !!gl&&!gl.isContextLost()&&gl.getError()===gl.NO_ERROR
    }),true,'Viewport WebGL error or context loss')
    assert.deepEqual(errors,[])
  }

  await page.goto(url.href,{waitUntil:'domcontentloaded'})
  await openHair()
  assert.equal(await label('Face fidelity').isChecked(),false)
  await toggle(true)
  await stubble.click()
  assert.equal(await stubble.getAttribute('aria-pressed'),'true')
  await page.locator('summary').getByText('Mustache',{exact:true}).click()
  assert.ok(await label('Use beard length').isChecked())
  await clickText('Use beard length')
  assert.equal(await length('Mustache'),1.2)
  assert.equal(await stubble.getAttribute('aria-pressed'),'false')
  await clickText('Use beard length')
  assert.equal(await stubble.getAttribute('aria-pressed'),'true')

  const before=await length('Eyebrows')
  await button('Increase Eyebrows length').click()
  const after=await length('Eyebrows')
  assert.ok(after>before)
  await undo()
  assert.equal(await length('Eyebrows'),before)
  await redo()
  assert.equal(await length('Eyebrows'),after)
  await toggle(false)
  await button('Eyes').click()
  assert.equal(await label('Face fidelity').isChecked(),false)
  await clickText('Face fidelity')
  await button('Style').click()
  assert.ok(await label('Face fidelity').isChecked())
  await openHair()
  assert.ok(await label('Face fidelity').isChecked())
  assert.equal(await length('Eyebrows'),after)
  assert.equal(await stubble.getAttribute('aria-pressed'),'true')
  await checkRender()
  console.log('Face fidelity, linked stubble, eyebrow length and history passed')

  await button('Frame mouth').click()
  await button('Groom on face').click()
  const region=label('Groom region')
  assert.equal(await region.inputValue(),'auto')
  await label('Groom brush').selectOption({label:'Erase'})
  await count(0)
  const {x,y,width,height}=await canvas.boundingBox()
  // Front mouth crop. Drag across the stubble below the lower lip.
  const start=x+width*.55,end=x+width*.70,chin=y+height*.64
  const sample=()=>page.screenshot({clip:{x:start,y:chin-20,width:end-start,height:40}})
  const untouched=await sample()
  // Picking loads on demand. Keep hovering until the brush finds the skin.
  const cursor=page.locator('.groom-cursor').first()
  for(let i=0;i<20&&!await cursor.isVisible();i++)
    await page.mouse.move(start+i%2,chin,{steps:3})
  assert.ok(await cursor.isVisible(),'No brush cursor over chin')
  assert.equal(await page.locator('.face-groom-label').innerText(),'Beard')
  await region.selectOption('brows')
  await page.mouse.click(start,chin)
  assert.equal(await page.locator('.face-groom-label').innerText(),'Switch to Beard or Auto')
  assert.ok(await cursor.isHidden(),'Mismatched regions must not preview an erase')
  await count(0)
  await region.selectOption('auto')
  await page.mouse.move(start,chin)
  await page.mouse.down()
  await page.mouse.move(end,chin,{steps:14})
  await page.mouse.up()
  await count(1)
  await page.mouse.move(0,0)
  const erased=await sample()
  assert.ok(!erased.equals(untouched),'Erasing stubble should change the chin')
  await undo()
  await count(0)
  assert.ok(untouched.equals(await sample()),'Undo should restore the same stubble pixels')
  await redo()
  await count(1)
  assert.ok(erased.equals(await sample()),'Redo should reproduce the erasure')
  await button('Finish grooming').click()
  await checkRender()
  console.log('Stubble changed on erase and matched pixel for pixel after undo and redo')

  await button('Presets').click()
  await button('Save as preset').click()
  await page.getByText(/^Saved locally/).waitFor()
  await page.reload({waitUntil:'domcontentloaded'})
  await openHair()
  assert.ok(await label('Face fidelity').isChecked())
  assert.equal(await length('Eyebrows'),after)
  assert.equal(await stubble.getAttribute('aria-pressed'),'true')
  await button('Frame mouth').click()
  await button('Groom on face').click()
  await region.selectOption({label:'Beard'})
  await count(1)
  assert.ok(erased.equals(await sample()),'Reload should reproduce the erasure')
  await button('Clear region').click()
  await count(0)
  assert.ok(untouched.equals(await sample()),'Clearing the saved stroke should restore the stubble')
  await undo()
  await count(1)
  assert.ok(erased.equals(await sample()),'Undo should restore the saved stroke')
  await checkRender()
  console.log('Browser save, reload and editable stroke restoration passed')
  if(url.pathname==='/editor.html'&&url.searchParams.get('qa')==='1'){
    await button('Finish grooming').click()
    const frames=await page.evaluate(async()=>{
      const {stage,s}=window.humanoit
      const {fiberState}=await import('/src/portrait/fiber-light.js')
      const {supportsFiberAtlas}=await import('/src/portrait/fiber-atlas.js')
      const mesh=stage.scene.getObjectByName('Beard'),state=fiberState(mesh)
      const gl=stage.renderer.getContext(),atlas=supportsFiberAtlas(stage.renderer)
      const samples=[]
      for(const jawOpen of [0,.36,.7,.36,0]){
        s.head.expression={jawOpen}
        window.humanoit.draw()
        await new Promise(resolve=>requestAnimationFrame(resolve))
        samples.push({
          pose:state.pose?.version,vertex:mesh.geometry.attributes.position.version,
          field:state.fiberField.value?.name,error:gl.getError()
        })
      }
      return {atlas,samples}
    })
    const {samples}=frames
    assert.ok(samples.every(r=>r.error===0))
    assert.ok(samples.at(-1).pose>samples[0].pose,'Jaw motion should advance GPU deformations')
    if(frames.atlas){
      assert.ok(samples.every(r=>r.field==='Facial fiber atlas'),'GPU shadow volume unavailable')
      assert.ok(samples.every(r=>r.vertex===samples[0].vertex),'Live animation rebuilt CPU ribbon positions')
    }
    await checkRender()
    console.log('GPU pose and '+(frames.atlas?'GPU':'fallback')+' shadows passed')

    // Exercise the actual portrait starter. The shape and the material can
    // both be present with no visible height, so measure the paths too.
    url.searchParams.set('preset','neutral')
    url.searchParams.set('study','face-fidelity')
    url.searchParams.set('focus','eyes')
    await page.goto(url.href)
    await page.waitForSelector('html[data-ready=true]')
    const brow=await page.evaluate(async()=>{
      const c=window.humanoit,{stage,s}=c
      const {fiberState}=await import('/src/portrait/fiber-light.js')
      const mesh=stage.scene.getObjectByName('Fitted brow fibers')
      const model=mesh.userData.faceFibers
      const stride=model.segments+1,ids=model.roots.map(r=>r.id).join(',')
      const heights=[]
      const neutral=model.points.slice(),normal=mesh.geometry.attributes.normal
      // Peak projection on the follicle normal in mm. This is a lower-cost
      // regression check, distinct from closest distance to the posed skin.
      for(let i=0;i<model.roots.length;i++){
        const k=i*stride,a=3*k
        let peak=0
        for(let j=1;j<stride;j++){
          const b=a+3*j
          peak=Math.max(peak,1000*((neutral[b]-neutral[a])*normal.getX(k*2)+
            (neutral[b+1]-neutral[a+1])*normal.getY(k*2)+
            (neutral[b+2]-neutral[a+2])*normal.getZ(k*2)))
        }
        heights.push(peak)
      }
      heights.sort((a,b)=>a-b)
      const pose=fiberState(mesh).pose,version=pose?.version
      const buffer=mesh.geometry.attributes.position
      let travel=0,returnError=0
      for(const browLiftL of [.25,.5,.75,1,.75,.5,.25,0]){
        const before=buffer.version
        s.head.expression={browLiftL}
        c.draw()
        await new Promise(resolve=>requestAnimationFrame(resolve))
        const f=mesh.userData.faceFibers
        if(f.roots.map(r=>r.id).join(',')!==ids)throw Error('Brow roots changed during lift')
        if(pose&&buffer.version!==before)throw Error('Rebuilt CPU brows during lift')
        if(browLiftL===1||browLiftL===0){
          // An explicit export-style read may materialize CPU geometry.
          const points=f.points
          if(browLiftL===1){
            for(let j=1;j<points.length;j+=3*stride)travel=Math.max(travel,1000*(points[j]-neutral[j]))
          }else for(let j=0;j<points.length;j++)returnError=Math.max(returnError,Math.abs(points[j]-neutral[j])*1000)
        }
      }
      return {count:heights.length,median:heights[Math.floor(heights.length/2)],travel,returnError,
        updated:pose&&pose.version>version}
    })
    assert.ok(brow.count>0&&brow.median>.8,'Stubble brows lost volume '+JSON.stringify(brow))
    assert.ok(brow.updated&&brow.travel>1&&brow.returnError<.001,'Brow lift failed '+JSON.stringify(brow))
    await checkRender()
    console.log('Stubble brow volume and return to neutral passed',brow)
  }
}finally{await browser.close()}
