import test from 'node:test'
import assert from 'node:assert/strict'
import {nightPresets,nightLooks} from '../../src/content/night.js'
import {starter} from '../../src/content/starter.js'
import {addGarmentPreset,makeLook,presetRegions} from '../../src/clothing/atelier.js'
import {createLayer,underLayer} from '../../src/clothing/layers.js'
import {nightDesigns} from '../../src/clothing/night.js'
import {normalizeWardrobe,packWardrobe,resetRegion} from '../../src/clothing/wardrobe.js'
import {changeTop,wearOutfit} from '../../src/clothing/outfits.js'
import {surfaceProfile} from '../../src/clothing/night-surface.js'
import {fittingBody} from '../../src/clothing/support.js'
import {cutPanels} from '../../src/clothing/stretch-fit.js'
import {stateFor} from '../../src/app/runtime.js'
import {calculate} from '../../src/app/models.js'
import {rig} from '../../scripts/qa/shape.mjs'
import {unzlibSync} from 'fflate'

test('After Hours presets are independent, editable Starter pieces',()=>{
  assert.deepEqual(new Set(Object.keys(nightDesigns)),new Set(nightPresets.map(p=>p.type)))
  for(const preset of nightPresets){
    assert.ok(starter.garments.includes(preset))
    const {id,type}=preset
    const s={look:{}}
    const first=addGarmentPreset(s,id)
    const defaults=structuredClone(first.regions)
    first.regions.whole.material.color='#fedcab'
    const second=addGarmentPreset(s,id)
    assert.notEqual(first.id,second.id)
    assert.equal(first.visible,false)
    assert.equal(first.regions.whole.material.color,'#fedcab')
    assert.deepEqual(second.regions,defaults)
    first.name='Edited'
    resetRegion(first,'whole',presetRegions(first))
    assert.deepEqual(first.regions,defaults,type)
    assert.deepEqual(normalizeWardrobe(packWardrobe(s.wardrobe)),s.wardrobe,id)
  }
})

test('the six distinct outfits fit in either dress order, without changing the character',()=>{
  assert.deepEqual(nightLooks.map(l=>l.ref),[1,2,3,4,6,7])
  const s=stateFor('asian','epic'),original=s.wardrobe
  for(const {name,ids} of nightLooks){
    const w=makeLook({ids})
    assert.ok(w.items.every(i=>i.visible),name)
    assert.deepEqual(new Set(w.items.map(i=>i.preset)),new Set(ids))
    const reversed=makeLook({ids:ids.toReversed()})
    assert.deepEqual(reversed.items.map(i=>i.preset),w.items.map(i=>i.preset),name)
    const look=underLayer(s.look,w.items)
    assert.ok(look.meshTop&&look.meshShorts,name)
    assert.equal(!!look.fittedStockings,ids.includes('tights'))
    wearOutfit(s,packWardrobe(w))
    assert.deepEqual(s.wardrobe,w)
    assert.equal(s.preset,'asian')
  }
  assert.deepEqual(original.items.map(i=>i.type),['sandTop','sandShorts'])
})

test('Heather has one card and preserves saved tucks',()=>{
  assert.deepEqual(nightPresets.filter(p=>p.type==='knitCrew').map(p=>p.id),['knitCrew'])
  const state={look:{}}
  const old=addGarmentPreset(state,'knitTuck')
  assert.equal(old.regions.whole.fit.height,100)
  old.regions.whole.fit.height=43
  const saved=normalizeWardrobe(packWardrobe(state.wardrobe)).items[0]
  assert.equal(saved.regions.whole.fit.height,43)
  assert.equal(presetRegions(saved).whole.fit.height,100)
})

test('changing a slot keeps the hidden fit and the rest of the outfit',()=>{
  const s=stateFor('asian','epic')
  const old=s.wardrobe.items[0]
  const dress=addGarmentPreset(s,'plaidDress')
  assert.equal(old.visible,false)
  assert.equal(s.wardrobe.items.filter(i=>i.visible).length,1)
  const base=addGarmentPreset(s,'longTee')
  assert.ok(base.visible&&dress.visible)
  const first=addGarmentPreset(s,'boots')
  first.regions.whole.fit.height=70
  addGarmentPreset(s,'highTops')
  assert.equal(first.visible,false)
  assert.equal(first.regions.whole.fit.height,70)
  assert.ok(base.visible&&dress.visible)
  addGarmentPreset(s,'sandShorts')
  assert.equal(dress.visible,false)
  assert.equal(base.visible,true)
})

test('a layered tee keeps its base and the lock clears the graphic',()=>{
  const w=makeLook(nightLooks.find(look=>look.ids.includes('tourTee')))
  const byType=type=>w.items.find(item=>item.type===type)
  changeTop(w,byType('tourTee').id)
  assert.ok(byType('meshTop').visible)
  assert.equal(byType('lockChain').regions.whole.fit.offset,40)
  assert.equal(addGarmentPreset({look:{}},'lockChain').regions.whole.fit.offset,0)
})

test('the fine cross chain follows the lace top independently of dressing order',()=>{
  const {ids}=nightLooks.find(l=>l.ids.includes('laceTie'))
  for(const order of [ids,ids.toReversed()]){
    const fit=makeLook({ids:order}).items.find(i=>i.type==='crossChain').regions.whole.fit
    assert.equal(fit.fine,true)
    assert.equal(fit.offset,0)
  }
  const state={look:{}}
  addGarmentPreset(state,'laceTie')
  assert.equal(addGarmentPreset(state,'crossChain').regions.whole.fit.fine,true)
  assert.equal(addGarmentPreset({look:{}},'crossChain').regions.whole.fit.fine,false)
})

test('the looks style one existing pair of tights, leaving the standalone preset untouched',()=>{
  const plain=()=>addGarmentPreset({look:{}},'tights').regions
  const original=plain()
  const tights=ref=>makeLook(nightLooks.find(look=>look.ref===ref)).items.filter(i=>i.type==='stocking')
  assert.deepEqual(nightLooks.map(l=>tights(l.ref).length),[1,1,1,1,1,0])
  const [heather]=tights(1),[plum]=tights(2),[bias]=tights(4),[tour]=tights(6)
  assert.equal(heather.preset,'tights')
  assert.ok(heather.regions.leg.material.opacity>bias.regions.leg.material.opacity)
  assert.ok(bias.regions.leg.material.opacity>tour.regions.leg.material.opacity)
  assert.ok(heather.regions.leg.material.opacity>original.leg.material.opacity)
  assert.equal(plum.damageBake,undefined,'no anchors without a wearer')
  const leg=heather.regions.leg.material
  assert.equal(leg.mapScale,1)
  const png=Buffer.from(leg.opacityMap.split(',')[1],'base64')
  assert.equal(png.readUInt32BE(16),1)
  const height=png.readUInt32BE(20)
  const rows=unzlibSync(png.subarray(41,41+png.readUInt32BE(33)))
  const at=v=>rows[2*Math.round((height-1)*(1-v))+1]
  assert.equal(at(0),at(1),'no seam on the instep')
  assert.ok(at(.61)<at(.47)&&at(.47)<at(.31),'the dyed yarn opens toward the upper thigh')
  assert.equal(presetRegions(heather).leg.material.opacityMap,'')
  assert.deepEqual(plain(),original)
})

test('the editable leg opacity tile closes in both directions and over the rear seam',()=>{
  const [item]=makeLook(nightLooks.find(l=>l.ref===3)).items.filter(i=>i.type==='stocking')
  const {mapScale,opacityMap}=item.regions.leg.material
  assert.ok(Number.isInteger(.36*mapScale))
  assert.match(opacityMap,/^data:image\/png;base64,/)
  const png=Buffer.from(opacityMap.split(',')[1],'base64')
  assert.equal(png[25],0,'linear grayscale')
  const width=png.readUInt32BE(16),height=png.readUInt32BE(20),stride=width+1
  const texels=unzlibSync(png.subarray(41,41+png.readUInt32BE(33)))
  assert.equal(texels.length,height*stride)
  const row=y=>texels.slice(y*stride+1,(y+1)*stride)
  assert.deepEqual(row(0),row(height-1))
  for(let y=0;y<height;y++){
    const pixels=row(y)
    assert.equal(pixels[0],pixels.at(-1))
    assert.ok(Math.min(...pixels)<110&&Math.max(...pixels)>230)
  }
  assert.equal(presetRegions(item).leg.material.opacityMap,'')
})

test('sampled grain is assigned by panel, including mixed-material shoes',()=>{
  const profile=(id,region)=>surfaceProfile(id,region,nightDesigns[id])?.name
  assert.equal(profile('highTops','canvas'),'canvas')
  assert.equal(profile('highTops','sole'),undefined)
  assert.equal(profile('boots','upper'),'leather')
  assert.equal(profile('boots','rubber'),undefined)
  assert.equal(profile('cargo','pockets'),'denim')
  assert.equal(profile('cargo','hardware'),undefined)
  assert.equal(profile('cargo','straps'),'leather')
  assert.equal(profile('checkShirt','body'),'flannel')
  assert.equal(profile('glasses','lenses'),undefined)
})

test('each cut has finite material groups and stable indices after a body refit and a pose change',async()=>{
  const body=await rig(),s=stateFor('asian','epic')
  const initial=calculate(body,s)
  const edited=calculate(body,{...s,detail:{...s.detail,abdomen:15}})
  const posed=calculate(body,{...s,pose:'relaxed'})
  const {positions,joints,stature,tapes}=edited
  for(const {id,type} of nightPresets){
    if(id!==type)continue
    const item=addGarmentPreset({look:{}},id)
    const layer=createLayer(body,item,initial,0,()=>initial)
    try{
      layer.update(initial,item,0)
      const mesh=layer.group.children[0],geometry=mesh.geometry
      assert.ok(geometry.index.count>0,id)
      for(const m of mesh.material)assert.ok(item.regions[m.name],id+' · '+m.name)
      for(const attr of Object.values(geometry.attributes))assert.ok(attr.array.every(Number.isFinite),id)
      // Only the worker's subset of inputs is available for drag release.
      const regions=Object.fromEntries(Object.entries(item.regions).map(([k,r])=>[k,{fit:r.fit}]))
      const next=cutPanels(fittingBody(body),{positions,joints,stature,tapes},{type,regions})
      assert.equal(next.positions.length,layer.positions.length,id)
      assert.equal(next.indices.length,geometry.index.count,id)
      assert.ok(next.indices.every((v,i)=>v===geometry.index.array[i]),id)
      assert.ok(next.occlusion.every(Number.isFinite),id)
      layer.update(posed,item,0)
      assert.equal(layer.group.children[0].geometry,geometry,id)
      assert.ok(layer.positions.every(Number.isFinite),id)
      if(id==='cargo'){
        for(let k=0;k<layer.positions.length;k+=3){
          if(layer.positions[k+1]<.4)assert.ok(Math.abs(layer.positions[k])>.02,'joined cargo cuffs')
        }
      }
    }finally{layer.dispose()}
  }
})
