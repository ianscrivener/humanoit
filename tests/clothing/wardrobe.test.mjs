import {readGarmentFile} from '../../src/clothing/garment-file.js'
import {pngTexture} from './texture-fixture.mjs'
import test from 'node:test'
import {templateOptions} from './project-geometry-fixture.mjs'
import assert from 'node:assert/strict'
import {
  templates,fabrics,createWardrobe,createGarment,addGarment,duplicateGarment,
  selectedGarment,moveGarment,removeGarment,setFabric,editRegion,setBandDigit,
  syncRegions,resetRegion,resetGarment,defaultRegion,normalizeWardrobe,packWardrobe
} from '../../src/clothing/wardrobe.js'
import {mirrorPanel} from '../../src/clothing/pattern.js'
import {decodedTextureBudget,rgbaMipBytes,maxDecodedMaps,garmentTextureRole,rigidShoeMaterial} from '../../src/clothing/texture-budget.js'

test('legacy projects stay unchanged; each template survives JSON and packed project round trips',()=>{
  assert.equal(normalizeWardrobe(),undefined)
  assert.equal(packWardrobe(),undefined)
  // The library can grow beyond the number of pieces in one outfit.
  // Keep the full round trip at capacity as well as the final partial set.
  let wardrobe=createWardrobe()
  const check=()=>{
    assert.deepEqual(normalizeWardrobe(JSON.parse(JSON.stringify(wardrobe))),wardrobe)
    assert.deepEqual(normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(wardrobe)))),wardrobe)
  }
  for(const type in templates){
    if(wardrobe.items.length===32){
      assert.throws(()=>addGarment(wardrobe,type,templateOptions(type)),/32 garments/)
      check()
      wardrobe=createWardrobe()
    }
    const item=addGarment(wardrobe,type,templateOptions(type))
    assert.equal(item,selectedGarment(wardrobe))
    assert.equal(item,wardrobe.items[0])
    assert.ok(item.regions[item.region])
    for(const region of Object.values(item.regions)){
      assert.ok(fabrics[region.fabric])
      assert.ok(region.material.shader)
      assert.ok(region.physical.weight>0)
    }
  }
  check()
})

test('a copy has its own cut, fabric, contact and identity; moving never changes the selected item',()=>{
  const w=createWardrobe(),skirt=addGarment(w,'skirt'),copy=duplicateGarment(w)
  assert.notEqual(copy.id,skirt.id)
  assert.equal(w.selected,copy.id)
  copy.pattern.panels[0].points[0].x+=20
  copy.regions.whole.contact.depth=6
  copy.regions.back.physical.weight=540
  assert.notEqual(copy.pattern.panels[0].points[0].x,skirt.pattern.panels[0].points[0].x)
  assert.equal(skirt.regions.whole.contact.depth,2.5)
  assert.equal(skirt.regions.back.physical.weight,fabrics.woven.physical.weight)
  moveGarment(w,skirt.id,0)
  assert.deepEqual(w.items,[skirt,copy])
  assert.equal(selectedGarment(w),copy)
  removeGarment(w)
  assert.equal(selectedGarment(w),skirt)
  removeGarment(w)
  assert.deepEqual(w,createWardrobe())
})

test('only legacy nylon stockings at the old default pick up the tighter fit once',()=>{
  const w=createWardrobe()
  const old=addGarment(w,'stocking'),custom=addGarment(w,'stocking'),silk=addGarment(w,'stocking')
  const ribbon=addGarment(w,'ribbon')
  for(const item of [old,custom,silk]){
    delete item.fitVersion
    item.regions.whole.fit.offset=.7
  }
  setFabric(silk,'whole','silk')
  custom.regions.whole.fit.offset=1.2
  const loaded=normalizeWardrobe(w)
  const get=item=>loaded.items.find(i=>i.id===item.id).regions.whole.fit
  assert.equal(get(old).offset,.35)
  assert.equal(old.regions.whole.fit.offset,.7)
  assert.equal(get(custom).offset,1.2)
  assert.equal(get(silk).offset,.7)
  assert.equal(get(ribbon).offset,.7)
  get(old).offset=.7
  assert.deepEqual(normalizeWardrobe(packWardrobe(loaded)),loaded)
})

test('stocking surface, elastic top and tearable knit are independent',()=>{
  const item=createGarment('stocking'),{leg,band,heel}=item.regions
  assert.equal(band.contact.enabled,true)
  assert.equal(band.damage.enabled,false)
  assert.equal(leg.damage.threshold,190)
  assert.equal(leg.material.shader,'hosiery')
  assert.equal(heel.material.opacity,.87)
  editRegion(item,'band','contact','depth',4.5)
  editRegion(item,'leg','material','weaveTiling',23)
  editRegion(item,'whole','material','color','#517bc3')
  assert.ok(Object.values(item.regions).every(r=>r.material.color==='#517bc3'))
  assert.equal(band.contact.depth,4.5)
  assert.equal(heel.material.weaveTiling,12)
  assert.equal(leg.material.weaveTiling,23)
  editRegion(item,'leg','material','shader','silk')
  assert.equal(leg.material.color,'#517bc3')
  assert.equal(leg.material.shader,'silk')
  assert.equal(leg.material.weaveTiling,12)
  assert.equal(leg.fabric,'hosiery')
  assert.equal(band.material.shader,'rib')
  resetRegion(item,'band')
  assert.equal(item.regions.band.contact.depth,2.5)
  assert.equal(leg.material.shader,'silk')
  assert.deepEqual(resetRegion(item,'whole'),defaultRegion(item,'whole'))
  assert.deepEqual(item.regions,createGarment('stocking').regions)
})

test('panel edits track stable IDs and inherit the master cloth while preserving existing overrides',()=>{
  const w=createWardrobe(),item=addGarment(w,'custom')
  setFabric(item,'whole','denim')
  editRegion(item,'whole','physical','weight',212)
  editRegion(item,'front','physical','weight',130)
  item.pattern.panels.push(mirrorPanel(item.pattern.panels[0],'mirror-1'))
  syncRegions(item)
  assert.equal(item.regions['mirror-1'].fabric,'denim')
  assert.equal(item.regions['mirror-1'].physical.weight,212)
  assert.equal(item.regions.front.physical.weight,130)
  setFabric(item,'mirror-1','velvet')
  item.region='mirror-1'
  assert.deepEqual(normalizeWardrobe(packWardrobe(w)),w)
  item.pattern.panels.pop()
  syncRegions(item)
  assert.equal(item.region,'whole')
  assert.equal(item.regions['mirror-1'],undefined)
  assert.equal(item.regions.front.physical.weight,130)
  resetGarment(w)
  assert.equal(w.items[0].id,item.id)
  assert.equal(w.items[0].regions.whole.fabric,'woven')
})

test('shared images are stored once in the archive, restored to each material, and never written back to the live item',()=>{
  const w=createWardrobe(),item=addGarment(w,'dress')
  const image=pngTexture(64,64)
  editRegion(item,'whole','material','normalMap',image)
  editRegion(item,'front','material','colorMap',image)
  duplicateGarment(w)
  const packed=packWardrobe(w)
  assert.equal(item.regions.whole.material.normalMap,image)
  assert.deepEqual(packed.maps,[image])
  assert.equal(packed.items[0].regions.front.material.colorMap,'@map:0')
  assert.equal(JSON.stringify(packed).split(image).length,2)
  assert.deepEqual(normalizeWardrobe(JSON.parse(JSON.stringify(packed))),w)
  packed.maps=[]
  assert.throws(()=>normalizeWardrobe(packed),/texture/)
})

test('loading bounds author controls, rejects ambiguous records and drops unknown fields',()=>{
  const w=createWardrobe(),item=addGarment(w,'ribbon')
  item.untrusted={role:'unknown'}
  item.regions.band.contact.grip=250
  item.regions.band.fit.height=NaN
  item.regions.band.material.colorMap='https://invalid.invalid/texture.png'
  item.regions.band.physical.selfCollision=0
  item.region='removed'
  const clean=selectedGarment(normalizeWardrobe(w))
  assert.equal(clean.untrusted,undefined)
  assert.equal(clean.region,'band')
  assert.equal(clean.regions.band.contact.grip,100)
  assert.equal(clean.regions.band.fit.height,72)
  assert.equal(clean.regions.band.material.colorMap,'')
  assert.equal(clean.regions.band.physical.selfCollision,true)
  assert.throws(()=>normalizeWardrobe({...w,version:4}),/version/)
  assert.throws(()=>normalizeWardrobe({...w,items:[item,item]}),/duplicate/)
  assert.throws(()=>normalizeWardrobe({...w,items:[{...item,id:'__proto__'}]}),/ID/)
  assert.throws(()=>createGarment('constructor'),/type/)
})

test('stocking damage follows the knit and leaves the cuff intact',()=>{
  const item=createGarment('stocking')
  editRegion(item,'whole','damage','threshold',202)
  editRegion(item,'whole','damage','enabled',true)
  for(const key of ['leg','heel','toe']){
    assert.equal(item.regions[key].damage.threshold,202)
    assert.equal(item.regions[key].damage.enabled,true)
  }
  assert.equal(item.regions.band.damage.enabled,false)
  editRegion(item,'band','fit','tilt',90)
  assert.equal(item.regions.band.fit.tilt,18)
})

test('a damaged cut cannot silently turn into a stock template on open',()=>{
  const w=createWardrobe(),item=addGarment(w,'dress')
  item.pattern.panels[1].id=item.pattern.panels[0].id
  assert.throws(()=>normalizeWardrobe(w),/unique/)
})

test('Upper-thigh coverage and wide waist compression round-trip without changing ribbon limits',()=>{
  const wardrobe=createWardrobe()
  const ribbon=addGarment(wardrobe,'ribbon'),stocking=addGarment(wardrobe,'stocking')
  const tunic=addGarment(wardrobe,'suntunic')
  for(const item of [stocking,ribbon])editRegion(item,'band','fit','height',135)
  editRegion(tunic,'belt','contact','depth',23)
  editRegion(ribbon,'band','contact','depth',23)
  assert.equal(tunic.regions.belt.contact.depth,23)
  assert.equal(ribbon.regions.band.contact.depth,15)
  assert.equal(stocking.regions.band.fit.height,135)
  assert.equal(ribbon.regions.band.fit.height,100)
  assert.deepEqual(normalizeWardrobe(packWardrobe(wardrobe)),wardrobe)
})

test('an older tunic retains the edited back cloth when it becomes a separate flounce',()=>{
  const wardrobe=createWardrobe()
  const old=addGarment(wardrobe,'suntunic')
  delete old.regions.cascade
  const panel=old.regions.gore
  Object.assign(panel.material,{color:'#944235',opacity:.58})
  panel.physical.bend=26
  const migrated=normalizeWardrobe(packWardrobe(wardrobe))
  const {cascade,gore}=migrated.items[0].regions
  assert.deepEqual(cascade.material,panel.material)
  assert.deepEqual(cascade.physical,panel.physical)
  assert.equal(cascade.name,'Rear flounce')
  cascade.material.opacity=.41
  assert.equal(gore.material.opacity,.58)
  assert.deepEqual(normalizeWardrobe(packWardrobe(migrated)),migrated)
})

test('an archived woven garment retains its saved sheen value',()=>{
  const wardrobe=createWardrobe()
  const item=addGarment(wardrobe,'skirt')
  item.regions.whole.material={shader:'woven',specularStrength:.3}
  const reopened=normalizeWardrobe(packWardrobe(wardrobe))
  assert.equal(reopened.items[0].regions.whole.material.specularStrength,.3)
})

test('finger bands can reach the anatomical base crease without extending toe or ankle limits',()=>{
  const w=createWardrobe(),item=addGarment(w,'accessory')
  assert.equal(item.digit,'ring')
  editRegion(item,'whole','fit','height',-44.5)
  editRegion(item,'whole','fit','turn',-90)
  assert.equal(item.regions.whole.fit.height,-44.5)
  assert.equal(normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(w)))).items[0].regions.whole.fit.height,-44.5)
  editRegion(item,'whole','fit','height',-100)
  assert.equal(item.regions.whole.fit.height,-50)
  setBandDigit(item,'bigtoe')
  assert.equal(item.regions.whole.fit.height,0)
  assert.deepEqual(normalizeWardrobe(packWardrobe(w)),w)
  editRegion(item,'whole','fit','height',-44.5)
  assert.equal(item.regions.whole.fit.height,0)
  item.accessory.design.fit.height=-24
  resetRegion(item,'whole')
  assert.equal(item.regions.whole.fit.height,0)
  assert.equal(resetGarment(w,item.id).regions.whole.fit.height,0)
})

test('real compressed 4K mixed-role material set round-trips; aggregate and side caps stay bounded',()=>{
 const w=createWardrobe(),item=addGarment(w,'stocking')
 const a=pngTexture(4096,4096,10),b=pngTexture(4096,4096,20),c=pngTexture(4096,4096,30),d=pngTexture(4096,4096,40)
 Object.assign(item.regions.leg.material,{colorMap:a,normalMap:a,roughnessMap:b,occlusionMap:c,opacityMap:d,opacity:1,opacityCutout:true})
 const packed=packWardrobe(w)
 assert.equal(packed.maps.length,4)
 assert.deepEqual(normalizeWardrobe(JSON.parse(JSON.stringify(packed))),w)
 const budget=decodedTextureBudget()
 budget.material(item.regions.leg.material,{type:item.type,region:'leg'})
 assert.equal(budget.bytes,4*rgbaMipBytes(4096,4096)+4*4096*4096)
 assert.ok(budget.bytes<maxDecodedMaps)
 // Hidden layers still count: they can become visible without reimport.
 const other=addGarment(w,'stocking')
 other.visible=false
 other.regions.leg.material.colorMap=pngTexture(4096,4096,50)
 other.regions.leg.material.normalMap=pngTexture(4096,4096,60)
 assert.throws(()=>packWardrobe(w),/decoded project budget/)
 assert.throws(()=>normalizeWardrobe(structuredClone(w)),/decoded project budget/)
 other.regions.leg.material.normalMap=''
 assert.doesNotThrow(()=>packWardrobe(w))
 const rejected=structuredClone(packed)
 rejected.maps.push(pngTexture(4097,1))
 assert.throws(()=>normalizeWardrobe(rejected),/4096/)
})

test('texture estimator matches color/data/cutout cache roles and counts shared resources once',()=>{
 const uri=pngTexture(32,32,10),m={colorMap:uri,normalMap:uri,opacityMap:uri,opacity:1,shader:'leather'}
 const budget=decodedTextureBudget()
 assert.equal(garmentTextureRole('opacityMap',m,rigidShoeMaterial('projectProp','shoe')),'cutout')
 budget.material(m,{type:'projectProp',region:'shoe'})
 const expected=2*rgbaMipBytes(32,32)+4*32*32
 assert.equal(budget.bytes,expected)
 budget.material(m,{type:'projectShoes',region:'left'})
 budget.material({...m,opacity:.5},{type:'projectProp',region:'shoe'})
 assert.equal(budget.bytes,expected) // data role already exists
 const blendOnly=decodedTextureBudget()
 blendOnly.material({opacityMap:uri,opacity:.5})
 assert.equal(blendOnly.bytes,rgbaMipBytes(32,32))
 const cutoutOnly=decodedTextureBudget()
 cutoutOnly.material({opacityMap:uri,opacity:1,opacityCutout:true})
 assert.equal(cutoutOnly.bytes,4*32*32)
})

test('standalone garment imports re-encode each distinct map once while saved project images remain intact',async t=>{
  const original={document:globalThis.document,createImageBitmap:globalThis.createImageBitmap}
  t.after(()=>Object.assign(globalThis,original))
  const w=createWardrobe(),item=addGarment(w,'stocking')
  const a=pngTexture(4096,4096,1),b=pngTexture(4096,4096,2)
  Object.assign(item.regions.leg.material,{colorMap:a,normalMap:b})
  item.regions.band.material.colorMap=a
  const data=packWardrobe(w)
  let opened=0,closed=0,canvas
  globalThis.createImageBitmap=async()=>{
    assert.equal(opened,closed)
    opened++
    return {width:4096,height:4096,close(){closed++}}
  }
  globalThis.document={createElement:()=>canvas={
    getContext:()=>({drawImage(){}}),toDataURL:()=>opened===1?b:a
  }}
  await assert.rejects(readGarmentFile(data,{maxPixels:32e6}),/32 megapixels/)
  assert.equal(opened,0)
  const imported=await readGarmentFile(data)
  assert.equal(opened,2)
  assert.equal(closed,2)
  assert.equal(canvas.width+canvas.height,0)
  assert.equal(imported.regions.leg.material.colorMap,b)
  assert.equal(imported.regions.band.material.colorMap,b)
  assert.equal(imported.regions.leg.material.normalMap,a)
  assert.deepEqual(normalizeWardrobe(data),w)
  assert.equal(opened,2)
  globalThis.createImageBitmap=async()=>{throw Error('private file')}
  await assert.rejects(readGarmentFile(data),/Could not decode/)
  assert.deepEqual(normalizeWardrobe(data),w)
})
