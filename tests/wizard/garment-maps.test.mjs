import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import test from 'node:test'
import {Group,Mesh} from 'three'
import {unzlibSync} from 'fflate'
import {runEditorCommand} from '../../src/automation/editor.js'
import {addGarment,createWardrobe,normalizeWardrobe,packWardrobe} from '../../src/clothing/wardrobe.js'
import {textileMaps} from '../../src/clothing/project-textile.js'
import {linearPng} from '../../src/platform/linear-png.js'

const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default {}'}
  return next(url,ctx)
}})
const {createGarmentMaterial,updateGarmentMaterial}=await import('../../src/clothing/shader.js')
hooks.deregister()

const encoded=value=>Buffer.from(linearPng(Uint8Array.of(value),1,1)).toString('base64')
const upload=value=>({offset:0,data:encoded(value),final:true})
function fixture(t,type='shirt'){
  const original={document:globalThis.document,createImageBitmap:globalThis.createImageBitmap,Image:globalThis.Image}
  t.after(()=>Object.assign(globalThis,original))
  globalThis.document={querySelector:()=>null,createElement:()=>{
    let bitmap
    return {getContext:()=>({drawImage:b=>{bitmap=b}}),toDataURL:()=>bitmap.uri??'data:image/png;base64,'+encoded(9)}
  }}
  const undo=[],wardrobe=createWardrobe(),item=addGarment(wardrobe,type)
  item.name='Private layer'
  const ctx={s:{engine:'epic',look:{clothing:true},wardrobe},clothing:{hasDraft:()=>false},
    edit(fn,phase,options){
      assert.equal(phase,'commit')
      assert.equal(options.panel,true)
      undo.push(structuredClone(ctx.s))
      fn(ctx.s)
    }}
  const call=async(name,args={},options={},access='control')=>
    runEditorCommand(ctx,access,'humanoit_'+name,{id:item.id,...args},options)
  const inspect=region=>call('inspect_garment_material',{region})
  const set=(args,options,access)=>call('set_garment_map',{key:'colorMap',...args},options,access)
  return {ctx,item,call,inspect,set,undo}
}

test('an optical shader and a generated tile keep the sewn fabric, panel grain and other regions on reopen',async t=>{
  const {ctx,item,call,inspect,undo}=fixture(t)
  const region='front',front=item.regions.front,physical=structuredClone(front.physical)
  item.pattern.panels.find(p=>p.id===region).grain=-23
  const {version,shaders}=await inspect()
  assert.ok(shaders.includes('fineWoven'))
  const proposal={version,region,shader:'fineWoven'}
  await assert.rejects(call('adjust_garment',{...proposal,changes:[{group:'material',key:'yarnPitch',value:99}]}),/controls/)
  assert.equal(undo.length,0)
  const result=await call('adjust_garment',{...proposal,changes:[
    {group:'material',key:'rotation',value:34},{group:'material',key:'yarnPitch',value:.4}
  ]})
  assert.equal(result.details.shader,proposal.shader)
  const tile={region,weave:'twill',repeatMm:20}
  const generated=await call('create_garment_maps',{...tile,version:result.version})
  assert.deepEqual(generated.keys,['normalMap','roughnessMap','occlusionMap'])
  assert.equal(front.material.mapScale,50)
  assert.equal(item.regions.back.material.normalMap,'')
  assert.deepEqual(front.physical,physical)
  assert.equal(undo.length,2)
  const packed=packWardrobe(ctx.s.wardrobe)
  assert.equal(packed.maps.length,3)
  ctx.s.wardrobe=normalizeWardrobe(JSON.parse(JSON.stringify(packed)))
  const report=await inspect(region)
  const [panel]=report.regions
  assert.equal(report.version,generated.version)
  assert.equal(panel.yarnPitchMm,.4)
  assert.equal(panel.rotation,34)
  assert.equal(panel.panelGrain,-23)
  assert.equal(panel.repeatMm,20)
  assert.equal(panel.maps.find(s=>s.key==='textile').repeatMm,12.8)
  for(const key of generated.keys){
    const slot=panel.maps.find(s=>s.key===key)
    assert.equal(slot.status,'unobserved')
    assert.equal(slot.source,'project')
    assert.equal(slot.colorSpace,'linear')
    assert.equal(slot.repeatMm,20)
  }
  assert.doesNotMatch(JSON.stringify([generated,report]),/data:image|base64|Private layer/)
  const replace={...tile,region:'whole',version:report.version}
  await assert.rejects(call('create_garment_maps',replace),/replace/)
  assert.equal(undo.length,2)
  await call('create_garment_maps',{...replace,weave:'rib',replace:true})
  assert.equal(packWardrobe(ctx.s.wardrobe).maps.length,3)
  assert.equal(undo.length,3)
})

test('chunks target a grant and a map, then replace and clear that one override in place',async t=>{
  const {ctx,item,inspect,set,undo}=fixture(t)
  const {version}=await inspect(),region='front'
  const grant={transfer:{}},data=encoded(125)
  const start={version,region,chunk:{offset:0,data:data.slice(0,19),final:false}}
  const finish={version,region,chunk:{offset:19,data:data.slice(19),final:true}}
  await assert.rejects(set(start,grant,'inspect'),/Inspect only/)
  await assert.rejects(set({...start,path:'/private'}),/arguments/)
  await assert.rejects(set({...start,clear:true}),/arguments/)
  await assert.rejects(set({...start,key:'footMask'}),/editable/)
  assert.deepEqual(await set(start,grant),{version,nextOffset:19})
  await assert.rejects(set(finish,{transfer:{}}),/interrupted/)
  await assert.rejects(set({...finish,key:'normalMap'},grant),/interrupted/)
  await set(start,grant)
  assert.equal(undo.length,0)
  let closed=0
  globalThis.createImageBitmap=async file=>({width:1,height:1,uri:'data:image/png;base64,'+Buffer.from(await file.arrayBuffer()).toString('base64'),close(){closed++}})
  const first=await set(finish,grant)
  const front=item.regions.front
  assert.equal(front.material.colorMap,'data:image/png;base64,'+data)
  assert.equal(item.regions.back.material.colorMap,'')
  await assert.rejects(set(finish,grant),/changed/)
  const second=await set({version:first.version,region,chunk:upload(17)})
  assert.equal(closed,2)
  const saved=packWardrobe(ctx.s.wardrobe)
  assert.deepEqual(saved.maps,['data:image/png;base64,'+encoded(17)])
  assert.deepEqual(normalizeWardrobe(saved),ctx.s.wardrobe)
  const result=await set({version:second.version,region,clear:true})
  assert.equal(front.material.colorMap,'')
  assert.equal(packWardrobe(ctx.s.wardrobe).maps,undefined)
  assert.equal(undo.length,3)
  assert.doesNotMatch(JSON.stringify([first,second,result]),/image|base64/)
})

test('bad raster data, project switches and interactive edits invalidate an upload without a commit',async t=>{
  const {ctx,item,inspect,set,undo}=fixture(t)
  const {version}=await inspect()
  const args={version,chunk:upload(50)}
  await assert.rejects(set({...args,chunk:{...args.chunk,data:btoa('<svg/>')}}),/format/)
  globalThis.createImageBitmap=async()=>{throw Error('Private file name')}
  await assert.rejects(set(args),/Could not decode/)
  let closed=0
  const bitmap=(width=1)=>({width,height:1,close(){closed++}})
  globalThis.createImageBitmap=async()=>bitmap(513)
  await assert.rejects(set(args),/512/)
  globalThis.createImageBitmap=async()=>{ctx.origin={};return bitmap()}
  await assert.rejects(set(args),/project changed/)
  globalThis.createImageBitmap=async()=>{item.visible=false;return bitmap()}
  await assert.rejects(set(args),/Outfit changed/)
  assert.equal(closed,3)
  assert.equal(undo.length,0)
  assert.equal(item.regions.whole.material.colorMap,'')
})

test('only a visible live binding reports active and missing private swatches report fallback',async t=>{
  const {ctx,item,inspect}=fixture(t,'hoodie')
  const images=[]
  globalThis.Image=class {
    constructor(){images.push(this);this.naturalWidth=this.naturalHeight=1}
  }
  const settings=item.regions.body.material,options={type:'hoodie',region:'body'}
  settings.colorMap='data:image/png;base64,'+encoded(201)
  settings.normalMap='data:image/png;base64,'+encoded(128)
  const m=createGarmentMaterial(settings,options),group=new Group()
  const mesh=new Mesh(undefined,[m])
  t.after(()=>{m.dispose();mesh.geometry.dispose()})
  group.add(mesh)
  ctx.clothing.instances=()=>[{item,instance:{group}}]
  const status=async key=>(await inspect('body')).regions[0].maps.find(s=>s.key===key)
  assert.equal((await status('swatch')).status,'fallback')
  assert.equal((await status('normalMap')).status,'loading')
  for(const image of images)image.src===settings.normalMap?image.onerror():image.onload()
  assert.equal((await status('normalMap')).status,'failed')
  const color=await status('colorMap')
  assert.equal(color.status,'active')
  assert.equal(color.colorSpace,'sRGB')
  assert.equal(color.width,1)
  const loaded=settings.colorMap
  settings.colorMap='data:image/png;base64,'+encoded(202)
  assert.equal((await status('colorMap')).status,'inactive')
  settings.colorMap=loaded
  updateGarmentMaterial(m,settings,{...options,diagnostic:'strain'})
  assert.equal((await status('colorMap')).status,'inactive')
  Object.assign(settings,{shader:'washedTwill',yarnPitch:.75})
  updateGarmentMaterial(m,settings,options)
  const tile=await status('textile')
  assert.equal(tile.status,'active')
  assert.equal(tile.repeatMm,24)
  assert.deepEqual(tile.channels,['normal','roughness'])
  group.visible=false
  assert.equal((await status('colorMap')).status,'unobserved')
})

test('synthetic tiles are deterministic, registered and encode OpenGL +Y with periodic gradients',()=>{
  const keys=['colorMap','roughnessMap','normalMap','occlusionMap']
  const tiles=new Set()
  for(const weave of ['plain','twill','rib']){
    const output=textileMaps(weave,keys)
    tiles.add(output.normalMap)
    assert.deepEqual(output,textileMaps(weave,keys))
    const [color,rough,normal,ao]=keys.map(key=>{
      const bytes=Buffer.from(output[key].split(',')[1],'base64')
      assert.equal(bytes.readUInt32BE(16),256)
      assert.equal(bytes.readUInt32BE(20),256)
      return unzlibSync(bytes.subarray(41,41+bytes.readUInt32BE(33)))
    })
    let edges=0
    for(let y=0;y<256;y+=3)for(let x=0;x<256;x+=5){
      const i=257*y+x+1
      assert.ok(Math.abs(color[i]-231-(254-rough[i])*24/44)<2)
      assert.ok(Math.abs(ao[i]-255+65*(1-(254-rough[i])/44)**3)<6)
      const dy=rough[((y+255)%256)*257+x+1]-rough[((y+1)%256)*257+x+1]
      if(Math.abs(dy)<2)continue
      assert.equal(Math.sign(normal[y*769+3*x+2]-127.5),Math.sign(dy))
      edges++
    }
    assert.ok(edges>100)
  }
  assert.equal(tiles.size,3)
})
