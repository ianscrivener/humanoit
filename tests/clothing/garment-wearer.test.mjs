// The record of the body a skinned garment was made on. Synthetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import {registerHooks} from 'node:module'

registerHooks({load(url,ctx,next){
  return url.endsWith('/epic/tables.js')?{format:'module',shortCircuit:true,source:'export default {textiles:[]}'}:next(url,ctx)
}})
const {checkPortable,encodeWearer,readWearer,wearerProblem,wearerRef}=await import('../../src/clothing/garment-wearer.js')
const {addGarment,createGarment,createWardrobe,duplicateGarment,normalizeWardrobe,packWardrobe}=
  await import('../../src/clothing/wardrobe.js')
const {garmentSupport,supportedGarments}=await import('../../src/clothing/support.js')
const {supportsTool,underLayer}=await import('../../src/clothing/definitions.js')
const {hiddenSkin}=await import('../../src/studio/hidden-skin.js')
const {BufferAttribute,BufferGeometry}=await import('three')

const base64=array=>Buffer.from(array.buffer).toString('base64')
// The corners of a standing box, and two joints.
const positions=Float32Array.from([0,1,2,3,4,5,6,7].flatMap(i=>[i&1?.2:-.2,i&2?1.7:0,i&4?.1:-.1]))
const made={positions,joints:Float32Array.from([0,.9,0, 0,1.4,0]),rotations:Float32Array.from([0,0,0,1, 0,0,0,1])}
const record=encodeWearer(made)
const body={jointNames:['pelvis','head']}
const near=(a,b,tolerance)=>assert.ok(Math.abs(a-b)<=tolerance,a+' ≠ '+b)

function geometry(wearer){
  const part={region:'cloth',positions:[0,900,120, 100,900,120, 0,1000,120],indices:[0,1,2]}
  return {version:3,parts:[part],...wearer&&{wearer},skin:{version:1,joints:['pelvis'],bindJoints:[0,.9,0],
    influences:1,indices:base64(new Uint16Array(3)),weights:base64(new Uint16Array(3).fill(65535))}}
}

test('the wearer record round trips within its step and rejects what it cannot trust',()=>{
  assert.deepEqual(readWearer(JSON.parse(JSON.stringify(record))),record)
  const ref=wearerRef({wearer:record})
  assert.equal(ref.length,positions.length)
  positions.forEach((v,i)=>near(ref[i],v,.00005001))
  const lying={...made,positions:positions.slice()}
  for(let i=0;i<positions.length;i+=3)[lying.positions[i+1],lying.positions[i+2]]=[lying.positions[i+2],lying.positions[i+1]]
  const moved=axis=>({...made,positions:positions.map((v,i)=>i%3===axis?v+.4:v)})
  for(const bad of [{...record,version:2},{...record,count:record.count+1},{...record,positions:'!'+record.positions.slice(1)},
    {...record,joints:record.joints.slice(1)},{...record,rotations:record.rotations.map(()=>0)},
    {...record,joints:record.joints.map(()=>NaN)},encodeWearer(lying),encodeWearer(moved(0)),encodeWearer(moved(1))])
    assert.throws(()=>readWearer(bad))
  assert.throws(()=>encodeWearer({...made,positions:[4,0,0]}),/range/)
})

test('a wearer goes with a skin only, and only on projectGarment',()=>{
  const item=createGarment('projectGarment',{geometry:geometry(record)})
  assert.deepEqual(Object.keys(item.geometry),['version','parts','wearer','skin'])
  assert.deepEqual(item.geometry.wearer,record)
  const {skin,...plain}=geometry(record)
  for(const version of [1,3])
    assert.throws(()=>createGarment('projectGarment',{geometry:{...plain,version}}),/takes a skin record/)
  assert.throws(()=>createGarment('projectGarment',{geometry:{...plain,version:2}}),/Version 2/)
  assert.throws(()=>createGarment('projectGarment',{geometry:geometry({version:1})}),/wearer/i)
  assert.throws(()=>createGarment('projectProp',{geometry:{...geometry(record),anchor:'pelvis'}}),/one projectGarment part/)
})

test('a character which cannot match the wearer is named',()=>{
  assert.equal(wearerProblem(body,record,8),'')
  assert.match(wearerProblem(body,record,9),/vertex count/)
  assert.match(wearerProblem({jointNames:['pelvis']},record,8),/skeleton/)
})

test('a garment with a wearer cannot leave the project, one with a skin alone can',()=>{
  const worn=createGarment('projectGarment',{geometry:geometry(record)})
  assert.throws(()=>checkPortable([createGarment('boots'),worn]),/shape of its wearer/)
  assert.doesNotThrow(()=>checkPortable([createGarment('boots'),createGarment('projectGarment',{geometry:geometry()})]))
})

// A character of eight vertices which a garment may or may not fit.
const worn=(root,items,vertices=8)=>({runtime:{root},s:{wardrobe:{items}},model:{positions:new Float32Array(3*vertices)}})
const covering=(wearer,extra={})=>{
  const g=geometry(wearer)
  g.skin.hidden={count:8,bits:base64(Uint8Array.of(255))}
  return createGarment('projectGarment',{geometry:g,...extra})
}

test('a mismatched character gets the reason, leaves the layer out and hides no skin',()=>{
  const item=covering(record)
  const root={jointNames:['pelvis','head']}
  const drawn=ctx=>underLayer({},supportedGarments(ctx)).hiddenSkin
  assert.equal(garmentSupport(root,worn(root,[item]).model,item).status,'available')
  assert.deepEqual(drawn(worn(root,[item])),[item.geometry.skin.hidden])
  for(const [other,vertices,reason] of [[root,9,/vertex count/],[{jointNames:['pelvis','neck','head']},8,/skeleton/]]){
    const ctx=worn(other,[item],vertices)
    const support=garmentSupport(other,ctx.model,item)
    assert.equal(support.status,'unsupported')
    assert.match(support.reason,reason)
    assert.equal(drawn(ctx),undefined)
    assert.deepEqual(ctx.s.wardrobe.items,[item])
  }
  // The same garment on the matching character again.
  assert.equal(garmentSupport(root,worn(root,[item]).model,item).status,'available')
  // A skin without a wearer needs its joints only, and reads no vertices.
  const loose=covering()
  assert.equal(garmentSupport(root,{},loose).status,'available')
  const lacking={jointNames:['head']}
  assert.match(garmentSupport(lacking,{},loose).reason,/no pelvis joint/)
  assert.equal(drawn(worn(lacking,[loose])),undefined)
})

test('only opaque and visible cloth hides the skin, and only on a matching vertex count',()=>{
  const item=covering()
  const flags=change=>{
    const copy=structuredClone(item)
    change(copy)
    return underLayer({},[copy]).hiddenSkin
  }
  assert.equal(flags(()=>{}).length,1)
  assert.equal(flags(i=>{i.visible=false}),undefined)
  assert.equal(flags(i=>{i.regions.cloth.material.opacity=.9}),undefined)
  assert.equal(flags(i=>{i.regions.cloth.material.opacityMap='data:image/png;base64,AAAB'}),undefined)
  // These let light pass at any opacity.
  for(const shader of ['hosiery','silk','lace'])
    assert.equal(flags(i=>{i.regions.cloth.material.shader=shader}),undefined,shader)
  assert.equal(flags(i=>{i.regions.cloth.material.shader='satin'}).length,1)
  const look=underLayer({},[item])
  assert.equal(underLayer(look,[]).hiddenSkin,undefined)
  assert.equal(underLayer({...look,clothing:false},[item]).hiddenSkin,undefined)
  // Made for 8 vertices: a body with another count draws all of its skin.
  const mesh={geometry:new BufferGeometry()}
  mesh.geometry.setIndex(new BufferAttribute(Uint32Array.of(0,1,2),1))
  const full=mesh.geometry.index,skin=hiddenSkin(mesh,0)
  const used=vertices=>{
    skin.set(look.hiddenSkin,vertices)
    mesh.onBeforeRender(null,null,null,mesh.geometry,{})
    const index=mesh.geometry.index
    mesh.onAfterRender()
    return index
  }
  assert.notEqual(used(8),full)
  assert.equal(used(9),full)
})

test('Pull and Pin are not offered for a garment with its own skin',()=>{
  const skinned=createGarment('projectGarment',{geometry:geometry()})
  const plain=createGarment('projectGarment',{geometry:{version:1,parts:geometry().parts}})
  for(const tool of ['pull','pin']){
    assert.equal(supportsTool(skinned,tool,'cloth'),false,tool)
    assert.equal(supportsTool(plain,tool,'cloth'),true,tool)
  }
  assert.equal(supportsTool(skinned,'select','cloth'),true)
})

test('saving, reopening, duplicating and undo keep the record',()=>{
  const wardrobe=createWardrobe()
  const item=addGarment(wardrobe,'projectGarment',{geometry:geometry(record),baseCoverage:'both'})
  const undo=structuredClone(wardrobe)
  assert.deepEqual(normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(wardrobe)))),wardrobe)
  assert.deepEqual(duplicateGarment(wardrobe,item.id).geometry,item.geometry)
  assert.deepEqual(normalizeWardrobe(packWardrobe(undo)).items[0].geometry,item.geometry)
})
