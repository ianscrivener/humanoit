import {pngTexture} from '../clothing/texture-fixture.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {runEditorCommand} from '../../src/automation/editor.js'
import {normalizeWardrobe,packWardrobe} from '../../src/clothing/wardrobe.js'
import {garmentPresets} from '../../src/clothing/atelier.js'
import {meshPattern} from '../../src/clothing/pattern.js'
import {garmentInput} from '../../src/clothing/nedo.js'
import sleeves from '../../docs/shirt-sleeves.json' with {type:'json'}
import {drapeKey} from '../../src/clothing/drape.js'

function editor(t){
  const previous=globalThis.document
  globalThis.document={querySelector:()=>null}
  t.after(()=>{globalThis.document=previous})
  const history=[]
  const ctx={
    s:{engine:'epic',look:{clothing:false}},
    clothing:{hasDraft:()=>false},
    edit(fn,phase,options){
      assert.equal(phase,'commit')
      assert.equal(options.panel,true)
      history.push(structuredClone(ctx.s))
      fn(ctx.s)
    }
  }
  const call=async(name,args={},access='control',options={})=>runEditorCommand(ctx,access,'humanoit_'+name,args,options)
  const list=args=>call('list_outfit',args)
  return {ctx,call,list,history}
}

test('each built-in can be worn and inspected without exposing private maps or names',async t=>{
  const {ctx,list,call}=editor(t)
  const {presets}=await list()
  assert.deepEqual(presets.map(p=>p.id),garmentPresets.map(p=>p.id))
  for(const {id:preset} of presets){
    const {version}=await list()
    const {added:id,layers}=await call('wear_garment',{version,preset})
    assert.equal(layers[0].id,id)
    const item=ctx.s.wardrobe.items[0]
    item.name='private project layer'
    item.regions.whole.material.colorMap='private map'
    for(const region of layers[0].regions){
      const report=await list({id,region})
      assert.doesNotMatch(JSON.stringify(report),/private/)
      assert.equal(report.details.region,region)
      assert.ok(report.details.controls.some(c=>c.key==='color'))
    }
    const empty=await call('remove_garment',{version:(await list()).version,id})
    assert.deepEqual(empty.layers,[])
  }
})

test('clothing assembly follows library conflict rules, commits a regional batch once and supports undo',async t=>{
  const {ctx,call,list,history}=editor(t)
  const first=await call('wear_garment',{version:(await list()).version,preset:'sweater'})
  const second=await call('wear_garment',{version:first.version,preset:'sandTop'})
  const id=second.added
  assert.equal(second.clothing,true)
  assert.equal(second.layers.find(l=>l.id===first.added).visible,false)
  assert.equal(second.layers.find(l=>l.id===id).visible,true)
  const {version,details}=await list({id,region:'sleeves'})
  const length=details.controls.find(c=>c.group==='fit'&&c.key==='length')
  assert.equal(length.min,75)
  const saved=structuredClone(ctx.s)
  const out=await call('adjust_garment',{version,id,region:'sleeves',index:1,changes:[
    {group:'fit',key:'length',value:89},{group:'material',key:'color',value:'#356789'}
  ]})
  assert.equal(history.length,3)
  assert.equal(out.layers[1].id,id)
  const {sleeves,whole}=ctx.s.wardrobe.items[1].regions
  assert.equal(sleeves.fit.length,89)
  assert.equal(sleeves.material.color,'#356789')
  assert.notEqual(whole.material.color,sleeves.material.color)
  assert.equal(whole.fit.length,100)
  const hidden=await call('adjust_garment',{version:out.version,id,visible:false})
  assert.equal(hidden.layers[1].visible,false)
  const removed=await call('remove_garment',{version:hidden.version,id})
  assert.deepEqual(removed.layers.map(l=>l.id),[first.added])
  ctx.s=history.pop()
  assert.equal(ctx.s.wardrobe.items[1].visible,false)
  ctx.s=history.pop()
  assert.equal(ctx.s.wardrobe.items[1].regions.sleeves.fit.length,89)
  ctx.s=history.pop()
  assert.deepEqual(ctx.s,saved)
})

test('stale, blocked or invalid requests never apply a partial edit',async t=>{
  const {ctx,list,call,history}=editor(t)
  await assert.rejects(call('list_outfit',{},'inspect'),/Inspect only/)
  const start=await list()
  await assert.rejects(call('wear_garment',{version:start.version,preset:'unknown'}),/preset/)
  const {version,added:id}=await call('wear_garment',{version:start.version,preset:'sandTop'})
  const valid={group:'fit',key:'length',value:99}
  for(const change of [valid,{...valid,key:'__proto__'},{...valid,value:70},{...valid,value:true},
    {group:'material',key:'colorMap',value:'#ffffff'}]){
    await assert.rejects(call('adjust_garment',{version,id,visible:false,changes:[valid,change]}),/controls/)
  }
  await assert.rejects(call('adjust_garment',{version,id,region:'constructor',visible:false}),/region/)
  await assert.rejects(call('remove_garment',{version:start.version,id}),/changed/)
  ctx.s.wardrobe.items[0].regions.whole.fit.length=103
  await assert.rejects(call('remove_garment',{version,id}),/changed/)
  ctx.clothing.hasDraft=()=>true
  await assert.rejects(call('remove_garment',{version,id}),/clothing edit/)
  assert.equal(history.length,1)
  assert.equal(ctx.s.wardrobe.items[0].visible,true)
})

test('editor rollback reports failure and restores any released garment test',async t=>{
  const {ctx,call,list}=editor(t)
  const {version,added:id}=await call('wear_garment',{version:(await list()).version,preset:'tights'})
  let released=false
  ctx.clothing.clearTests=target=>{
    assert.equal(target,id)
    released=true
    return ()=>{released=false}
  }
  ctx.edit=fn=>{
    const saved=structuredClone(ctx.s)
    fn(ctx.s)
    assert.equal(released,true)
    ctx.s=saved
  }
  await assert.rejects(call('remove_garment',{version,id}),/rejected/)
  assert.equal(released,false)
  assert.equal(ctx.s.wardrobe.items[0].id,id)
})

test('native sewing blocks validate without mutation and create editable project layers',async t=>{
  const {ctx,call,history}=editor(t)
  for(const kind of ['dress','shirt','skirt','custom']){
    const {version,pattern,fabrics}=await call('read_pattern',{kind})
    assert.equal(pattern.kind,kind)
    assert.ok(fabrics.includes('satin'))
    const count=history.length
    const preview=await call('set_pattern',{kind,version,preview:true})
    assert.equal(history.length,count)
    assert.equal(preview.applied,false)
    assert.ok(preview.vertices>0&&preview.triangles>0)
    const created=await call('set_pattern',{kind,version,name:'Synthetic '+kind,fabric:'jersey',color:'#113322'})
    assert.equal(created.applied,true)
    assert.equal(created.vertices,preview.vertices)
    assert.equal(created.id,ctx.s.wardrobe.selected)
    assert.equal(history.length,count+1)
    const layer=ctx.s.wardrobe.items[0]
    assert.equal(layer.name,'Synthetic '+kind)
    assert.equal(layer.regions.front.fabric,'jersey')
    assert.equal(layer.regions.front.material.color,'#113322')
  }
})

test('sleeve placement survives MCP preview, apply, project reload and readback',async t=>{
  const {ctx,list,call,history}=editor(t)
  const {version}=await list()
  const args={version,pattern:sleeves}
  const preview=await call('set_pattern',{...args,preview:true})
  assert.equal(history.length,0)
  const {id,vertices}=await call('set_pattern',args)
  assert.equal(vertices,preview.vertices)
  ctx.s.wardrobe=normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(ctx.s.wardrobe))))
  const {pattern}=await call('read_pattern',{id},'control',{files:true})
  assert.deepEqual(pattern.panels.map(p=>p.placement),['front','back','leftArm','rightArm'])
  assert.equal(pattern.seams.length,12)
  assert.equal(pattern.seams[6].b.start,1)
})

const apron=()=>({
  kind:'custom',spacing:25,
  panels:[
    {id:'bib',placement:'front',grain:15,offsetY:-130,
      points:[{x:0,y:0,pin:true,elastic:{enabled:true,ratio:.92}},{x:240,y:0},{x:240,y:200},{x:0,y:200}]},
    {id:'flounce',placement:'front',offsetY:-330,
      points:[{x:0,y:250},{x:400,y:250},{x:455,y:660,cx:200,cy:715},{x:-55,y:660}]}
  ],
  seams:[{a:{panel:'bib',edge:2},b:{panel:'flounce',edge:0,start:.8,end:.2},strength:.8}],
  pins:[{panel:'bib',x:120,y:12}]
})

const physical=(key,value)=>({group:'physical',key,value})

test('panel physics reaches the sewn solver, invalidates the drape and persists across saves',async t=>{
  const {ctx,list,call,history}=editor(t)
  const {id,version}=await call('set_pattern',{version:(await list()).version,pattern:apron(),fabric:'woven'})
  const region='flounce'
  const {details}=await list({id,region})
  const fields=details.controls.filter(c=>c.group==='physical')
  assert.deepEqual(fields.map(c=>[c.key,c.min,c.max,c.unit]),[
    ['weight',10,1200,'g/m²'],...['warp','weft','shear','bend','damping'].map(key=>[key,0,100,'%'])
  ])
  const item=ctx.s.wardrobe.items[0]
  const key=drapeKey('cut',item)
  const before=structuredClone(item.regions.bib)
  const changes=[physical('weight',320),physical('warp',100),physical('weft',60),
    physical('shear',20),physical('bend',65),physical('damping',30)]
  const result=await call('adjust_garment',{version,id,region,changes})
  assert.equal(history.length,2)
  assert.notEqual(result.version,version)
  assert.notEqual(drapeKey('cut',item),key)
  assert.deepEqual(item.regions.bib,before)
  assert.deepEqual(result.details.controls.filter(c=>c.group==='physical').map(c=>c.value),changes.map(c=>c.value))

  const pattern=meshPattern(item.pattern)
  const anchor=new Float32Array([0,0,0,1,0,0,0,1,0])
  const {input,maps}=garmentInput({anchor,triangles:[0,1,2]},[anchor],[{pattern,item,poses:[pattern.positions]}])
  const particle=i=>input.fabric.slice(4*maps[0][i],4*maps[0][i]+4)
  const welded=new Set(pattern.seams.flatMap(([a,b])=>[a,b]))
  const free=pattern.panelIds.findIndex((panel,i)=>panel===1&&!welded.has(i))
  assert.deepEqual(particle(free),[320,2,1,3])
  assert.equal(particle(pattern.seams[0][0])[0],before.physical.weight)

  await call('adjust_garment',{version:result.version,id,changes:[physical('damping',0)]})
  const restored=normalizeWardrobe(packWardrobe(ctx.s.wardrobe)).items[0]
  for(const panel of Object.values(restored.regions))assert.equal(panel.physical.damping,0)
  assert.equal(restored.regions.flounce.physical.weight,320)
  assert.equal(restored.regions.bib.physical.weight,before.physical.weight)
})

test('unsupported or invalid physical adjustments reject the entire batch',async t=>{
  const {list,call,history}=editor(t)
  const {id,version}=await call('set_pattern',{version:(await list()).version,pattern:apron()})
  for(const [key,value] of [['friction',20],['selfCollision',false],['thickness',2],['warp',101],
    ['bend',true],['weight',9],['weight',1201],['damping',0]]){
    await assert.rejects(call('adjust_garment',{id,version,region:'bib',
      changes:[physical('damping',35),physical(key,value)]}),/controls/)
  }
  const other=await call('wear_garment',{version,preset:'sandTop'})
  const {details}=await list({id:other.added})
  assert.ok(!details.controls.some(c=>c.group==='physical'))
  await assert.rejects(call('adjust_garment',{id:other.added,version:other.version,changes:[physical('weight',120)]}),/controls/)
  assert.equal(history.length,2)
})

test('sewn layers round-trip private pattern data, directed spans and independent panel materials',async t=>{
  const {ctx,list,call,history}=editor(t)
  const privateCall=(name,args)=>call(name,args,'control',{files:true})
  const {version}=await list()
  const layer=await call('set_pattern',{version,pattern:apron(),name:'Apron',fabric:'woven',color:'#224466',
    regions:[{region:'flounce',fabric:'lace',color:'#eeeeee'}]})
  const {id}=layer
  await assert.rejects(call('read_pattern',{id}),/project files/)
  await assert.rejects(call('set_pattern',{version:layer.version,id,name:'Changed'}),/project files/)
  const input=await privateCall('read_pattern',{id})
  assert.equal(input.name,'Apron')
  assert.deepEqual(input.pattern.pins,apron().pins)
  assert.deepEqual(input.pattern.seams[0].b,apron().seams[0].b)
  assert.equal(input.pattern.panels[0].points[0].elastic.strength,.7)
  assert.equal(input.pattern.panels[1].points[2].cx,200)
  input.pattern.panels[0].points[1].x+=30
  const changed=await privateCall('set_pattern',{id,version:layer.version,pattern:input.pattern,
    regions:[{region:'bib',color:'#7799cc'}],name:'Apron revised'})
  assert.notEqual(changed.version,layer.version)
  assert.equal(changed.id,id)
  assert.equal(history.length,2)
  assert.equal(history.at(-1).wardrobe.items[0].pattern.panels[0].points[1].x,240)
  await assert.rejects(privateCall('set_pattern',{id,version:layer.version,name:'Stale'}),/changed/)
  ctx.s.wardrobe=normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(ctx.s.wardrobe))))
  const restored=await privateCall('read_pattern',{id})
  assert.deepEqual(restored.pattern,input.pattern)
  assert.equal(restored.name,'Apron revised')
  assert.deepEqual(restored.regions,[
    {region:'whole',fabric:'woven',color:'#224466'},
    {region:'bib',fabric:'woven',color:'#7799cc'},
    {region:'flounce',fabric:'lace',color:'#eeeeee'}
  ])
  const revision=await privateCall('set_pattern',{id,version:restored.version,
    pattern:{kind:'custom',panels:[restored.pattern.panels[0]]}})
  assert.equal(revision.applied,true)
  assert.deepEqual(Object.keys(ctx.s.wardrobe.items[0].regions),['whole','bib'])
})

test('invalid sewing requests fail before editor changes or costly meshing',async t=>{
  const {ctx,call,list,history}=editor(t)
  const {version}=await list()
  for(const change of [
    p=>p.panels[0].id='__proto__',
    p=>p.panels[0].points[0].cx=12,
    p=>p.panels[0].points.reverse().splice(1,1,p.panels[0].points[0]),
    p=>p.seams[0].a.edge=55,
    p=>p.seams[0].a.start=1,
    p=>p.pins[0].panel='absent',
    p=>p.panels[1].points[2].cy=1e9,
    p=>p.panels[0].points[0].script='noop',
    p=>{p.spacing=5;p.panels[0].points[2].x=49000}
  ]){
    const pattern=apron()
    change(pattern)
    await assert.rejects(call('set_pattern',{version,pattern}))
  }
  await assert.rejects(call('set_pattern',{version,kind:'dress',regions:[{region:'invalid',fabric:'woven'}]}),/region/)
  assert.equal(history.length,0)
  assert.equal(ctx.s.wardrobe,undefined)
})

test('a sampler role change over budget rejects the whole edit and leaves the outfit usable',async t=>{
  const {ctx,list,call,history}=editor(t)
  const {added:id}=await call('wear_garment',{version:(await list()).version,preset:'sandTop'})
  const {jersey,sleeves}=ctx.s.wardrobe.items[0].regions
  const map=n=>pngTexture(4096,4096,n)
  // Five mip chains plus one cutout and a small map fit. Six mip chains
  // plus that same small map would exceed the cap without adding a URI.
  Object.assign(jersey.material,{colorMap:map(1),normalMap:map(2),roughnessMap:map(3),
    occlusionMap:map(4),opacityMap:map(5),opacity:1,opacityCutout:true})
  Object.assign(sleeves.material,{normalMap:pngTexture(512,512),colorMap:map(6)})
  const {version}=await list(),before=structuredClone(ctx.s)
  for(const change of [
    {region:'jersey',changes:[{group:'material',key:'color',value:'#123456'},{group:'material',key:'opacity',value:.5}]},
    {region:'whole',changes:[{group:'material',key:'opacityCutout',value:false}]},
    {region:'jersey',shader:'fineWoven'}
  ]){
    await assert.rejects(call('adjust_garment',{version,id,visible:false,...change}),/budget/)
    assert.equal(history.length,1)
    assert.deepEqual(ctx.s,before)
    assert.equal((await list()).version,version)
    assert.deepEqual(normalizeWardrobe(packWardrobe(ctx.s.wardrobe)),ctx.s.wardrobe)
  }
  // A valid edit must still commit once after rejection.
  const next=await call('adjust_garment',{version,id,region:'jersey',changes:[
    {group:'material',key:'opacityCutout',value:true},{group:'material',key:'color',value:'#123456'}
  ]})
  assert.notEqual(next.version,version)
  assert.equal(history.length,2)
  assert.equal(jersey.material.color,'#123456')
})
