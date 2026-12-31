import test from 'node:test'
import assert from 'node:assert/strict'
import {BoxGeometry,Group,Mesh} from 'three'
import {createGarment,normalizeWardrobe,packWardrobe} from '../../src/clothing/wardrobe.js'
import {apparelBindings,apparelHints,bindApparel,ensureApprovedOutfit,retainVerifiedFits} from '../../src/wizard/apparel-binding.js'
import {apparelDecision} from '../../src/wizard/apparel.js'

function setup(){
  const skirt=createGarment('skirt',{id:'skirt'})
  const shirt=createGarment('sandTop',{id:'shirt'})
  const s={engine:'epic',wardrobe:{items:[shirt,skirt]},look:{clothing:true,lightAngle:15,fillPower:70}}
  const ctx={s}
  const piece={id:'apparel-1',title:'Skirt',status:'working'}
  const parent={id:'clothing',title:'Clothing',status:'working'}
  const nodes={previews:{id:'previews',outputs:{'dressed-front':'f','dressed-side':'s'}},clothing:parent,[piece.id]:piece}
  const read=(node=piece,ids=[skirt.id])=>apparelBindings(ctx,nodes)(node,ids)
  return {ctx,nodes,piece,parent,s,skirt,shirt,read}
}

test('bindings track actual surfaces, illumination, occlusion, fit, references and layer order',async()=>{
  const {s,shirt,skirt,nodes,read,piece}=setup()
  const initial=await read()
  const both=await read(piece,['shirt','skirt'])
  assert.deepEqual(await read(piece,['skirt','shirt']),both,'MCP list order cannot fake an edit')
  for(const [obj,key,val] of [
    [shirt.regions.whole.material,'color','#112233'],[skirt.regions.whole.material,'normalMap','data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='],
    [s,'pose','rest'],[s,'targets',{waist:1}],[s,'head',{scale:1.1}],[s.look,'groom',{cut:'new'}],
    [s.look,'lightAngle',20],[s.look,'fillPower',60],[s.look,'keyFlag',true],[s.look,'point1Power',20],
    [s.look,'backdrop','#112233'],[nodes.previews.outputs,'dressed-side','replacement']
  ]){
    const old=obj[key]
    obj[key]=val
    assert.notEqual((await read()).stamp,initial.stamp,key)
    if(old===undefined)delete obj[key]
    else obj[key]=old
  }
  skirt.region='hem'
  skirt.name='My skirt'
  s.wardrobe.selected='shirt'
  s.look={fillPower:70,lightAngle:15,clothing:true}
  assert.deepEqual(await read(),initial)
  s.wardrobe=normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(s.wardrobe))))
  assert.deepEqual(await read(),initial,'saved and reopened')
  s.wardrobe.items.reverse()
  assert.notEqual((await read()).stamp,initial.stamp)
})

test('a new outer layer invalidates pending images, while an approved inner layer remains reusable',async()=>{
  const {ctx,nodes,piece,shirt,skirt,read}=setup()
  shirt.visible=false
  const before=await read()
  piece.apparel={...before,verdict:'PASS',proofs:[{kind:'detail'}]}
  shirt.visible=true
  const after=await read()
  assert.notEqual(after.stamp,before.stamp)
  assert.equal(after.dependencyStamp,before.dependencyStamp)
  const polled={...nodes}
  await apparelHints(ctx,polled)
  assert.equal(polled[piece.id].apparel.verdict,'UNVERIFIED')
  assert.equal(polled[piece.id].apparel.proofs[0].stale,true)
  assert.equal(piece.apparel.verdict,'PASS')
  assert.equal(piece.apparel.proofs[0].stale,undefined)
  piece.status='approved'
  await bindApparel(ctx,nodes,{nodeId:'clothing',type:'acceptDraft'})
  skirt.regions.whole.material.color='#113355'
  await assert.rejects(bindApparel(ctx,nodes,{nodeId:'clothing',type:'acceptDraft'}),/changed after approval/)
})

function accessories(){
  const state=setup(),{ctx,s,piece,parent,nodes,read}=state
  const group=new Group()
  ctx.stage={figure:{group}}
  const items=s.wardrobe.items=[]
  function wear(id,y,anchor){
    const type=anchor?'projectProp':'projectGarment'
    const geometry={version:1,anchor,parts:[{region:'metal',positions:[0,0,0,10,0,0,0,10,0],indices:[0,1,2]}]}
    const item=createGarment(type,{geometry,id})
    items.push(item)
    const g=new Group()
    g.userData.ultrahumanGarment={id,type}
    g.add(new Mesh(new BoxGeometry(.08,.08,.08)))
    g.position.y=y
    group.add(g)
    return {item,g}
  }
  piece.title='Belt'
  const belt=wear('belt',1),near=wear('lining',1.03),shoes=wear('shoes',.1),prop=wear('prop',1.7,'head')
  const binding=()=>read(piece,['belt'])
  const confirm=()=>bindApparel(ctx,nodes,{nodeId:parent.id,type:'approve'})
  return {...state,belt,near,shoes,prop,binding,confirm}
}

test('a remote attachment can change after approval, never during review or after outfit signoff',async()=>{
  const {ctx,nodes,piece,parent,binding,confirm,prop,shoes,near,belt}=accessories()
  const before=await binding()
  piece.apparel={...before,verdict:'PASS',proofs:[],decisions:[]}
  delete piece.apparel.fitStamp
  const edit=layer=>layer.item.regions.whole.material.color='#ff1234'
  piece.status='review'
  edit(prop)
  const hints={...nodes}
  await apparelHints(ctx,hints)
  assert.equal(hints[piece.id].apparel.verdict,'UNVERIFIED')
  const submitted=await binding()
  piece.apparel.stamp=submitted.stamp
  piece.apparel.dependencyStamp=submitted.dependencyStamp
  apparelDecision(nodes,piece,{type:'approve',...submitted},3)
  assert.ok(piece.apparel.fitStamp)
  piece.status='approved'
  parent.status='approved'
  parent.apparel=await apparelBindings(ctx,nodes)(parent)
  edit(shoes)
  await confirm()
  await assert.rejects(ensureApprovedOutfit(ctx,nodes),/Outfit changed/)
  prop.g.position.y=1.18
  await assert.rejects(confirm(),/Belt changed/)
  prop.g.position.y=1.7
  prop.g.visible=false
  await assert.rejects(confirm(),/Belt changed/)
  prop.g.visible=true
  shoes.item.baseCoverage='bottom'
  await assert.rejects(confirm(),/Belt changed/)
  delete shoes.item.baseCoverage
  await confirm()
  for(const layer of [belt,near]){
    const old=layer.item.regions.whole.material.color
    edit(layer)
    await assert.rejects(confirm(),/Belt changed/)
    layer.item.regions.whole.material.color=old
  }
  piece.apparel.draft=true
  await assert.rejects(confirm(),/Belt changed/)
})

test('replacing a remote shirt above the shoes preserves coverage but moving it into contact does not',async()=>{
  const {ctx,nodes,piece,s,near,shoes,read,confirm}=accessories()
  piece.title='Shoes'
  near.item.baseCoverage='top'
  s.wardrobe.items=[shoes.item,near.item]
  piece.apparel=await read(piece,['shoes'])
  piece.status='approved'
  const prior=piece.apparel
  near.item.regions.whole.material.color='#eeffee'
  await confirm()
  near.g.position.y=.25
  await assert.rejects(confirm(),/Shoes changed/)
  near.g.position.y=1.03
  delete near.item.baseCoverage
  await assert.rejects(confirm(),/Shoes changed/)
  near.item.baseCoverage='top'
  s.wardrobe.items.reverse()
  await confirm()
  delete near.item.baseCoverage
  await assert.rejects(confirm(),/Shoes changed/)
  near.item.baseCoverage='top'
  // A stale first-generation approval cannot be upgraded by a fresh report.
  piece.apparel={...prior,fitStamp:'stale'}
  await retainVerifiedFits(ctx,nodes)
  assert.equal(piece.apparel.fitStamp,'stale')
  await assert.rejects(confirm(),/Shoes changed/)
})

test('a valid older fit is checked before upgrading on a normal update',async()=>{
  const {ctx,nodes,piece,binding,prop,confirm}=accessories()
  piece.apparel={...await binding(),fitStamp:'old'}
  piece.status='approved'
  const {previousFitStamp}=await binding()
  assert.match(previousFitStamp,/^[a-f0-9]{64}$/)
  piece.apparel.fitStamp=previousFitStamp
  prop.item.regions.whole.fit.turn=10
  await confirm()
  await retainVerifiedFits(ctx,nodes)
  assert.match(piece.apparel.fitStamp,/^v2:/)
  await confirm()
})

test('saved approvals gain a local fit key only while the original dependencies match',async()=>{
  const {ctx,nodes,piece,binding,prop,confirm}=accessories()
  const {fitStamp,...legacy}=await binding()
  assert.ok(fitStamp)
  piece.apparel=legacy
  piece.status='approved'
  prop.item.regions.whole.fit.turn=15
  await retainVerifiedFits(ctx,nodes)
  assert.equal(piece.apparel.fitStamp,undefined)
  await assert.rejects(confirm(),/Belt changed/)
  prop.item.regions.whole.fit.turn=0
  await retainVerifiedFits(ctx,nodes)
  assert.equal(legacy.fitStamp,undefined)
  assert.equal(piece.apparel.fitStamp,fitStamp)
  prop.item.regions.whole.fit.turn=15
  await confirm()
  ctx.s.look.lightAngle=25
  await assert.rejects(confirm(),/Belt changed/)
})

test('reject missing or hidden layers, flag legacy appearances and keep previews available before baking',async()=>{
  const {ctx,s,nodes,piece,skirt,read,parent}=setup()
  await assert.rejects(read(piece,['missing']),/Show/)
  await assert.rejects(read(parent,['skirt']),/all visible/)
  s.look.clothing=false
  await assert.rejects(read(),/Show/)
  s.look.clothing=true
  skirt.visible=false
  await assert.rejects(read(),/Show/)
  skirt.visible=true
  piece.apparel=await read()
  const check=type=>bindApparel(ctx,nodes,{nodeId:piece.id,type})
  await check('acceptDraft')
  await assert.rejects(check('approve'),/Bake/)
  ctx.motion={active:true}
  await assert.rejects(check('fitPreview'),/idle/)
  ctx.motion.active=false
  s.wardrobe.items=[]
  for(const change of [{skirt:true},{stockings:80},{head:'scarf'},{bottom:'trousers'},{outer:'custom'}]){
    s.attachments={outer:{id:'mesh'}}
    s.look={clothing:true,...change}
    assert.equal((await read(parent,[])).legacyClothing,true)
  }
})

test('the final approval check protects both signed reviews and explicitly accepted drafts',async()=>{
  const {ctx,s,nodes,parent,shirt,read}=setup()
  s.wardrobe.items=[shirt]
  parent.status='approved'
  await ensureApprovedOutfit(ctx,nodes) // pre-gate project
  for(const draft of [false,true]){
    parent.apparel={...await read(parent,['shirt']),draft}
    await ensureApprovedOutfit(ctx,nodes)
    s.look.keyPower=40
    await assert.rejects(ensureApprovedOutfit(ctx,nodes),/Outfit changed after approval/)
    delete s.look.keyPower
    shirt.visible=false
    await assert.rejects(ensureApprovedOutfit(ctx,nodes),/Show/)
    shirt.visible=true
  }
})

test('surface-bound garments require piece and outfit motion evidence without a sewn bake',async t=>{
  const {ctx,s,read,nodes,piece,parent}=setup()
  const geometry={version:1,parts:[{region:'fabric',positions:[0,900,0,30,900,0,0,930,10],indices:[0,1,2]}]}
  const item=createGarment('projectGarment',{geometry,id:'suit'})
  s.wardrobe.items=[item]
  const binding=await read(piece,['suit'])
  assert.equal(binding.motion,true)
  assert.equal((await read(parent,['suit'])).motion,true)
  piece.apparel=binding
  await bindApparel(ctx,nodes,{type:'approve',nodeId:piece.id})
  const {checkGarmentMotion}=await import('../../src/automation/controls.js')
  const {commands}=await import('../../src/automation/controls-protocol.js')
  const {versionOf}=await import('../../src/automation/outfit.js')
  const empty=()=>{}
  const previous=globalThis.document
  globalThis.document={createElement:()=>({getContext:()=>({drawImage:empty,fillRect:empty}),toDataURL:()=> 'data:image/png;base64,YQ=='})}
  t.after(()=>{globalThis.document=previous})
  s.look.backdrop='#abcdef'
  let frames=0
  Object.assign(ctx,{dom:{references:{}},clothing:{},tab:'Body',view:{save:empty,restore:empty,focus:empty},
    stage:{render:()=>frames++,camera:{updateProjectionMatrix:empty,updateMatrixWorld:empty},
      renderer:{getSize:v=>v,getPixelRatio:()=>1,setDrawingBufferSize:empty,domElement:{width:512,height:832}}},
    motion:{reviewGarments(times,guard,visit){
      times.forEach((_,i)=>visit(i))
      return {routine:'test',cached:false}
    }}})
  const result=await checkGarmentMotion(ctx,{version:versionOf(ctx),angle:'front'},empty,empty)
  commands.humanoit_check_garment_motion.outputSchema.parse(result)
  assert.equal(frames,3)
  assert.equal(result.backend,'surface')
  assert.equal(result.layers[0].binding,'surface')
  const review=ctx.motion.reviewGarments
  ctx.motion.reviewGarments=()=>({routine:'test',cached:true})
  await assert.rejects(checkGarmentMotion(ctx,{version:versionOf(ctx),angle:'front'},empty,empty),/interrupted/)
  ctx.motion.reviewGarments=review
  s.wardrobe.items.push(createGarment('shirt'))
  await assert.rejects(checkGarmentMotion(ctx,{version:versionOf(ctx),angle:'front'},empty,empty),/interrupted/)
})
