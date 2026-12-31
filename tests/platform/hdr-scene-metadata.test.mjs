import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {decodeBackground} from '../../src/studio/background-texture.js'
import {embedHdrScene,readEmbeddedHdrScene,embeddedCalibration} from '../../src/studio/hdr-scene-metadata.js'
import {checkedBackground,checkedCalibration,readBackground} from '../../src/studio/background-settings.js'
import {importBackground,exportCalibratedHdr,readCalibration,saveCalibration,setBackground,restoreBackground,saveSceneToLibrary,readSceneDefaults,listBackgrounds} from '../../src/app/background-library.js'
import {registerHooks} from 'node:module'
import {setSceneLightingMode} from '../../src/app/scene-light.js'

const mockTables=()=>registerHooks({load(url,context,next){
    if(url.endsWith('/src/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default {}'}
    if(url.endsWith('/src/posing/solver-data.js'))return {format:'module',shortCircuit:true,
      source:'export const drivers=[],twists={},count=0,rows=[],columns=[],basis=[],packed=null,predictor=null'}
    return next(url,context)
  }})
const encoder=new TextEncoder()
const fixture=(nl='\n')=>new Uint8Array([...encoder.encode(['#?RADIANCE','# Preserve this comment','FORMAT=32-bit_rle_rgbe','EXPOSURE=1.3','','-Y 2 +X 4',''].join(nl)),
  ...Array.from({length:8},(_,i)=>[128+i,64,32,129]).flat()])
const hash=raw=>createHash('sha256').update(raw).digest('hex')
const asset=raw=>({id:hash(raw),name:'road.hdr',format:'hdr',size:raw.length,width:4,height:2})
const defaults=a=>checkedCalibration({version:3,id:a.id,fov:75,settings:checkedBackground({id:a.id,mode:'panorama',projection:'grounded',
  lighting:true,brightness:65,lightingIntensity:95,groundShadowStrength:25,placementXMeters:1.2,placementYMeters:-.3,pitch:5,roll:-3},a),
  metadata:{title:'Rural road 🌄',description:'Road with surrounding grass',author:'Tést',license:'CC0-1.0',tags:['road','day']}},a)
test('Radiance metadata stays in header comments, preserves exact RGBE bytes and other fields',async()=>{
  for(const nl of ['\n','\r\n']){
    const raw=fixture(nl),a=asset(raw),record=defaults(a)
    assert.equal(readEmbeddedHdrScene(raw),null)
    const output=embedHdrScene(raw,a,record),b=asset(output)
    assert.notEqual(a.id,b.id)
    const parsed=readEmbeddedHdrScene(output)
    assert.equal(Object.hasOwn(parsed.settings,'id'),false)
    assert.deepEqual(embeddedCalibration(parsed,b),{...record,id:b.id,settings:{...record.settings,id:b.id}})
    assert.deepEqual(output.slice(-32),raw.slice(-32))
    const text=new TextDecoder().decode(output.subarray(0,output.length-32))
    assert.ok(text.includes('# Preserve this comment'+nl)&&text.includes('EXPOSURE=1.3'+nl))
    assert.ok(text.split(nl).every(line=>line.length<128))
    const original=await decodeBackground(raw,'hdr',4096),encoded=await decodeBackground(output,'hdr',4096)
    assert.deepEqual(original.texture.image.data,encoded.texture.image.data)
    original.texture.dispose();encoded.texture.dispose()
    // Re-export with the same settings is byte-identical. Changing metadata
    // replaces its block, not accumulating multiple copies.
    assert.deepEqual(embedHdrScene(output,b,embeddedCalibration(parsed,b)),output)
    const changed=embedHdrScene(output,b,{...embeddedCalibration(parsed,b),fov:50,metadata:{title:'Changed'}})
    assert.equal(readEmbeddedHdrScene(changed).fov,50)
    assert.deepEqual(changed.slice(-32),raw.slice(-32))
  }
})
test('reject malformed, duplicated or unbounded embedded metadata and retire legacy blur',()=>{
  const raw=fixture(),a=asset(raw),record=defaults(a)
  assert.equal(checkedBackground({...record.settings,blur:50},a).blur,0)
  assert.equal(checkedCalibration({...record,settings:{...record.settings,blur:50}},a).settings.blur,0)
  assert.throws(()=>embedHdrScene(raw,a,{...record,fov:181}),/field of view/)
  assert.throws(()=>embedHdrScene(raw,a,{...record,metadata:{title:'a'.repeat(145)}}),/metadata/)
  const withLines=lines=>new Uint8Array([...encoder.encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n'+lines+'\n\n-Y 2 +X 4\n'),...raw.slice(-32)])
  assert.throws(()=>readEmbeddedHdrScene(withLines('# HUMANOIT_SCENE_BEGIN\n# HUMANOIT_SCENE_DATA !\n# HUMANOIT_SCENE_END')),/metadata/)
  assert.throws(()=>readEmbeddedHdrScene(withLines('# HUMANOIT_SCENE_BEGIN\n# HUMANOIT_SCENE_DATA YQ==')),/metadata/)
  assert.throws(()=>readEmbeddedHdrScene(withLines('# HUMANOIT_SCENE_BEGIN\n# HUMANOIT_SCENE_DATA YQ==\n# HUMANOIT_SCENE_END\n# HUMANOIT_SCENE_BEGIN')),/metadata/)
  assert.throws(()=>readEmbeddedHdrScene(withLines('# HUMANOIT_SCENE_BEGIN\n'+Array(240).fill('# HUMANOIT_SCENE_DATA '+'A'.repeat(96)).join('\n')+'\n# HUMANOIT_SCENE_END')),/metadata/)
})
// Minimal async IndexedDB adapter for the real import/export, bundle and
// project reopen paths, not an alternative project serializer.
function memoryLibrary(t){
  const rows=new Map()
  globalThis.IDBKeyRange={bound:(lower,upper)=>({lower,upper})}
  globalThis.indexedDB={open(){
    const req={result:{transaction(_tables,mode){
      const store={
        get:key=>({result:structuredClone(rows.get(key))}),
        getAll:range=>({result:[...rows].filter(([k])=>k>=range.lower&&k<=range.upper).map(([,v])=>structuredClone(v))}),
        put(value,key){assert.equal(mode,'readwrite');rows.set(key,structuredClone(value));return {result:key}}
      }
      const tx={objectStore:()=>store}
      queueMicrotask(()=>tx.oncomplete())
      return tx
    }}}
    queueMicrotask(()=>req.onsuccess())
    return req
  }}
  t.after(()=>{delete globalThis.indexedDB;delete globalThis.IDBKeyRange})
  return rows
}
test('standalone HDR seeds scene, project bundle overrides defaults on reopen, exported copy uses current project values',async t=>{
  // These tests exercise the ordinary serializer with a synthetic project,
  // not any proprietary character data or corrective tables.
  const hooks=mockTables()
  t.after(()=>hooks.deregister())
  const {project}=await import('../../src/app/models.js')
  const {bundle,readProject,getAsset,normalizeProject}=await import('../../src/app/storage.js')
  const rows=memoryLibrary(t)
  const raw=fixture(),a=asset(raw),record=defaults(a),calibrated=embedHdrScene(raw,a,record)
  const fresh=await importBackground(new File([calibrated],'road.hdr'),4096)
  const saved=await readCalibration(fresh)
  assert.equal(saved.settings.brightness,65);assert.equal(saved.fov,75)
  const lenses=[],state=project('asian')
  // A project without media retains its original built-in backgrounds; None
  // is an optional rig preset, not a destructive rewrite of lamp values.
  Object.assign(state.look,{light:'none',sceneRigPreset:'softbox',keyPower:143,fillPower:57,point1Power:3,keySpot:true})
  const plain=await readProject(await bundle(state))
  assert.equal(readBackground(plain).mode,'preset')
  for(const key of ['light','sceneRigPreset','keyPower','fillPower','point1Power','keySpot'])assert.equal(plain.look[key],state.look[key])
  state.camera={fov:55,near:1,far:0,ortho:false,speed:1}
  state.globalScale=2
  state.look.environmentResolution=4096
  const ctx={s:state,stage:{camera:{aspect:1},setOptics:c=>lenses.push(c.fov),background:{prepare:async(a,read)=>assert.equal(hash(await read(a.id)),a.id)}},edit(fn){fn(this.s)}}
  await setBackground(ctx,{mode:'panorama',id:fresh.id})
  assert.equal(state.look.sceneBackground.brightness,65);assert.equal(state.camera.fov,75);assert.deepEqual(lenses,[75])
  // Artist adjusts the actual project; neither embedded nor local defaults
  // are rewritten on normal edits or project save.
  state.look.sceneBackground.brightness=112
  state.look.sceneBackground.pitch=-8
  state.camera.fov=45
  await setBackground(ctx,{mode:'panorama',id:fresh.id,rotation:12})
  assert.equal(state.look.sceneBackground.brightness,112);assert.equal(state.camera.fov,45)
  const archive=await bundle(state)
  const originalBytes=await getAsset(fresh.id)
  assert.deepEqual(originalBytes,calibrated)
  rows.clear() // fresh machine/library, no local metadata index
  ctx.s=await readProject(archive)
  await restoreBackground(ctx)
  assert.equal(ctx.s.look.sceneBackground.brightness,112)
  assert.equal(ctx.s.look.sceneBackground.pitch,-8)
  assert.equal(ctx.s.look.light,'none');assert.equal(ctx.s.look.keyPower,143)
  assert.equal(ctx.s.look.sceneRigPreset,'softbox')
  const switchCtx={...ctx,s:structuredClone(ctx.s)}
  setSceneLightingMode(switchCtx,'Light rig')
  assert.equal(switchCtx.s.look.light,'softbox')
  assert.equal(switchCtx.s.look.sceneBackground.lighting,false)
  assert.equal(switchCtx.s.look.sceneBackground.brightness,112)
  assert.equal(switchCtx.s.look.keyPower,143)
  const invalid=structuredClone(ctx.s)
  invalid.look.sceneRigPreset='none'
  assert.equal(normalizeProject(invalid).look.sceneRigPreset,undefined)
  assert.equal(ctx.s.camera.fov,45)
  assert.equal(ctx.s.globalScale,2)
  assert.equal(ctx.s.look.environmentResolution,4096)
  // Upstream paint slots and validation must coexist with panorama assets.
  const mixed=structuredClone(ctx.s)
  mixed.attachments.mapFaceChroma={id:'c'.repeat(64),width:32,height:32,chart:'petite-v1'}
  const normalized=normalizeProject(mixed)
  assert.deepEqual(normalized.attachments.mapFaceChroma,mixed.attachments.mapFaceChroma)
  assert.deepEqual(normalized.attachments.sceneBackground,mixed.attachments.sceneBackground)
  mixed.attachments.mapFaceChroma.width=31
  assert.throws(()=>normalizeProject(mixed),/face chroma PNG/)
  // Only the scene background attachment's validated byte count may
  // exceed the ordinary project numeric budget.
  const large=structuredClone(ctx.s)
  large.attachments.sceneBackground.size=32*1024*1024
  assert.equal(normalizeProject(large).attachments.sceneBackground.size,32*1024*1024)
  large.attachments.sceneBackground.size=576*1024*1024+1
  assert.throws(()=>normalizeProject(large),/attachment/)
  large.attachments.sceneBackground.size=32*1024*1024
  large.unrelated=32*1024*1024
  assert.throws(()=>normalizeProject(large),/Invalid project value/)
  assert.equal((await readCalibration(fresh)).fov,75)
  assert.deepEqual(await getAsset(fresh.id),originalBytes)
  const exported=await exportCalibratedHdr(ctx)
  assert.equal(exported.name,'road.calibrated.hdr')
  assert.equal(readEmbeddedHdrScene(exported.bytes).settings.brightness,112)
  assert.equal(readEmbeddedHdrScene(exported.bytes).fov,45)
  assert.equal(readEmbeddedHdrScene(exported.bytes).metadata.title,record.metadata.title)
  assert.deepEqual(await getAsset(fresh.id),originalBytes)
  // Explicitly saving local defaults takes precedence over embedded defaults,
  // but never rewrites the HDR or an already saved project archive.
  await saveCalibration(ctx,{metadata:{title:'Local title'}})
  await setBackground(ctx,{mode:'panorama',id:fresh.id,useCalibration:true})
  assert.equal((await readCalibration(fresh)).metadata.title,'Local title')
  assert.equal(readEmbeddedHdrScene(await getAsset(fresh.id)).metadata.title,record.metadata.title)
  assert.equal(readBackground(await readProject(archive)).brightness,112)
  const priorId=ctx.s.attachments.sceneBackground.id
  const libraryScene=await saveSceneToLibrary(ctx,'Road at sunset')
  assert.equal(libraryScene.asset.name,'Road at sunset.hdr')
  assert.notEqual(libraryScene.asset.id,priorId)
  assert.equal(ctx.s.attachments.sceneBackground.id,priorId)
  assert.deepEqual(await getAsset(priorId),originalBytes)
  assert.deepEqual(libraryScene.bytes.slice(-32),originalBytes.slice(-32))
  const embedded=readEmbeddedHdrScene(libraryScene.bytes)
  assert.equal(embedded.version,1);assert.equal(embedded.metadata.title,'Road at sunset')
  assert.equal(embedded.settings.brightness,112)
  assert.equal(embedded.fov,45)
  assert.equal(embedded.settings.environmentResolution,undefined)
  assert.ok((await listBackgrounds()).some(row=>row.id===libraryScene.asset.id))
  await setBackground(ctx,{mode:'panorama',id:libraryScene.asset.id},{calibration:readSceneDefaults})
  ctx.s.look.sceneBackground.brightness=155
  ctx.s.camera.fov=65
  ctx.s.look.environmentResolution=2048
  await setBackground(ctx,{mode:'panorama',id:libraryScene.asset.id,useCalibration:true},{calibration:readSceneDefaults})
  assert.equal(ctx.s.look.sceneBackground.brightness,112)
  assert.equal(ctx.s.camera.fov,45)
  assert.equal(ctx.s.look.environmentResolution,2048)
  // Reset should favor embedded defaults even if an older local override exists.
  assert.equal((await readSceneDefaults(fresh)).metadata.title,record.metadata.title)
})

test('Style reset restores the saved scene and its attachment together; standalone DNA falls back to the rig',async t=>{
  const hooks=mockTables()
  t.after(()=>hooks.deregister())
  const {normalizeProject}=await import('../../src/app/storage.js')
  const {restoreTab}=await import('../../src/app/reset.js')
  const {metadata,restore}=await import('../../src/dna/state.js')
  const make=file=>{
    const s=normalizeProject({engine:'epic',preset:'neutral'})
    if(file){
      s.attachments.sceneBackground=file
      Object.assign(s.look,{light:'none',sceneRigPreset:'softbox',sceneBackground:defaults(file).settings})
    }
    return s
  }
  const plain=make(),one=make(asset(fixture())),two=make(asset(fixture('\r\n')))
  for(const [current,saved] of [[plain,one],[one,plain],[one,two]]){
    const result=restoreTab(structuredClone(current),saved,'Style','Scene')
    assert.deepEqual(readBackground(normalizeProject(result)),readBackground(saved))
  }
  const body={fitter:{fitter:{D:1}},poses:{[one.pose]:{}},presets:{},jointNames:[],contours:[]}
  const layers={defn:Uint8Array.of(1),geom:Uint8Array.of(2),bhvr:Uint8Array.of(3)}
  const input=new Map(Object.entries(layers).map(([id,payload])=>[id,{payload}]))
  const meta=await metadata(body,{rest:{x:[1]}},one,layers)
  const state=normalizeProject((await restore(body,{meta},input)).state)
  assert.equal(readBackground(state).mode,'preset')
  assert.equal(state.look.light,'softbox')
  assert.equal(readBackground(one).mode,'panorama')
})
