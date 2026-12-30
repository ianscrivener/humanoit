import {exportTextureSize} from './settings-controls.mjs'
import {chromium} from 'playwright-core'
import {mkdir,writeFile,readFile,stat} from 'node:fs/promises'
import {strict as assert} from 'node:assert'
import {unzipSync} from 'fflate'
const out='./output/qa/export'
await mkdir(out,{recursive:true})
const port=process.env.PORT||5848
const url='http://127.0.0.1:'+port+'/'+(port==5848?'editor.html':'')+'?qa=1&preset='
const browser=await chromium.launch({channel:'chrome',headless:true})
const results=[]
try{
  const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1,acceptDownloads:true})
  page.setDefaultTimeout(90000)
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  page.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error(m.text().slice(0,480))}})
  const btn=name=>page.getByRole('button',{name,exact:true})
  const ready=()=>page.waitForFunction(()=>window.forma&&!forma.loading&&document.documentElement.dataset.ready==='true')
  async function get(choice,res){
    await btn('Export').click()
    if(res)await exportTextureSize(page,''+res)
    const pending=page.waitForEvent('download')
    await page.locator('.action-row').filter({has:page.getByText(choice,{exact:true})}).click()
    const download=await pending
    const path=out+'/'+download.suggestedFilename()
    await download.saveAs(path)
    await ready()
    const {size}=await stat(path)
    results.push({choice,path,size})
    console.log(choice,path,size)
    assert.ok(size>128)
    return path
  }
  for(const key of (process.env.PROFILES||'asian').split(',')){
    await page.goto(url+key)
    await ready()
    if(['asian','ue:Ada'].includes(key)&&!await page.getByLabel('Show clothing',{exact:true}).isChecked())await page.locator('.show-clothes .tlabel').click()
    if(key==='ue:Ada'){
      await page.evaluate(()=>forma.edit(s=>Object.assign(s.look,{outer:'warmup',bottom:'trousers',head:'scarf'})))
    }
    if(key==='asian'){
      await page.evaluate(()=>forma.edit(s=>{
        Object.assign(s.digits,{indexCurl:32,thumbCurl:11})
        s.pose='contrapposto'
      }))
    }
    await page.locator('.canvas-host canvas').screenshot({path:out+'/'+key+'-before.png'})
    const path=await get('Rigged model',Number(process.env.RES||1024))
    const bytes=await readFile(path)
    const count=bytes.readUInt32LE(12)
    const doc=JSON.parse(bytes.toString('utf8',20,20+count))
    assert.doesNotMatch(doc.asset.copyright??'',/Lee Perry-Smith/)
    assert.doesNotMatch(doc.asset.copyright??'',/creativecommons\.org\/licenses\/by\/3\.0/)
    assert.equal(doc.skins[0].joints.length,342)
    assert.ok(doc.meshes.length>0)
    const result=results.at(-1)
    Object.assign(result,{meshes:doc.meshes.length,joints:doc.skins[0].joints.length,images:doc.images?.length||0,skins:doc.skins.length})
    await page.route('**/ui-result.glb',r=>r.fulfill({contentType:'model/gltf-binary',body:bytes}))
    const inspection=await page.evaluate(async()=>{
      const {readLocalGLB}=forma.stage.figure.wardrobe
      const model=await readLocalGLB(await (await fetch('./ui-result.glb')).arrayBuffer())
      const {stage:v,body:b}=forma
      const count=[]
      let source=null,error=0,weightError=0,joints=0
      model.updateMatrixWorld(true)
      model.traverse(o=>{
        if(o.isBone)joints++
        if(!o.isMesh)return
        o.castShadow=true;o.receiveShadow=true
        count.push(o.name)
        if(!o.isSkinnedMesh)return
        const {skinWeight:w,skinIndex:ids,position:p}=o.geometry.attributes
        for(let i=0;i<w.count;i++){
          const sum=w.getX(i)+w.getY(i)+w.getZ(i)+w.getW(i)
          weightError=Math.max(weightError,Math.abs(sum-1))
          if(!Number.isFinite(sum)||[ids.getX(i),ids.getY(i),ids.getZ(i),ids.getW(i)].some(a=>a>=o.skeleton.bones.length))throw Error('invalid skin')
        }
        if(p.count===b.baseIndex.length)source=o
      })
      if(!source)throw Error('no body mesh')
      const p=v.figure.geometry.attributes.position
      const pt=v.camera.position.clone(),q=pt.clone()
      for(let i=0;i<b.baseIndex.length;i++){
        source.getVertexPosition(i,pt)
        pt.applyMatrix4(source.matrixWorld)
        q.fromBufferAttribute(p,b.baseIndex[i])
        error=Math.max(error,pt.distanceTo(q)*1000)
      }
      v.figure.group.visible=false;v.scene.add(model)
      v.renderer.shadowMap.needsUpdate=true;v.render()
      window.previewFile=model
      return {count,joints,error,weightError}
    })
    console.log(JSON.stringify(inspection))
    assert.ok(inspection.error<.005)
    assert.ok(inspection.weightError<1e-5)
    await page.locator('.canvas-host canvas').screenshot({path:out+'/'+key+'-after.png'})
    Object.assign(result,inspection)
    await page.evaluate(()=>{previewFile.removeFromParent();forma.stage.figure.group.visible=true;forma.stage.render()})
    await page.unroute('**/ui-result.glb')
    if(key==='asian'&&!process.env.QUICK){
      await get('Measurements')
      await get('Viewport image')
      await get('Surface model')
      const project=await get('Editable project')
      const assembly=await get('Local assembly',512)
      const files=unzipSync(new Uint8Array(await readFile(assembly)))
      const filesInState=Object.keys(files).filter(k=>k.startsWith('state/'))
      assert.deepEqual(filesInState.map(k=>k.split('.').at(-1)).sort(),['body','face'])
      for(const key of ['README.txt','character.glb','measurements.csv','preview.png','project.json'])assert.ok(files[key],key)
      assert.ok(!Object.keys(files).some(k=>/\.dna$/i.test(k)))
      assert.ok(!Object.values(files).some(data=>Buffer.from(data.subarray(0,4)).toString('hex')==='444e4100'))
      for(const [file,expected] of [[project,'Face'],[assembly,'Face']]){
        const picker=page.waitForEvent('filechooser')
        await btn('Import').click()
        await (await picker).setFiles(file)
        await page.waitForFunction(()=>!forma.loading&&document.querySelector('.toast.show')?.textContent)
        const actual=await page.evaluate(()=>[forma.tab,forma.s.name,forma.s.pose,document.querySelector('.toast.show')?.textContent,forma.model.stature,forma.s.head.preset])
        console.log('reopen',file,actual)
        assert.equal(actual[0],expected)
        assert.ok(!/invalid|error|incorrect|missing/i.test(actual[3]))
      }
    }
    await writeFile(out+'/checks.json',JSON.stringify({results,errors},null,2))
  }
  assert.deepEqual(errors,[])
}finally{
  await writeFile(out+'/sizes.json',JSON.stringify(results,null,2))
  await browser.close()
}
