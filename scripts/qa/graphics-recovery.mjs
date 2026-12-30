// Run after npm run build:web with a private preview home. No images or
// project files leave these temporary browser contexts.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {chromium} from 'playwright-core'
import {localEditor} from '../start-editor.mjs'

const server=await localEditor()
const browser=await chromium.launch({channel:'chrome'})
try{
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  for(const mode of ['launcher','lost','shader']){
    const page=await browser.newPage({viewport:{width:1280,height:800},deviceScaleFactor:1.5})
    page.setDefaultTimeout(90000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(mode=>{
      // Simulate the driver's first failed link check, without corrupting
      // real shaders or requiring a particular graphics card.
      const proto=WebGL2RenderingContext.prototype,query=proto.getProgramParameter
      window.standard=0
      proto.getProgramParameter=function(program,key){
        const result=query.call(this,program,key)
        if(key===this.LINK_STATUS&&this.canvas.parentElement?.id==='view'&&
          this.getAttachedShaders(program)?.some(s=>this.getShaderSource(s).includes('MeshStandardMaterial'))){
          if(++window.standard===1&&mode==='shader')return false
        }
        return result
      }
    },mode)
    const launcher=mode==='launcher'
    await page.goto(origin+(launcher?'/':'/editor?preset=asian&motion=off'))
    if(launcher){
      await page.getByRole('checkbox',{name:'Safe graphics'}).check()
      await page.getByRole('button',{name:'New Project'}).click()
    }
    await page.locator('html[data-ready=true]').waitFor({state:'attached'})
    const canvas=page.locator('#view > canvas').first(),notice=page.locator('.graphics-notice')
    if(mode==='lost'){
      assert.equal(await notice.count(),0)
      const label=page.locator('.pg-project-tab-name[aria-current=true]')
      await label.dblclick()
      const field=page.getByLabel('Project name',{exact:true})
      await field.fill('Unsaved edit')
      await field.press('Enter')
      await canvas.evaluate(c=>{
        window.loss=c.getContext('webgl2').getExtension('WEBGL_lose_context')
        window.loss.loseContext()
      })
      await notice.filter({hasText:'Graphics interrupted'}).waitFor()
      await page.evaluate(()=>window.loss.restoreContext())
      await notice.filter({hasText:'Graphics restored'}).waitFor()
      assert.match(await label.innerText(),/Unsaved edit/)
    }else if(launcher){
      await notice.filter({hasText:'Safe graphics'}).waitFor()
      assert.equal(await page.evaluate(()=>window.standard),0)
    }else await notice.filter({hasText:'shader failed'}).waitFor()
    const painted=await canvas.evaluate(c=>{
      const buffer=document.createElement('canvas')
      buffer.width=buffer.height=64
      const drawing=buffer.getContext('2d')
      drawing.drawImage(c,0,0,64,64)
      return drawing.getImageData(0,0,64,64).data.filter((v,i)=>i%4===3&&v>0).length
    })
    assert.ok(painted>30,'Expected character pixels')
    assert.deepEqual(errors,[])
    console.log(mode,await notice.innerText(),painted,'opaque samples')
    await page.close()
  }
}finally{
  server.close()
  await browser.close()
}
