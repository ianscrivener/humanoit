// Garment maps kept in the asset store, and the look of the author. Synthetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {registerHooks} from 'node:module'
import {strFromU8,unzipSync,zipSync} from 'fflate'
import * as T from 'three'

// Stand in for the data of the private character pack.
const stubs={
  '/src/epic/tables.js':'export default {textiles:[]}',
  '/src/posing/solver-data.js':'export const drivers=[],twists=[],count=0,rows=0,columns=0,basis=[],packed=[],predictor=[]',
  '/src/posing/index.js':'export const createPoser=()=>()=>{throw Error("No poser")},createBindCleanup=()=>{},loadPoseSkin=()=>{}'
}
registerHooks({load(url,context,next){
  if(url.endsWith('.css'))return {format:'module',shortCircuit:true,source:''}
  const stub=Object.keys(stubs).find(end=>url.endsWith(end))
  if(stub)return {format:'module',shortCircuit:true,source:stubs[stub]}
  return next(url,context)
}})

// Just enough of IndexedDB to keep the assets.
const rows=new Map()
globalThis.indexedDB={open(){
  const db={transaction(){
    const tx={objectStore:()=>({
      get:key=>({result:rows.get(key)}),
      put:(value,key)=>{rows.set(key,new Uint8Array(value).slice());return {}}
    })}
    // A request which throws leaves no handlers: the caller has already failed.
    queueMicrotask(()=>tx.oncomplete?.())
    return tx
  }}
  const request={result:db}
  queueMicrotask(()=>request.onsuccess())
  return request
}}

const {project}=await import('../../src/app/models.js')
const {bundle,projectFiles,readProject}=await import('../../src/app/storage.js')
const {validate}=await import('../../src/platform/project-file.js')
const {createGarment,createWardrobe,normalizeWardrobe,packWardrobe,resetRegion,setBaseCoverage,setFabric}=
  await import('../../src/clothing/wardrobe.js')
const {createGarmentMaterial,garmentMapStatus,garmentUniforms,materialFields,readyGarmentMaps,shaderOptions,
  updateGarmentMaterial}=await import('../../src/clothing/shader.js')
const {installFabric}=await import('../../src/clothing/shader-glsl.js')
const {receiveSoftbox}=await import('../../src/studio/softbox.js')

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
// The header of a PNG, padded to the size and filled.
function png(width=4096,height=width,size=64,fill=0){
  const bytes=new Uint8Array(size).fill(fill)
  bytes.set([0x89,0x50,0x4e,0x47,13,10,26,10,0,0,0,13,73,72,68,82])
  const view=new DataView(bytes.buffer)
  view.setUint32(16,width);view.setUint32(20,height)
  return bytes
}
const maps=[png(4096),png(2048),png(1,1,24)]
const [color,normal,orm]=maps.map(hash)
const stored=(ids=[color,normal,orm])=>({colorMap:'asset:'+ids[0],normalMap:'asset:'+ids[1],
  roughnessMap:'asset:'+ids[2]+':orm',occlusionMap:'asset:'+ids[2]+':orm'})
function store(list=maps){
  rows.clear()
  for(const bytes of list)rows.set(hash(bytes),bytes)
}

const base64=array=>Buffer.from(array.buffer).toString('base64')
const geometry={version:3,parts:[{region:'cloth',positions:[0,1000,0,100,1000,0,0,1100,0],indices:[0,1,2]}],
  skin:{version:1,joints:['a'],bindJoints:[0,1,0],influences:1,indices:base64(new Uint16Array(3)),
    weights:base64(new Uint16Array(3).fill(65535))}}
const shirt=(extra={})=>createGarment('projectGarment',{id:'shirt',name:'Shirt',geometry,...extra})
const only=item=>({...createWardrobe(),items:[item],selected:item.id})
function state(ids){
  const item=shirt()
  Object.assign(item.regions.whole.material,stored(ids))
  const s=project('neutral')
  s.wardrobe=only(item)
  return s
}
const attachment=Uint8Array.of(1,2,3)
function attached(s){
  s.attachments={outer:{id:hash(attachment),name:'outer.obj'}}
  rows.set(hash(attachment),attachment)
  return s
}

test('the archive carries each stored map once and reading restores identical bytes',async()=>{
  store()
  const s=state()
  const archive=await bundle(s)
  const files=unzipSync(archive)
  assert.deepEqual(Object.keys(files).filter(name=>name.startsWith('assets/')),
    [color,normal,orm].map(id=>'assets/'+id))
  assert.equal(await validate(archive,hash),false)
  rows.clear()
  const restored=await readProject(archive)
  for(const bytes of maps)assert.deepEqual(rows.get(hash(bytes)),bytes)
  assert.deepEqual(restored.wardrobe.items[0].regions.whole.material,s.wardrobe.items[0].regions.whole.material)
})

test('a missing, altered or unfit map is refused and nothing is stored',async()=>{
  store()
  const files=unzipSync(await bundle(attached(state())))
  const refuse=async(entries,message)=>{
    const archive=zipSync(entries,{level:1})
    rows.clear()
    await assert.rejects(readProject(archive),message)
    assert.equal(rows.size,0)
    await assert.rejects(validate(archive,hash),/incomplete or invalid/)
  }
  const missing={...files}
  delete missing['assets/'+orm]
  await refuse(missing,/attachment is incomplete/)
  await refuse({...files,['assets/'+orm]:png(2048)},/attachment is incomplete/)
  // Correct hashes, unfit bytes.
  const holding=async list=>{
    const entries=await projectFiles(attached(state(list.map(hash))))
    for(const bytes of [...list,attachment])entries['assets/'+hash(bytes)]=bytes
    return entries
  }
  for(const bad of [new Uint8Array(64),png(16,16,24).slice(0,23),png(0,16),png(4097,16),png(16,4097)]){
    const list=[maps[0],maps[1],bad]
    await refuse(await holding(list),/PNG of 1 to 4096 pixels/)
    store(list)
    await assert.rejects(bundle(state(list.map(hash))),/PNG of 1 to 4096 pixels/)
  }
  await refuse(await holding([1,2,3].map(fill=>png(16,16,34e6,fill))),/under 100 MB/)
  rows.clear()
  await assert.rejects(bundle(state()),/Missing source file/)
})

test('taking only the references of a project leaves its garment maps alone',async()=>{
  store()
  const archive=zipSync(await projectFiles(state()))
  rows.clear()
  await readProject(archive,undefined,{referencesOnly:true})
  assert.equal(rows.size,0)
  await assert.rejects(readProject(archive),/attachment is incomplete/)
})

test('references need their slot, a skinned garment and at most 4 and 12 maps',()=>{
  const ref='asset:'+color
  const plain=createGarment('stocking')
  plain.regions.whole.material.colorMap=ref
  assert.throws(()=>packWardrobe(only(plain)),/own skin weights/)
  assert.throws(()=>normalizeWardrobe({version:2,items:[plain]}),/own skin weights/)

  const item=state().wardrobe.items[0]
  const read=()=>normalizeWardrobe(packWardrobe(only(item))).items[0].regions.whole.material
  for(const [key,value] of Object.entries(stored()))assert.equal(read()[key],value,key)
  const wrong={opacityMap:ref,colorMap:ref+':orm',roughnessMap:ref,normalMap:'asset:abc',
    occlusionMap:ref+':orm-srgb'}
  Object.assign(item.regions.whole.material,wrong)
  const cleaned=read()
  for(const key of Object.keys(wrong))assert.equal(cleaned[key],'',key)

  // Two maps in each region, or two there and the rest in the author.
  const id=n=>'asset:'+hash(Uint8Array.of(n))
  const filled=first=>{
    const g=shirt({id:'g'+first})
    Object.assign(g.regions.whole.material,{colorMap:id(first),normalMap:id(first+1)})
    g.author={material:{...g.regions.cloth.material,colorMap:id(first+2),normalMap:id(first+3)}}
    return g
  }
  const crowded=filled(0)
  assert.doesNotThrow(()=>normalizeWardrobe(packWardrobe(only(crowded))))
  crowded.regions.cloth.material.colorMap=id(4)
  assert.throws(()=>packWardrobe(only(crowded)),/up to 4/)
  assert.throws(()=>normalizeWardrobe({version:3,items:[crowded]}),/up to 4/)
  const items=[0,4,8,12].map(filled)
  assert.doesNotThrow(()=>packWardrobe({items:items.slice(0,3),selected:'g0'}))
  assert.throws(()=>packWardrobe({items,selected:'g0'}),/up to 12/)
  assert.throws(()=>normalizeWardrobe({version:3,items}),/up to 12/)
})

test('a stored map or an author needs version 3',()=>{
  const version=item=>packWardrobe(only(item)).version
  const mapped=shirt()
  mapped.regions.cloth.material.colorMap='asset:'+color
  assert.equal(version(mapped),3)
  const authored=shirt()
  authored.author={material:{...authored.regions.whole.material}}
  assert.equal(version(authored),3)
  authored.author.material.colorMap='asset:'+color
  assert.equal(version(authored),3)
  assert.equal(normalizeWardrobe(packWardrobe(only(authored))).items[0].author.material.colorMap,'asset:'+color)
  assert.equal(version(shirt()),1)
  assert.equal(version(createGarment('stocking',{damageProfile:'staged'})),2)
  assert.throws(()=>normalizeWardrobe({version:4,items:[]}),/unsupported wardrobe version/)
})

const authorMaterial=()=>({...shirt().regions.whole.material,color:'#781e28',roughness:.4,...stored()})
const authored=()=>normalizeWardrobe({version:3,items:[{...shirt(),baseCoverage:'top',
  regions:{whole:{material:authorMaterial()},cloth:{material:authorMaterial()}},
  author:{material:authorMaterial(),baseCoverage:'top'}}]}).items[0]

test('after a preset the maps of the author still travel, and Reset returns to the look',async()=>{
  store()
  const item=authored(),look=authorMaterial(),keys=Object.keys(item)
  assert.deepEqual(keys.slice(-4),['regions','geometry','author','baseCoverage'])
  setFabric(item,'whole','denim')
  assert.equal(item.regions.cloth.material.colorMap,'')
  const s=project('neutral')
  s.wardrobe=only(item)
  const archive=await bundle(s)
  assert.equal(await validate(archive,hash),false)
  rows.clear()
  const [reopened]=(await readProject(archive)).wardrobe.items
  for(const bytes of maps)assert.deepEqual(rows.get(hash(bytes)),bytes)
  assert.deepEqual(Object.keys(reopened),keys)

  resetRegion(reopened,'cloth')
  assert.deepEqual(reopened.regions.cloth.material,look)
  assert.equal(reopened.regions.whole.material.shader,'denim')
  setBaseCoverage(reopened,'none')
  resetRegion(reopened,'whole')
  for(const region of Object.values(reopened.regions))assert.deepEqual(region.material,look)
  assert.notEqual(reopened.regions.whole.material,reopened.regions.cloth.material)
  assert.notEqual(reopened.regions.whole.material,reopened.author.material)
  assert.equal(reopened.baseCoverage,'top')
  assert.deepEqual(Object.keys(reopened),keys)
  setBaseCoverage(reopened,'none')
  setBaseCoverage(reopened,'bottom')
  assert.deepEqual(Object.keys(reopened),keys)
})

test('an embedded image in the look of the author is dropped',()=>{
  const read=author=>normalizeWardrobe({version:3,items:[{...shirt(),author}]}).items[0].author
  const image='data:image/png;base64,AA=='
  const kept=read({material:{shader:'woven',colorMap:image,opacityMap:image,normalMap:'asset:'+normal},
    baseCoverage:'all'})
  assert.equal(kept.material.colorMap,'')
  assert.equal(kept.material.opacityMap,'')
  assert.equal(kept.material.normalMap,'asset:'+normal)
  assert.ok(!('baseCoverage' in kept))
  for(const bad of [undefined,null,[],{},{material:'woven'}])assert.equal(read(bad),undefined)
})

// What this wardrobe was written as before stored maps.
const embedded=side=>'data:image/png;base64,'+base64(png(side))
const written='{"version":1,"items":[{"id":"shirt","type":"projectGarment","name":"Shirt","visible":true,"side":"both",'+
  '"region":"whole","regions":{"whole":{"name":"Whole","fabric":"woven","material":{"shader":"woven","color":"#3c3230",'+
  '"opacity":1,"roughness":0.79,"metalness":0,"rotation":0,"normalStrength":1,"weaveTiling":12,'+
  '"weaveNormalStrength":0.845,"weaveContrast":0.09,"weaveNormalMap":"","tensionMode":true,"wrinkleStrength":9,'+
  '"tensionNormalBoost":1.5,"baseWrinkleMap":"","wrinkleMap":"","stripedHem":false,"stripeColor":"#e5e1d8",'+
  '"stripeOffset":5,"stripeWidth":8,"stripeGap":4,"mapScale":4,"colorMap":"@map:0","normalMap":"",'+
  '"roughnessMap":"@map:0","opacityMap":"","opacityCutout":false,"occlusionMap":""},"physical":{"weight":140,"warp":89,'+
  '"weft":82,"shear":40,"bend":28,"damping":26,"friction":44,"thickness":1.5,"selfCollision":true},"fit":{},'+
  '"contact":{"enabled":false,"width":25,"ratio":88,"stiffness":60,"depth":2.5,"bulge":35,"grip":68,"recovery":160},'+
  '"damage":{"enabled":false,"threshold":150,"rate":4}},"cloth":{"name":"Cloth","fabric":"woven",'+
  '"material":{"shader":"woven","color":"#3c3230","opacity":1,"roughness":0.39,"metalness":0,"rotation":0,'+
  '"normalStrength":1,"weaveTiling":12,"weaveNormalStrength":0.845,"weaveContrast":0.09,"weaveNormalMap":"",'+
  '"tensionMode":true,"wrinkleStrength":9,"tensionNormalBoost":1.5,"baseWrinkleMap":"","wrinkleMap":"",'+
  '"stripedHem":false,"stripeColor":"#e5e1d8","stripeOffset":5,"stripeWidth":8,"stripeGap":4,"mapScale":4,'+
  '"colorMap":"","normalMap":"@map:1","roughnessMap":"","opacityMap":"","opacityCutout":false,"occlusionMap":""},'+
  '"physical":{"weight":140,"warp":89,"weft":82,"shear":40,"bend":28,"damping":26,"friction":44,"thickness":1.5,'+
  '"selfCollision":true},"fit":{},"contact":{"enabled":false,"width":25,"ratio":88,"stiffness":60,"depth":2.5,'+
  '"bulge":35,"grip":68,"recovery":160},"damage":{"enabled":false,"threshold":150,"rate":4}}},"geometry":{"version":3,'+
  '"parts":[{"region":"cloth","positions":[0,1000,0,100,1000,0,0,1100,0],"indices":[0,1,2]}],"skin":{"version":1,'+
  '"joints":["a"],"bindJoints":[0,1,0],"influences":1,"indices":"AAAAAAAA","weights":"////////"}}}],"selected":"shirt",'+
  '"maps":["'+embedded(1)+'","'+embedded(2)+'"]}'

test('a wardrobe with embedded maps is written as before',async()=>{
  const item=shirt(),map=embedded(1)
  Object.assign(item.regions.whole.material,{colorMap:map,roughnessMap:map})
  item.regions.cloth.material.normalMap=embedded(2)
  assert.equal(JSON.stringify(packWardrobe(only(item))),written)
  assert.equal(JSON.stringify(packWardrobe(normalizeWardrobe(JSON.parse(written)))),written)
  rows.clear()
  const s=project('neutral')
  s.wardrobe=only(item)
  const files=await projectFiles(s)
  assert.equal(strFromU8(files['wardrobe.json']),written)
  assert.equal(await validate(zipSync(files),hash),false)
})

// Images stay pending until a test loads them.
function pendingImages(t){
  const images=[],saved=globalThis.Image
  globalThis.Image=class{constructor(){images.push(this)}}
  t.after(()=>{if(saved)globalThis.Image=saved;else delete globalThis.Image})
  return images
}
const options={type:'projectGarment',region:'whole'}
const make=material=>createGarmentMaterial({shader:'woven',...material},options)
const update=(target,material)=>updateGarmentMaterial(target,{shader:'woven',...material},options)
const tick=()=>new Promise(resolve=>setImmediate(resolve))
const requested=async image=>{while(!image.src)await tick()}
const load=(image,size=16)=>{image.naturalWidth=image.naturalHeight=size;image.onload()}
const meshOf=material=>({traverseVisible:visit=>visit({isMesh:true,material})})

test('embedded and stored maps load up to 4096 px with their colour space',async t=>{
  store()
  const images=pendingImages(t),revoked=t.mock.method(URL,'revokeObjectURL')
  for(const [size,loads,payload] of [[4096,true,'AA=='],[4097,false,'AQ==']]){
    const material=make({colorMap:'data:image/png;base64,'+payload})
    load(images.at(-1),size)
    assert.equal(garmentUniforms(material).g_colorMapSet.value,loads,String(size))
    material.dispose()
  }
  assert.equal(revoked.mock.callCount(),0)
  for(const [size,loads] of [[4096,true],[4097,false]]){
    const material=make({colorMap:'asset:'+color}),image=images.at(-1)
    await requested(image)
    const sent=await (await fetch(image.src)).blob()
    assert.equal(sent.type,'image/png')
    assert.deepEqual(new Uint8Array(await sent.arrayBuffer()),maps[0])
    load(image,size)
    assert.equal(revoked.mock.calls.at(-1).arguments[0],image.src)
    const u=garmentUniforms(material)
    assert.equal(u.g_colorMapSet.value,loads,String(size))
    const status=garmentMapStatus(material,'colorMap')
    assert.deepEqual([status.project,status.ready,status.failed],[true,loads,!loads])
    if(loads)assert.equal(u.g_colorMap.value.colorSpace,T.SRGBColorSpace)
    material.dispose()
  }
  const before=images.length
  const material=make(stored())
  assert.equal(images.length,before+3,'one image serves both ORM slots')
  for(const image of images.slice(before)){await requested(image);load(image,2048)}
  await readyGarmentMaps(meshOf(material))
  const u=garmentUniforms(material)
  assert.equal(u.g_roughnessMap.value,u.g_occlusionMap.value)
  assert.equal(u.g_roughnessMap.value.colorSpace,T.NoColorSpace)
  assert.equal(u.g_normalMap.value.colorSpace,T.NoColorSpace)
  assert.equal(u.g_colorMap.value.colorSpace,T.SRGBColorSpace)
  material.dispose()
})

test('a stored map without bytes fails and lets an export go on to its error',async t=>{
  rows.clear()
  const images=pendingImages(t),material=make({colorMap:'asset:'+color})
  await assert.rejects(readyGarmentMaps(meshOf(material)),/texture could not load/)
  assert.equal(images[0].src,undefined)
  assert.equal(garmentMapStatus(material,'colorMap').failed,true)
  assert.equal(garmentUniforms(material).g_colorMapSet.value,false)
  material.dispose()
})

test('a store which cannot be read fails the map instead of leaving it pending',async t=>{
  store()
  pendingImages(t)
  t.mock.method(rows,'get',()=>{throw Error('Store closed')})
  const material=make({colorMap:'asset:'+color})
  await assert.rejects(readyGarmentMaps(meshOf(material)),/texture could not load/)
  assert.equal(garmentMapStatus(material,'colorMap').failed,true)
  material.dispose()
})

test('a material disposed during loading asks for no image and binds nothing',async t=>{
  store()
  const images=pendingImages(t),early=make({colorMap:'asset:'+color})
  const u=garmentUniforms(early),waiting=readyGarmentMaps(meshOf(early))
  early.dispose()
  await assert.rejects(waiting,/texture could not load/)
  assert.equal(images[0].src,undefined)
  const late=make({colorMap:'asset:'+color}),v=garmentUniforms(late)
  assert.equal(images.length,2)
  await requested(images[1])
  late.dispose()
  load(images[1])
  assert.equal(u.g_colorMapSet.value,false)
  assert.equal(v.g_colorMapSet.value,false)
})

test('switching maps A, B, A binds the latest image and ignores the released ones',async t=>{
  store()
  const images=pendingImages(t),material=make({colorMap:'asset:'+color})
  await requested(images[0])
  update(material,{colorMap:'asset:'+normal})
  await requested(images[1])
  update(material,{colorMap:'asset:'+color})
  await requested(images[2])
  load(images[2])
  load(images[0])
  load(images[1])
  const u=garmentUniforms(material)
  assert.equal(u.g_colorMap.value.image,images[2])
  assert.equal(u.g_colorMapSet.value,true)
  assert.equal(garmentMapStatus(material,'colorMap','asset:'+color).matches,true)
  material.dispose()
})

const fields=new Map(shaderOptions.flatMap(([id])=>materialFields(id,2)).map(f=>[f.key,f]))
function fragment(compile){
  const shader={...T.ShaderLib.standard,uniforms:{}}
  compile(shader)
  return shader.fragmentShader
}
// The program of a garment as it was before packed ORM images.
const usual=fragment(shader=>{
  receiveSoftbox(shader)
  installFabric(shader,{},fields,shaderOptions)
})
const packed=usual.replace('texture2D(g_roughnessMap,mapUV).r','texture2D(g_roughnessMap,mapUV).g')

test('roughness and occlusion of an ORM image are replaced and cleared apart',async t=>{
  store()
  const images=pendingImages(t)
  const both={roughnessMap:'asset:'+orm+':orm',occlusionMap:'asset:'+orm+':orm'}
  const other='data:image/png;base64,AA=='
  const material=make(both),u=garmentUniforms(material)
  await requested(images[0])
  load(images[0])
  const text=()=>fragment(shader=>material.onBeforeCompile(shader))
  assert.notEqual(packed,usual)
  assert.ok(usual.includes('texture2D(g_occlusionMap,mapUV).r'))
  assert.equal(text(),packed)
  for(const roughnessMap of [other,'']){
    update(material,both)
    const version=material.version
    update(material,{...both,roughnessMap})
    assert.ok(material.version>version)
    assert.equal(text(),usual)
    assert.equal(u.g_occlusionMap.value.image,images[0])
  }
  for(const occlusionMap of [other,'']){
    update(material,{...both,occlusionMap})
    assert.equal(text(),packed)
    assert.equal(u.g_roughnessMap.value.image,images[0])
  }
  material.dispose()
  const ordinary=make({roughnessMap:other})
  assert.equal(fragment(shader=>ordinary.onBeforeCompile(shader)),usual)
  ordinary.dispose()
})

test('stored and embedded maps share the 512 MiB decoded budget across hidden layers, resets and edits',async()=>{
  const list=Array.from({length:7},(_,i)=>png(4096,4096,64,80+i))
  const ids=list.map(hash)
  const s=state(ids)
  const first=s.wardrobe.items[0],second=shirt({id:'second',visible:false})
  s.wardrobe.items.push(second)
  const ref=i=>'asset:'+ids[i]
  Object.assign(second.regions.whole.material,{colorMap:ref(3),normalMap:ref(4),roughnessMap:ref(6)+':orm',occlusionMap:ref(6)+':orm'})
  second.author={material:{...second.regions.whole.material,colorMap:ref(5)}}
  const files=await projectFiles(s)
  for(const bytes of list)files['assets/'+hash(bytes)]=bytes
  const archive=zipSync(files)
  rows.clear()
  await assert.rejects(readProject(archive),/decoded project budget/)
  assert.equal(rows.size,0)
  await assert.rejects(validate(archive,hash),/incomplete or invalid/)
  store(list)
  await assert.rejects(bundle(s),/decoded project budget/)
  delete second.author
  // Six 4K mip chains fit by eight bytes. Paired ORM slots share a texture.
  await bundle(s)
  first.regions.cloth.material.colorMap=embedded(4096)
  assert.throws(()=>packWardrobe(s.wardrobe),/decoded project budget/)
  first.regions.cloth.material.colorMap=ref(1)
  // The normal map now needs an additional sRGB resource.
  assert.throws(()=>packWardrobe(s.wardrobe),/decoded project budget/)
})

test('a browser restore checks the live budget before decoding another stored PNG',async t=>{
  const list=Array.from({length:7},(_,i)=>png(4096,4096,64,101+i))
  store(list)
  const images=pendingImages(t)
  const materials=list.map(bytes=>make({colorMap:'asset:'+hash(bytes)}))
  try{
    await tick()
    assert.equal(images.filter(image=>image.src).length,6)
    assert.equal(garmentMapStatus(materials[6],'colorMap').failed,true)
    assert.equal(images[6].src,undefined)
    for(const image of images.slice(0,6))load(image,4096)
    materials.shift().dispose()
    materials.pop().dispose()
    materials.push(make({colorMap:'asset:'+hash(list[6])}))
    await tick()
    assert.ok(images.at(-1).src)
    load(images.at(-1),4096)
    assert.equal(garmentMapStatus(materials.at(-1),'colorMap').ready,true)
  }finally{
    for(const material of materials)material.dispose()
  }
})
