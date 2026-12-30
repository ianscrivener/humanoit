// Run against npm run dev, or pass HUMANOIT_URL for a built preview.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'

const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
page.setDefaultTimeout(7000)
const out='output/playwright/'
await mkdir(out,{recursive:true})
const errors=[]
page.on('pageerror',err=>{errors.push(err.message);console.error(err)})
const loc=s=>page.locator(s)
const shot=name=>page.screenshot({path:out+name+'.png'})
const ready=()=>page.waitForFunction(()=>window.humanoit&&!humanoit.loading&&document.documentElement.dataset.ready==='true',null,{timeout:30000})
async function drag(selector,dx,dy=0){
  const {x,y,width,height}=await loc(selector).first().boundingBox()
  await page.mouse.move(x+width/2,y+height/2)
  await page.mouse.down()
  await page.mouse.move(x+width/2+dx,y+height/2+dy,{steps:5})
  await page.mouse.up()
}
async function checkPan(){
  const before=await page.evaluate(()=>humanoit.view.save())
  await drag('.canvas-host canvas',48,-32)
  const {dx,dy,drift}=await page.evaluate(({position,target})=>{
    const {camera,orbit,renderer}=humanoit.stage
    const oldTarget=orbit.target.clone().fromArray(target)
    const oldOffset=camera.position.clone().fromArray(position).sub(oldTarget)
    const drift=camera.position.clone().sub(orbit.target).distanceTo(oldOffset)
    const point=oldTarget.project(camera)
    return {dx:point.x*renderer.domElement.clientWidth/2,dy:-point.y*renderer.domElement.clientHeight/2,drift}
  },before)
  assert(Math.abs(dx-48)<.1&&Math.abs(dy+32)<.1,'Preview did not follow the pointer')
  assert(drift<1e-6,'Panning changed the camera angle or distance')
}
const click=selector=>loc(selector).first().click()
async function checkLibrary(){
  const width=selector=>loc(selector).evaluate(el=>el.offsetWidth)
  const collapse=page.getByRole('button',{name:'Collapse character editor'})
  const presets=loc('.library-rail [data-id=Presets]')
  const search=page.getByRole('searchbox',{name:'Search presets'})
  assert(await presets.isVisible()&&await search.isHidden(),'Body starts open')
  assert.equal(await loc('.topbar .mode').count(),0)
  assert.deepEqual(await loc('.library-rail .mode:enabled').allTextContents(),
    ['Presets','Body','Face','Eyes','Hair','Hands','Feet','Style','Clothing','Pose','Dynamics','Animation'])
  assert(await loc('.gallery .tool-panel').isVisible())
  assert.equal(await loc('.inspector .fields').count(),0)
  assert(await loc('.inspector .empty').isVisible())
  await presets.click()
  await drag('.left-grip',48)
  const expanded=await width('.gallery'),stage=await width('.stage')
  await click('.library-tabs [data-id=saved]')
  await search.fill('test')
  await collapse.click()
  assert(await presets.isVisible()&&await search.isHidden())
  assert(await width('.gallery')<80&&await width('.stage')>stage)
  assert(await loc('.left-grip').isHidden())
  await shot('library-collapsed')
  await presets.click()
  assert.equal(await width('.gallery'),expanded)
  assert.equal(await search.inputValue(),'test')
  assert.equal(await loc('.library-tabs [aria-pressed=true]').innerText(),'Saved')
  await click('.library-tabs [data-id=browse]')
  await loc('.left-grip').dblclick()
  await click('.mode[aria-label=Body]')
}
const state=()=>page.evaluate(()=>({
  zoom:humanoit.stage.orbit.getDistance(),name:humanoit.view.name(),
  ortho:!!humanoit.stage.camera.isOrthographicCamera,pivot:humanoit.stage.orbit.target.toArray(),
  undo:humanoit.undo.length,pending:!!humanoit.pending,height:humanoit.s.targets[0],skin:humanoit.s.look.skin
}))
try{
  await page.goto((process.env.HUMANOIT_URL||'http://127.0.0.1:5848/')+'?qa=1&preset=asian')
  await ready()
  await page.evaluate(()=>document.fonts.ready)
  await shot('desktop')
  await checkLibrary()
  const filter=loc('.field-filter input')
  await filter.fill('height')
  const field='.param[data-control="0"]'
  await drag(field+' .track',22)
  const edited=await state()
  console.log('Drag',edited)
  assert(edited.height>154&&!edited.pending&&edited.undo===1)
  await click(field+' .track')
  assert(await loc(field+' input[type=number]').evaluate(e=>e===document.activeElement))
  await page.keyboard.insertText('157.25')
  await page.keyboard.press('Enter')
  assert.equal((await state()).height,157.25)
  await click('[aria-label^=Undo]');await ready()
  assert.equal((await state()).height,edited.height)
  await filter.fill('')
  await checkPan()
  await click('.pg-nav-mode')
  assert((await state()).ortho)
  assert.equal(await loc('.pg-nav-mode').innerText(),'Ortho')
  await click('[data-view=left] .pg-nav-axis-hit')
  assert.equal((await state()).name,'Left')
  await drag('.pg-nav-gizmo-sphere',39,22)
  assert.equal((await state()).name,'Custom')
  await checkPan()
  const z=(await state()).zoom
  await page.mouse.move(600,400)
  await page.mouse.wheel(0,-200)
  await page.waitForFunction(z=>humanoit.stage.orbit.getDistance()<z,z)
  assert.equal(await loc('.inspector .property-title').textContent(),'Height')
  await click('.settings')
  assert.equal(await loc('dialog[open]').count(),0)
  const ruler=loc('.inspector').getByText('Height ruler',{exact:true})
  await ruler.click()
  assert.equal(await page.evaluate(()=>humanoit.ruler),true)
  await loc('.inspector').getByRole('button',{name:'Save viewport settings'}).click()
  assert.equal(await loc('dialog[open]').count(),0)
  assert.equal(await page.evaluate(()=>humanoit.ruler),false)
  await click('[aria-label=Face].mode')
  assert(await loc('.gallery [aria-label="Face tools"]').isVisible())
  assert(await ruler.isVisible())
  assert.equal(await loc('.inspector .property-title').textContent(),'Viewport')
  const face=await state()
  await drag('.right-grip',-64)
  assert((await loc('.inspector').boundingBox()).width>370)
  assert.deepEqual((await state()).pivot,face.pivot)
  assert(Math.abs((await state()).zoom-face.zoom)<1e-6)
  await shot('face')
  await click('.pg-nav-mode')
  await click('[aria-label=Style].mode')
  await click('.sk-tone input')
  await drag('.pg-color-sv',15,26)
  await loc('[aria-label="Hex color"]').fill('#ba8561')
  await page.keyboard.press('Enter')
  assert.equal((await state()).skin,'#ba8561')
  await shot('picker')
  await click('[aria-label="Close picker"]')
  await drag('.sk-row [type=range]',14)
  assert(!(await state()).pending)
  // Keep this browser-only test independent of files in the user's workspace.
  await click('.mode[aria-label=Presets]')
  await page.getByRole('button',{name:'Save as preset',exact:true}).click()
  await page.waitForFunction(()=>!humanoit.loading&&!!humanoit.saveId)
  await page.reload()
  await ready()
  assert(await loc('.gallery .tool-panel').isVisible(),'Editor remembers the expanded state')
  assert((await loc('.inspector').boundingBox()).width>370)
  assert.equal((await state()).skin,'#ba8561')
  await loc('.right-grip').dblclick()
  console.log('Projection, color, docking and manual save passed')
  for(const [width,height] of [[1280,720],[1024,768],[800,600],[390,844],[320,640],[700,375]]){
    await page.setViewportSize({width,height})
    await shot('body-'+width)
    const overflow=await page.evaluate(()=>[...document.querySelectorAll('.topbar,.stage-top,.stage-bottom,.fields,.switcher,.gallery,.inspector,.mode-tabs')].filter(el=>{
      if(!el.clientWidth||el.scrollWidth<=el.clientWidth+1)return false
      // The narrow-screen tab strip scrolls. Its final tool must be reachable.
      if(el.matches('.mode-tabs')&&innerWidth<=760&&getComputedStyle(el).overflowX==='auto'){
        const start=el.scrollLeft
        el.scrollLeft=el.scrollWidth
        const strip=el.getBoundingClientRect(),last=el.lastElementChild.getBoundingClientRect()
        const reachable=el.scrollLeft>0&&last.width>0&&last.left>=strip.left-1&&last.right<=strip.right+1
        el.scrollLeft=start
        return !reachable
      }
      return true
    }).map(e=>[e.className,e.scrollWidth-e.clientWidth]))
    console.log(width,overflow)
    assert.deepEqual(overflow,[])
  }
  await page.setViewportSize({width:1440,height:900})
  for(const tab of ['Body','Face','Eyes','Hair','Hands','Feet','Style','Clothing','Pose']){
    await click('.mode[aria-label='+tab+']')
    for(const id of await loc('.subtabs button').evaluateAll(nodes=>nodes.map(b=>b.dataset.id))){
      await click('.subtabs [data-id="'+id+'"]')
      const overflow=await loc('.fields').evaluate(e=>e.scrollWidth-e.clientWidth)
      if(overflow>1)console.warn(tab,id,overflow)
    }
  }
  await click('.mode[aria-label=Presets]')
  if(process.env.LEGACY_PROJECT){
    const picker=page.waitForEvent('filechooser')
    await click('.library-bottom .link')
    await (await picker).setFiles(process.env.LEGACY_PROJECT)
    await page.waitForFunction(()=>document.querySelector('.toast.show')?.textContent.startsWith('Opened '))
    await ready()
    console.log('Read legacy file',await loc('.toast').textContent())
  }
  await click('.file-menu')
  // The short run checks the download or cancels an applicable notice.
  // It never accepts terms or reimports the file.
  if(process.env.HUMANOIT_WORKSPACE_ONLY==='1'){
    const notice=loc('dialog.license-dialog[open]')
    const outcome=Promise.race([page.waitForEvent('download',{timeout:60000}),
      notice.waitFor({state:'visible',timeout:60000}).then(()=>null)])
    await page.getByRole('menuitem',{name:'Download project'}).click()
    const project=await outcome
    if(project){
      assert(project.suggestedFilename().endsWith('.humanoit'))
      await project.delete()
    }else await notice.getByRole('button',{name:'Cancel'}).click()
    await ready()
    console.log(project?'Project download passed.':'Cancelled at terms.')
  }else{
    const download=page.waitForEvent('download')
    await page.getByRole('menuitem',{name:'Download project'}).click()
    const project=await download
    assert(project.suggestedFilename().endsWith('.humanoit'))
    await ready()
    const chooser=page.waitForEvent('filechooser')
    await click('.library-bottom .link')
    const copy=out+project.suggestedFilename()
    await project.saveAs(copy)
    await (await chooser).setFiles(copy)
    await ready()
    await page.waitForFunction(()=>document.querySelector('.toast.show')?.textContent.startsWith('Opened '))
  }
  assert.deepEqual(errors,[])
  console.log('All editor workspaces passed')
} catch(e){
  await shot('failure')
  throw e
} finally{await browser.close()}
