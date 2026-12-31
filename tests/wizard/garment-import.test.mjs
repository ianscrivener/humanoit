import {pngTexture} from '../clothing/texture-fixture.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {runEditorCommand} from '../../src/automation/editor.js'
import {createGarment,createWardrobe,addGarment,normalizeWardrobe,packWardrobe} from '../../src/clothing/wardrobe.js'
import {zfab,zmod} from './garment-fixtures.mjs'

const encoded=value=>Buffer.from(JSON.stringify(value)).toString('base64')
const saved=item=>encoded(packWardrobe({items:[item],selected:item.id}))
const block=zmod().toString('base64'),fabric=zfab().toString('base64')

function editor(t){
  const previous=globalThis.document
  globalThis.document={querySelector:()=>null,createElement:()=>({getContext:()=>({drawImage(){}}),toDataURL:()=>pngTexture(2,2)})}
  t.after(()=>{globalThis.document=previous})
  const undo=[]
  const ctx={
    s:{engine:'epic',look:{clothing:false,skirt:true}},
    clothing:{hasDraft:()=>false},
    edit(write,phase,{panel}){
      assert.equal(phase,'commit')
      assert.equal(panel,true)
      undo.push(structuredClone(ctx.s))
      write(ctx.s)
    }
  }
  const list=()=>runEditorCommand(ctx,'control','humanoit_list_outfit',{})
  const send=async(version,data,overrides={},options={},access='control')=>{
    const {offset=0,final=true,...extra}=overrides
    return runEditorCommand(ctx,access,'humanoit_import_garment',
      {version,format:'garment.json',chunk:{offset,data,final},...extra},options)
  }
  return {ctx,list,send,undo}
}

test('a chunked native design adds one fresh layer, preserves authored edits and reopens',async t=>{
  const {ctx,list,send,undo}=editor(t)
  const wardrobe=ctx.s.wardrobe=createWardrobe()
  const existing=addGarment(wardrobe,'stocking')
  const item=createGarment('dress',{id:existing.id,visible:false,name:'Private design'})
  item.regions.front.material.color='#357934'
  item.pattern.panels[0].points[1].cy+=5
  const data=saved(item)
  const original=structuredClone(ctx.s),{version}=await list()
  const first=await send(version,data.slice(0,31),{final:false})
  assert.deepEqual(first,{version,nextOffset:31})
  assert.equal(undo.length,0)
  assert.deepEqual(ctx.s,original)
  const result=await send(version,data.slice(31),{offset:first.nextOffset})
  assert.equal(undo.length,1)
  assert.notEqual(result.added,item.id)
  assert.notEqual(result.version,version)
  assert.deepEqual(result,{version:(await list()).version,added:ctx.s.wardrobe.selected})
  assert.deepEqual(ctx.s.wardrobe.items,[{...item,visible:true,id:result.added},existing])
  assert.deepEqual(ctx.s.look,{clothing:true,skirt:false,shade:'studio'})
  assert.deepEqual(normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(ctx.s.wardrobe)))),ctx.s.wardrobe)
  await assert.rejects(send(version,data),/Outfit changed/)
  assert.deepEqual(undo.pop(),original)
})

test('a 2D block preserves editable outlines and a swatch targets one panel or the whole layer',async t=>{
  const {ctx,list,send,undo}=editor(t)
  const initial=await list()
  const result=await send(initial.version,block,{format:'zmod'})
  assert.equal(result.omittedJoins,0)
  assert.equal(result.skippedParts,0)
  const {added:id}=result
  const item=ctx.s.wardrobe.items[0]
  assert.equal(item.type,'custom')
  assert.equal(item.pattern.panels[0].points.length,4)
  assert.equal(item.pattern.panels[0].points[0].pin,true)
  assert.equal(item.name,'Synthetic apron')
  const region='part-1'
  const part=await send(result.version,fabric,{format:'zfab',id,region})
  assert.deepEqual(part,{version:(await list()).version,id,region})
  const edited=ctx.s.wardrobe.items[0]
  assert.equal(edited.regions[region].physical.weight,180)
  assert.equal(edited.regions.whole.zfab,undefined)
  assert.deepEqual(edited.regions[region].material,item.regions[region].material)
  assert.equal(item.regions[region].zfab,undefined)
  await assert.rejects(send(part.version,fabric,{format:'zfab',id,region:'unknown'}),/sewn layer/)
  const all=await send(part.version,fabric,{format:'zfab',id})
  assert.equal(all.region,'whole')
  assert.equal(ctx.s.wardrobe.items[0].regions.whole.zfab.name,'Synthetic cotton')
  assert.equal(undo.length,3)
  assert.deepEqual(normalizeWardrobe(packWardrobe(ctx.s.wardrobe)),ctx.s.wardrobe)
  assert.doesNotMatch(JSON.stringify([result,part,all]),/Synthetic|physical|panels/)
})

test('transfers cannot cross a session, target, version or chunk gap',async t=>{
  const {ctx,list,send,undo}=editor(t)
  const {version}=await list()
  const a={transfer:{}},b={transfer:{}}
  const first=()=>send(version,block.slice(0,12),{format:'zmod',final:false},a)
  const last=(options=a,overrides={})=>send(version,block.slice(12),{offset:12,format:'zmod',...overrides},options)
  await first()
  await assert.rejects(last(b),/interrupted/)
  await assert.rejects(last(a,{format:'garment.json'}),/interrupted/)
  await assert.rejects(last(),/interrupted/)
  await first()
  await assert.rejects(last(a,{offset:14}),/interrupted/)
  await first()
  ctx.s.look.skirt=false
  await assert.rejects(last(),/changed/)
  await assert.rejects(first(),/changed/)
  const current=await list()
  await send(current.version,block.slice(0,12),{format:'zmod',final:false},a)
  ctx.origin={}
  await assert.rejects(send(current.version,block.slice(12),{format:'zmod',offset:12},a),/interrupted/)
  assert.equal(undo.length,0)
})

test('permissions, limits, invalid data and blocked state fail before commit',async t=>{
  const {ctx,list,send,undo}=editor(t)
  const {version}=await list()
  const item=createGarment('custom')
  const data=saved(item)
  await assert.rejects(send(version,data,{},{},'inspect'),/Inspect only/)
  await assert.rejects(send(version,data,{},{signal:AbortSignal.abort()}),{name:'AbortError'})
  for(const extra of [{path:'/tmp/no'},{format:'zfab'},{id:'bad'},{region:'whole'},{offset:100e6}]){
    await assert.rejects(send(version,data,extra),/arguments/)
  }
  for(const input of ['A'.repeat(49153),'not base64','A',encoded({items:[]}),encoded({version:1,items:[item,item]})]){
    await assert.rejects(send(version,input))
  }
  await assert.rejects(send(version,'YQ==',{final:false}),/padding/)
  await assert.rejects(send(version,'YQ==',{format:'zmod'}),/unsupported/)
  const huge=createGarment('custom')
  huge.pattern.panels[0].points[1].x=huge.pattern.panels[0].points[2].x=48000
  huge.pattern.panels[0].points[2].y=huge.pattern.panels[0].points[3].y=48000
  await assert.rejects(send(version,saved(huge)),/too dense/)
  const bad=structuredClone(item)
  bad.pattern.panels[0].id='__proto__'
  await assert.rejects(send(version,saved(bad)),/unsupported/)
  item.regions.whole.material.colorMap='data:image/png;base64,YQ=='
  await assert.rejects(send(version,encoded({version:1,items:[item]})),/unsupported|image format/)
  item.regions.whole.material.colorMap='https://invalid.example/privatemap.png'
  await assert.rejects(send(version,saved(item)),/embedded/)
  ctx.clothing.pattern=true
  await assert.rejects(send(version,data),/Pattern/)
  ctx.clothing.pattern=false
  ctx.motion={active:true}
  await assert.rejects(send(version,data),/motion/)
  ctx.motion.active=false
  ctx.s.engine='momentum'
  await assert.rejects(send(version,data),/MetaHuman/)
  assert.equal(undo.length,0)
  assert.equal(ctx.s.wardrobe,undefined)
})

test('a delayed texture decode rechecks the project and releases the bitmap before committing',async t=>{
  const {ctx,list,send,undo}=editor(t)
  const previous=globalThis.createImageBitmap
  t.after(()=>{globalThis.createImageBitmap=previous})
  const item=createGarment('custom')
  item.regions.front.material.colorMap=pngTexture(2,2)
  const {version}=await list()
  let closed=0
  globalThis.createImageBitmap=async()=>{
    ctx.s=structuredClone(ctx.s)
    return {width:2,height:2,close(){closed++}}
  }
  await assert.rejects(send(version,saved(item)),/project changed/)
  assert.equal(closed,1)
  assert.equal(undo.length,0)
  assert.equal(ctx.s.wardrobe,undefined)
})

test('a footwear import hides the prior pair without dropping it and rollback is reported',async t=>{
  const {ctx,list,send,undo}=editor(t)
  const boot=addGarment(ctx.s.wardrobe=createWardrobe(),'boots')
  const sections=[[-48,12,50,0,-3],[0,42,55,30,-3],[95,45,32,0,-4],[182,8,15,0,-3]]
  const shoe={id:'sample',type:'projectShoes',geometry:{version:1,shoe:{sections}}}
  const result=await send((await list()).version,encoded({version:1,items:[shoe]}))
  const [added,other]=ctx.s.wardrobe.items
  assert.deepEqual(added.geometry.shoe.sections,sections)
  assert.deepEqual(normalizeWardrobe(packWardrobe(ctx.s.wardrobe)),ctx.s.wardrobe)
  assert.equal(added.id,result.added)
  assert.deepEqual(other,{...boot,visible:false})
  assert.equal(boot.visible,true)
  assert.equal(undo[0].wardrobe.items[0].visible,true)
  assert.equal(undo.length,1)
  const before=structuredClone(ctx.s)
  ctx.edit=fn=>{fn(ctx.s);ctx.s=before}
  await assert.rejects(send(result.version,block,{format:'zmod'}),/rejected/)
  assert.deepEqual(ctx.s.wardrobe.items.map(i=>i.id),[result.added,boot.id])
})

if(process.env.WIZARD_BROWSER==='1')test('Chrome decodes a multi-chunk private map and refuses oversized textures before editing',async t=>{
  const {build}=await import('esbuild')
  const {chromium}=await import('playwright-core')
  const bundle=await build({
    stdin:{contents:`
      export {run} from './src/automation/garment-import.js'
      export {versionOf} from './src/automation/outfit.js'
      export {packWardrobe} from './src/clothing/wardrobe.js'
    `,resolveDir:process.cwd()},
    format:'esm',bundle:true,write:false,define:{'import.meta.env.DEV':'false'}
  })
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname
    if(path==='/')return route.fulfill({body:'<title>Garment import</title>',contentType:'text/html'})
    if(path==='/api/humanoit/epic-tables')return route.fulfill({json:{}})
    if(path==='/import.js')return route.fulfill({body:bundle.outputFiles[0].text,contentType:'text/javascript'})
    return route.abort()
  })
  await page.goto('https://editor.test/')
  const result=await page.evaluate(async()=>{
    const {run,versionOf,packWardrobe}=await import('/import.js')
    let edits=0,chunks=0
    const ctx={s:{engine:'epic',look:{}},edit(write){edits++;write(ctx.s)}}
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=128
    const drawing=canvas.getContext('2d')
    const pixels=drawing.createImageData(128,128)
    crypto.getRandomValues(pixels.data)
    drawing.putImageData(pixels,0,0)
    async function submit(map){
      const version=versionOf(ctx)
      const item={type:'custom',id:'test',regions:{front:{material:{colorMap:'@map:0'}}}}
      const data=btoa(JSON.stringify({version:1,items:[item],maps:[map]}))
      let offset=0
      while(offset<data.length){
        const chunk={offset,data:data.slice(offset,offset+49152),final:offset+49152>=data.length}
        const result=await run(ctx,'humanoit_import_garment',{version,format:'garment.json',chunk},
          {signal:new AbortController().signal,guard(){}})
        chunks++
        if(chunk.final)return result
        offset=result.nextOffset
      }
    }
    const map=canvas.toDataURL()
    const receipt=await submit(map)
    const count=chunks
    canvas.width=4097
    canvas.height=1
    let message
    try{await submit(canvas.toDataURL())}catch(error){message=error.message}
    const saved=packWardrobe(ctx.s.wardrobe)
    return {edits,count,message,private:!JSON.stringify(receipt).includes(map),same:saved.maps[0]===map}
  })
  assert.ok(result.count>1)
  assert.equal(result.edits,1)
  assert.ok(result.private&&result.same)
  assert.match(result.message,/4096/)
})

test('switching an outfit is one checked undo step even for eleven layers',async t=>{
  const {ctx,list,undo}=editor(t)
  const wardrobe=ctx.s.wardrobe=createWardrobe()
  for(let i=0;i<12;i++)addGarment(wardrobe,'stocking')
  const before=structuredClone(ctx.s)
  const {version,layers}=await list()
  const batch=layers.slice(1).map(({id},i)=>({id,visible:i%2===0}))
  const apply=(layers,v=version)=>runEditorCommand(ctx,'control','humanoit_set_outfit_visibility',{version:v,layers})
  await assert.rejects(apply([...batch,{id:'missing',visible:false}]),/unique worn/)
  await assert.rejects(apply([...batch,batch[0]]),/unique worn/)
  assert.deepEqual(ctx.s,before)
  assert.equal(undo.length,0)
  const after=await apply(batch)
  assert.notEqual(after.version,version)
  assert.equal(after.clothing,true)
  assert.equal(after.layers[0].visible,layers[0].visible)
  assert.deepEqual(after.layers.slice(1).map(({id,visible})=>({id,visible})),batch)
  await assert.rejects(apply(batch),/Outfit changed/)
  await apply(batch,after.version)
  assert.deepEqual(undo,[before])
})

test('a saved version 3 garment file imports with its skin and wearer unchanged',async t=>{
  const {ctx,list,send}=editor(t)
  const base64=array=>Buffer.from(array.buffer).toString('base64')
  const skin={version:1,joints:['pelvis'],bindJoints:[0,.9,0],influences:1,
    indices:base64(new Uint16Array(3)),weights:base64(new Uint16Array(3).fill(65535))}
  // The corners of a standing box, in steps of 0.1 mm.
  const corners=Int16Array.from([0,1,2,3,4,5,6,7].flatMap(i=>[i&1?2000:-2000,i&2?17000:0,i&4?1000:-1000]))
  const wearer={version:1,count:8,positions:base64(corners),joints:[0,.9,0],rotations:[0,0,0,1]}
  const parts=[{region:'cloth',positions:[0,900,120,100,900,120,0,1000,120],indices:[0,1,2]}]
  for(const extra of [{},{wearer}]){
    const garment=createGarment('projectGarment',{name:'Shirt',geometry:{version:3,parts,skin,...extra}})
    const {added}=await send((await list()).version,saved(garment))
    const imported=ctx.s.wardrobe.items.find(item=>item.id===added)
    assert.deepEqual(imported.geometry,garment.geometry)
    assert.deepEqual(normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(ctx.s.wardrobe)))),ctx.s.wardrobe)
  }
})

test('new suit imports use projectGarment while existing joint objects still reopen',async t=>{
  const {ctx,list,send,undo}=editor(t)
  const geometry={version:1,parts:[{region:'cloth',positions:[0,900,0,30,900,0,0,930,10],indices:[0,1,2]}]}
  const prop=createGarment('projectProp',{name:'BodySuit',geometry:{...geometry,anchor:'spine_03'}})
  const {version}=await list()
  assert.deepEqual(normalizeWardrobe(packWardrobe({items:[prop]})).items[0],prop)
  await assert.rejects(send(version,saved(prop)),/projectGarment/)
  assert.equal(undo.length,0)
  const garment=createGarment('projectGarment',{name:'BodySuit',geometry,baseCoverage:'both'})
  const {added}=await send(version,saved(garment))
  const outfit=await list()
  assert.equal(outfit.layers[0].baseCoverage,'both')
  assert.equal(outfit.layers[0].id,added)
  assert.deepEqual(ctx.s.wardrobe.items[0],{...garment,id:added})
  assert.deepEqual(normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(ctx.s.wardrobe)))),ctx.s.wardrobe)
})
