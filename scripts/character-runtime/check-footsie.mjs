// Run the real editor startup, including the optional package inventory.
// Use an isolated, read-only browser so this cannot write a user project.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import files from '../../services/pack-files.json' with {type:'json'}
const web=process.argv.includes('--web')
const isolated=web||process.argv.includes('--isolated')
const port=process.argv[2]??'5995'
assert.match(port,/^\d{4,5}$/)
const origin='http://127.0.0.1:'+port
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1440,height:980}})
  const errors=[],seen=new Set()
  const manifest=web?await (await page.request.get(origin+'/character/fitted/manifest.json')).json():null
  const footPath=web?'/character/fitted/'+manifest.files['foot.gz'].sha256:null
  page.on('pageerror',e=>errors.push(e.message))
  page.on('response',r=>{
    const path=new URL(r.url()).pathname
    if(path!==footPath&&!path.startsWith('/library/')&&!path.startsWith('/footsie2')&&!path.endsWith('/foot.gz'))return
    seen.add(path)
    if(!r.ok())errors.push(path+' '+r.status())
  })
  await page.route('**/*',r=>{
    const req=r.request()
    return new URL(req.url()).origin===origin&&['GET','HEAD'].includes(req.method())?r.continue():r.abort()
  })
  await page.goto(origin+'/editor',{waitUntil:'domcontentloaded'})
  await page.getByText('Feet',{exact:true}).first().click()
  const apply=page.getByRole('button',{name:/Apply Footsie 2 to both feet/i})
  await apply.waitFor()
  if(isolated)assert.equal(seen.size,0,'Browsing Feet must not download the study')
  await apply.click()
  await page.locator('[aria-label^="Apply Footsie 2"][aria-pressed="true"]').waitFor()
  console.log('Both feet applied')
  await page.getByRole('button',{name:'Anatomy',exact:true}).click()
  for(const name of ['Left','Right']){
    if(name==='Right')await page.getByRole('group',{name:'Inspect foot'}).getByText(name).click()
    const label=page.getByText(new RegExp('structures · '+name.toLowerCase()+' foot'))
    await label.waitFor()
    console.log(await label.innerText())
  }
  await page.getByRole('button',{name:'Close foot anatomy'}).click()
  await page.locator('[data-foot-test="Footsie"]').click()
  const frame=page.getByLabel('Foot test frame')
  await page.waitForFunction(()=>document.querySelector('[aria-label="Foot test frame"]:enabled')?.valueAsNumber>0,null,{timeout:60000})
  console.log('Playing frame',await frame.inputValue())
  await page.getByRole('button',{name:'End foot test'}).click()
  if(isolated){
    for(const key of ['footsie2/binding.json','footsie2-profile/residual.bin','footsie2/anatomy.bin','footsie2/take01-loop.bin']){
      assert.ok(seen.has('/library/'+files['Addons/'+key].sha256),key)
    }
    assert.ok([...seen].every(path=>path===footPath||path.startsWith('/library/')))
    if(web)assert.ok(seen.has(footPath),'native foot map')
    else assert.ok([...seen].some(path=>!Object.values(files).some(f=>path==='/library/'+f.sha256)),'native foot map')
  }else{
    assert.ok(seen.has('/footsie2/binding.json'))
    assert.ok(seen.has('/footsie2-profile/residual.bin'))
    assert.ok(seen.has('/api/humanoit/character-runtime/foot.gz'))
  }
  assert.ok(!seen.has('/footsie2/fit.json')&&!seen.has('/footsie2/fit.bin'))
  assert.doesNotMatch(await page.locator('body').innerText(),/matching Humanoit body topology/)
  assert.deepEqual(errors,[])
  console.log('Verified compact binding, residuals and native foot map')
}finally{await browser.close()}
