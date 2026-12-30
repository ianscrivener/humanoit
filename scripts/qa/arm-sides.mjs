// Exercise the live sliders in a fresh browser context without saving a project.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'

const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const url=new URL('?qa=1&preset=asian&tab=Body&tool=Params&motion=off',process.env.HUMANOIT_URL||'http://127.0.0.1:5848/editor')
  await page.goto(url.href)
  await page.waitForFunction(()=>window.forma&&!forma.loading&&document.documentElement.dataset.ready==='true')
  const side=id=>page.locator('[aria-label="Arm side"]:visible [data-id="'+id+'"]').first().click()
  const field=page.getByLabel('Proportions Arm length value',{exact:true})
  const type=async (value,key='Enter')=>{
    await field.focus()
    await field.selectText()
    await field.pressSequentially(String(value))
    await field.press(key)
  }
  const wrists=()=>page.evaluate(()=>{
    const {body,model}=window.forma
    return ['hand_l','hand_r'].map(name=>{
      const i=body.jointNames.indexOf(name)*3
      return [...model.joints.slice(i,i+3)]
    })
  })
  const original=await wrists()
  await page.getByText('Proportions',{exact:true}).first().click()
  await field.focus()
  await side('left')
  assert.equal(await page.evaluate(()=>forma.inspector.selection?.key?.includes('"both"')??false),false)
  await type(10)
  const left=await wrists()
  assert.notDeepEqual(left[0],original[0])
  assert.deepEqual(left[1],original[1])
  await side('right')
  await type(-10)
  const split=await wrists()
  assert.deepEqual(split[0],left[0])
  assert.notDeepEqual(split[1],original[1])
  await side('both')
  await field.focus()
  await field.blur()
  await type(4,'Escape')
  assert.deepEqual(await wrists(),split)
  // The mean is already zero. Typing zero must still set both arms.
  await type(0)
  assert.deepEqual(await wrists(),original)
  await page.evaluate(()=>forma.travel(-1))
  assert.deepEqual(await wrists(),split)
  await field.focus()
  const inspector=page.locator('.inspector .property-value')
  await inspector.focus()
  await inspector.selectText()
  await inspector.pressSequentially('0.00')
  await inspector.press('Enter')
  assert.deepEqual(await wrists(),original)
  await page.evaluate(()=>forma.travel(-1))
  assert.deepEqual(await wrists(),split)
  await side('right')
  await page.getByRole('button',{name:'Reset Proportions Arm length',exact:true}).click()
  assert.deepEqual(await wrists(),left)
  assert.deepEqual(errors,[])
  console.log('Arm sides, mixed input, undo and single-side reset passed.')
}finally{await browser.close()}
