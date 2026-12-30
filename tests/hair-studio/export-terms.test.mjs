import test from 'node:test'
import assert from 'node:assert/strict'
import {strFromU8,unzipSync} from 'fflate'
import {bake,readStyle} from '../../src/hair-studio/bake.js'
import {guides,settings,stride} from '../../src/hair-studio/curves.js'
import {decodeAsset,fitDefaults} from '../../src/hair-studio/import.js'
import {confirmHairExport,exportGroom,researchHair} from '../../src/hair-studio/export-terms.js'
import {validateGroom} from '../../src/hair-studio/curves.js'

function fixture(groom,asset){
  const studio={asset,styled:{out:new Float32Array(stride),holds:Float32Array.of(.4)},
    view:{fibers:{out:new Float32Array(stride),ids:Uint16Array.of(0)}}}
  return {stage:{figure:{studio}},s:{name:'Test',look:{hairColor:'#5b4d3f',groom}}}
}

function browser(t){
  const prompts=[],files=[],storage=new Map()
  const document={body:{append(){}},createElement(tag){
    if(tag==='dialog')return {
      setAttribute(){},showModal(){prompts.push(this)},remove(){},
      finish(result){this.returnValue=result;this.onclose()}
    }
    assert.equal(tag,'a')
    return {click(){files.push({name:this.download,blob:this.href})},remove(){}}
  }}
  for(const [key,value] of Object.entries({document,sessionStorage:{
    getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)
  }})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{configurable:true,value})
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key])
  }
  t.mock.method(URL,'createObjectURL',blob=>blob)
  t.mock.method(globalThis,'setTimeout',()=>{})
  return {prompts,files,storage}
}

const custom=()=>({...settings('custom'),fit:fitDefaults,pending:false})
const portrait=()=>fixture({...custom(),strandOnly:true},{strandOnly:true,
  src:new Float32Array(guides*stride),fibers:new Float32Array(20000*stride),
  links:new Uint16Array(20000),follicleIds:new Uint32Array(20000)})

test('declining the portrait notice stops every hair export before a bake or a download',async t=>{
  const {prompts,files,storage}=browser(t)
  const ctx=portrait()
  const studio=ctx.stage.figure.studio
  studio.ensureLocks=()=>assert.fail('started fitting before consent')
  for(const [type,target] of [['style'],['motion'],['abc'],['live'],['glb'],['game','mobile'],['game','portable'],['game','console']]){
    const request=bake(ctx,type,{target})
    assert.equal(prompts.length,1,type)
    const dialog=prompts.pop()
    assert.match(dialog.innerHTML,/SAFE-Hair\.txt/)
    dialog.finish(type==='abc'?'':'cancel')
    await request
  }
  assert.equal(files.length,0)
  assert.equal(storage.size,0)
})

test('original styles and imported wigs export without terms and can be opened again',async t=>{
  const {prompts,files}=browser(t)
  const imported=fixture(custom(),{positions:new Float32Array(9),indices:Uint32Array.of(0,1,2),
    src:new Float32Array(stride),fibers:new Float32Array(stride),links:Uint16Array.of(0)})
  for(const ctx of [fixture(settings('waves')),imported]){
    await bake(ctx,'style')
    await bake(ctx,'motion')
    for(const [i,extension] of ['.hair','-motion.zip'].entries()){
      const {name,blob}=files[i]
      assert(name.endsWith(extension))
      const bytes=await blob.arrayBuffer()
      assert.deepEqual(readStyle(bytes).groom,ctx.s.look.groom)
      assert(!unzipSync(new Uint8Array(bytes))['TERMS.txt'])
    }
    files.length=0
  }
  assert.equal(prompts.length,0)
})

test('only hair marked as authored drops the portrait terms',()=>{
  const strands={...custom(),strandOnly:true},asset={strandOnly:true,follicleIds:Uint32Array.of(0)}
  assert.equal(researchHair(strands,asset),true)
  assert.equal(researchHair({...strands,source:'authored'},asset),false)
  assert.equal(researchHair({...strands,source:'safe-hair'},asset),true)
  validateGroom({...strands,source:'authored'},true)
  for(const groom of [{...strands,source:'safe-hair'},{...custom(),source:'authored'}])
    assert.throws(()=>validateGroom(groom,true),/Invalid hairstyle/)
})

test('portrait notice is remembered across a tab reload',async t=>{
  const {prompts,files,storage}=browser(t)
  const ctx=portrait()
  const job=bake(ctx,'style')
  const controller=new AbortController()
  const aborted=bake(ctx,'style',{signal:controller.signal})
  const other=fixture(ctx.s.look.groom,ctx.stage.figure.studio.asset)
  const stale=bake(other,'style')
  assert.equal(prompts.length,1)
  controller.abort()
  other.s.look.groom=settings('waves')
  const dialog=prompts.pop()
  assert.match(dialog.innerHTML,/noncommercial research/)
  dialog.finish('agree')
  await Promise.all([job,aborted,stale])
  assert.equal(files.length,1)
  const bytes=await files.pop().blob.arrayBuffer()
  const style=readStyle(bytes)
  const archive=unzipSync(new Uint8Array(bytes))
  assert.match(strFromU8(archive['TERMS.txt']),/noncommercial research/)
  const asset=style.asset&&decodeAsset(style.asset)
  assert.equal(await confirmHairExport(style.groom,asset),true)
  assert.equal(await confirmHairExport(style.groom),true)
  assert.equal(prompts.length,0)
  assert.equal(storage.size,1)
  const reloaded=await import('../../src/hair-studio/export-terms.js?reload')
  assert.equal(await reloaded.confirmHairExport(custom(),{follicleIds:Uint32Array.of(0)}),true)
  assert.equal(prompts.length,0)
})

test('the browser filter blocks research hair in old projects and preserves user wigs',async t=>{
  const {prompts,files}=browser(t)
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>key==='forma.ui.hideResearchHair'?'true':null
  }})
  t.after(()=>{if(old)Object.defineProperty(globalThis,'localStorage',old);else delete globalThis.localStorage})
  await assert.rejects(bake(portrait(),'style'),/research-only hair/)
  await assert.rejects(confirmHairExport(custom(),{strandOnly:true}),/research-only hair/)
  assert.equal(await confirmHairExport(custom(),{positions:new Float32Array(9)}),true)
  const {libraryItems}=await import('../../services/content-catalog.mjs')
  const {strandSha256}=libraryItems.find(item=>item.id==='shadow-blonde')
  assert.equal(await confirmHairExport(custom(),{strandOnly:true},strandSha256),true)
  assert.equal(prompts.length,0)
  assert.equal(files.length,0)
})

test('neutral exports check hair hidden by wireframe, while invisible hair stays out of geometry',()=>{
  const look={groom:{cut:'custom',strandOnly:true},hair:'studio',shade:'wire'}
  const studio={root:{visible:false}}
  for(const kind of ['animation','game','vrm','voice']){
    assert.equal(exportGroom(look,studio,kind),look.groom)
    assert.equal(exportGroom({...look,showHair:false},studio,kind),null)
    assert.equal(exportGroom({...look,head:'scarf'},studio,kind),null)
  }
  assert.equal(exportGroom(look,studio,'obj'),null)
  assert.equal(exportGroom(look,studio,'assembly'),look.groom)
  assert.equal(exportGroom(look,studio,'csv'),null)
})

test('only the approved strand digest identifies original library hair',async()=>{
  const {includeHairNotice}=await import('../../src/hair-studio/export-terms.js')
  const {libraryItems}=await import('../../services/content-catalog.mjs')
  const {strandSha256}=libraryItems.find(item=>item.id==='shadow-blonde')
  const files={},groom={...custom(),strandOnly:true,title:'Shadow Blonde · Layered Waves',libraryId:'library:shadow-blonde'}
  includeHairNotice(files,groom,undefined,'0'.repeat(64))
  assert.match(strFromU8(files['TERMS.txt']),/SAFE-Hair/)
  includeHairNotice(files,groom,undefined,strandSha256)
  assert.match(strFromU8(files['TERMS.txt']),/Humanoit Content Library/)
})
