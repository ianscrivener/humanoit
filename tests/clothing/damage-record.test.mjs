import {pngTexture} from './texture-fixture.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {strFromU8} from 'fflate'
import {project} from '../../src/app/models.js'
import {bundle,checkWardrobeSize,normalizeProject,readProject,saveOutfit,saveProject} from '../../src/app/storage.js'
import {MAX_DAMAGE_MARKS,normalizeDamageBake} from '../../src/clothing/damage-record.js'
import {wearOutfit} from '../../src/clothing/outfits.js'
import {normalizeMaterial} from '../../src/clothing/shader-settings.js'
import {addGarment,duplicateGarment,normalizeWardrobe,packWardrobe} from '../../src/clothing/wardrobe.js'

const mark=(id=1)=>({id,kind:'opening',side:'r',region:'heel',point:[-.08,.06,-.03],
  normal:[0,0,-1],tangent:[0,1,0],width:.017,length:.044,progress:1,seed:0xffffffff})
const bake=(marks=[mark()])=>({version:1,chart:1,generator:1,marks})
const classic=()=>normalizeWardrobe({version:1,selected:'old',items:[{id:'old',type:'stocking',
  regions:{whole:{fit:{offset:.7}},heel:{damage:{enabled:false,threshold:256,rate:6}}}}]})

test('damage records keep stable IDs and own independent, canonical rest anchors',()=>{
  const input=bake([{...mark(8),kind:'run',progress:.7,side:'l',seed:0,hitIndex:50},mark()])
  const result=normalizeDamageBake(input)
  assert.deepEqual(result,bake([mark(),{...mark(8),kind:'run',progress:.7,side:'l',seed:0}]))
  result.marks[1].point[2]=.22
  assert.equal(input.marks[0].point[2],-.03)
  assert.equal(normalizeDamageBake(undefined),undefined)
})

test('invalid and unsupported records fail without clamping or silently dropping marks',()=>{
  const limit=Array.from({length:MAX_DAMAGE_MARKS},(_,i)=>mark(i+1))
  assert.equal(normalizeDamageBake(bake(limit)).marks.length,MAX_DAMAGE_MARKS)
  for(const bad of [null,bake([]),bake([...limit,mark(200)]),bake([mark(),mark()]),
    {...bake(),version:2},{...bake(),chart:2},{...bake(),generator:2}]){
    assert.throws(()=>normalizeDamageBake(bad),/damage/)
  }
  for(const patch of [{id:0},{id:1.2},{kind:'pin'},{side:'both'},{region:'band'},{region:'whole'},
    {point:[0,Infinity,0]},{point:[1,2]},{normal:[0,0,0]},{tangent:[0,0,1]},{width:0},{length:2},
    {progress:NaN},{progress:1.1},{seed:-1},{seed:2**32}]){
    assert.throws(()=>normalizeDamageBake(bake([{...mark(),...patch}])),/damage/)
  }
})

test('legacy fits stay readable and only settings requiring a newer reader raise the file version',()=>{
  const w=classic(),item=w.items[0],heel=item.regions.heel
  assert.equal(item.regions.whole.fit.offset,.35)
  assert.equal(heel.damage.enabled,false)
  assert.equal(heel.damage.threshold,256)
  assert.equal(heel.damage.rate,6)
  assert.equal(packWardrobe(w).version,1)
  const upgraded=normalizeMaterial({...heel.material,knitVersion:2})
  for(const [target,key,value] of [[item,'damageProfile','staged'],[heel.damage,'hold',2],
    [heel,'material',upgraded],[item,'damageBake',bake()]]){
    const original=target[key]
    target[key]=value
    const packed=packWardrobe(w)
    assert.equal(packed.version,2,key)
    assert.deepEqual(normalizeWardrobe(packed).items[0],item)
    if(original===undefined)delete target[key]
    else target[key]=original
    assert.equal(packWardrobe(w).version,1,key)
  }
})

test('duplicate and single-garment import keep independent marks even on an inactive side',()=>{
  const w=classic(),item=w.items[0]
  item.side='left'
  item.damageBake=bake()
  const copy=duplicateGarment(w)
  const file=JSON.stringify(packWardrobe({items:[item],selected:item.id}))
  const [source]=normalizeWardrobe(JSON.parse(file)).items
  const imported=addGarment(w,source.type,{...source,id:crypto.randomUUID()})
  for(const other of [copy,imported]){
    assert.notEqual(other.id,item.id)
    assert.deepEqual(other.damageBake,item.damageBake)
    other.damageBake.marks[0].point[0]=.3
    assert.deepEqual(item.damageBake,bake())
    assert.deepEqual(source.damageBake,bake())
  }
})

test('a corrupt outfit cannot replace the active wardrobe',()=>{
  const state={wardrobe:classic(),look:{clothing:true}}
  const previous=state.wardrobe,file=packWardrobe(previous)
  file.version=2
  file.items[0].damageBake={...bake(),generator:99}
  assert.throws(()=>checkWardrobeSize(file),/damage/)
  assert.throws(()=>wearOutfit(state,file),/damage/)
  assert.equal(state.wardrobe,previous)
  assert.deepEqual(state.look,{clothing:true})
})

test('local projects, wardrobe files, saved outfits and portable archives agree',async t=>{
  const rows={}
  globalThis.indexedDB={open(){
    const db={transaction(){
      const tx={objectStore:name=>({put(row){rows[name]=structuredClone(row);return {}}})}
      queueMicrotask(()=>tx.oncomplete())
      return tx
    }}
    const request={result:db}
    queueMicrotask(()=>request.onsuccess())
    return request
  }}
  t.after(()=>{delete globalThis.indexedDB})
  const state=project('neutral')
  const w=state.wardrobe=classic()
  w.items[0].damageBake=bake()
  const {leg,heel}=w.items[0].regions
  const image=pngTexture(1,1)
  leg.material.normalMap=heel.material.normalMap=image
  const {bytes}=checkWardrobeSize(w)
  const file=JSON.parse(strFromU8(bytes))
  assert.equal(file.version,2)
  assert.deepEqual(file.maps,[image])
  await saveProject(state,'thumb')
  const saving=saveOutfit(w,'thumb')
  heel.damage.rate=8
  await saving
  assert.deepEqual(rows.projects.state.wardrobe,file)
  assert.deepEqual(rows.assets.data,file)
  heel.damage.rate=6
  assert.deepEqual(normalizeProject(rows.projects.state).wardrobe.items,w.items)
  assert.deepEqual((await readProject(await bundle(state))).wardrobe.items,w.items)
})
