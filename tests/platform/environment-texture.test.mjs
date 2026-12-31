import test from 'node:test'
import assert from 'node:assert/strict'
import {Scene,DataTexture,DataUtils,RGBAFormat,FloatType,HalfFloatType,LinearSRGBColorSpace} from 'three'
import {zipSync,strToU8} from 'fflate'
import {environmentTexture} from '../../src/studio/environment-texture.js'
import {sceneBackground} from '../../src/studio/scene-background.js'
import {projectArchiveBudget,projectInputLimit,limit} from '../../src/platform/project-file.js'
import {checkedBackgroundAsset,backgroundLimit,backgroundDimensions,lightingResolution} from '../../src/studio/background-settings.js'

function texture(width,type=FloatType){
  const data=type===FloatType?new Float32Array(width*width/2*4):new Uint16Array(width*width/2*4)
  const t=new DataTexture(data,width,width/2,RGBAFormat,type)
  t.colorSpace=LinearSRGBColorSpace;t.flipY=true
  return t
}

test('energy preserving linear HDR downsample retains subpixel bright emitters and orientation',()=>{
  const source=texture(2048)
  const x=101,y=301,offset=(y*2048+x)*4
  source.image.data[offset]=4096
  source.image.data[offset+1]=1024
  const reduced=environmentTexture(source,1024)
  const p=(Math.floor(y/2)*1024+Math.floor(x/2))*4
  const red=DataUtils.fromHalfFloat(reduced.image.data[p]),green=DataUtils.fromHalfFloat(reduced.image.data[p+1])
  const w=(Math.cos(Math.PI*y/1024)-Math.cos(Math.PI*(y+1)/1024))/
    (Math.cos(Math.PI*(y-1)/1024)-Math.cos(Math.PI*(y+1)/1024))/2
  assert.ok(Math.abs(red-4096*w)<1)
  assert.ok(Math.abs(green-red/4)<.3)
  assert.ok(red>1000)
  assert.equal(reduced.flipY,source.flipY)
  assert.equal(reduced.colorSpace,source.colorSpace)
  assert.equal(reduced.type,HalfFloatType)
  assert.equal(environmentTexture(source,8192),source)
  reduced.dispose();source.dispose()
})

test('non-integer scaling preserves a constant linear HDR signal',()=>{
  const source=texture(1536,HalfFloatType)
  source.image.data.fill(DataUtils.toHalfFloat(12))
  const reduced=environmentTexture(source,1024)
  for(const n of [0,4,300004,reduced.image.data.length-4])
    assert.equal(DataUtils.fromHalfFloat(reduced.image.data[n]),12)
  reduced.dispose();source.dispose()
})

test('cache reuses derived maps, keeps backdrop full resolution, and aliases a new calibrated file',async()=>{
  const scene=new Scene(),source=texture(4096,HalfFloatType)
  const resolutions=[],disposed=[]
  const manager=sceneBackground(scene,{capabilities:{maxTextureSize:16384}},{decode:async()=>({texture:source,width:4096,height:2048,bytes:source.image.data.byteLength}),
    reflections:{generate:async({source:original,width:resolution})=>{
      assert.equal(original,source);resolutions.push(resolution)
      // Small sentinel texture suffices for cache identity/disposal checks.
      const t=texture(4);t.addEventListener('dispose',()=>disposed.push(resolution));return {texture:t}
    },cancel(){},dispose(){}}})
  const asset={id:'1'.repeat(64),name:'original.hdr',format:'hdr',size:10,width:4096,height:2048}
  const settings={id:asset.id,mode:'panorama',brightness:100,lighting:true,lightingIntensity:100,rotation:0}
  await manager.prepare(asset,async()=>new Uint8Array(10),{lighting:true,resolution:1024})
  manager.apply(settings,1024)
  await new Promise(resolve=>setImmediate(resolve))
  const one=scene.environment
  assert.notEqual(one,source);assert.equal(scene.background,source)
  manager.apply(settings,2048)
  await new Promise(resolve=>setImmediate(resolve))
  const two=scene.environment
  manager.apply({...settings,brightness:50,rotation:30},1024)
  assert.equal(scene.environment,one);assert.equal(scene.environmentIntensity,.25)
  manager.apply({...settings,lighting:false},1024)
  assert.equal(scene.environment,null)
  const copy={...asset,id:'2'.repeat(64),name:'calibrated.hdr',size:100}
  manager.aliasCalibratedScene(asset.id,copy)
  await manager.prepare(copy,()=>{throw Error('pixel data should already be cached')})
  manager.apply({...settings,id:copy.id},2048)
  assert.equal(scene.environment,two);assert.equal(scene.background,source)
  assert.deepEqual(resolutions,[1024,2048])
  manager.dispose();assert.deepEqual(disposed.sort(),[1024,2048])
})

test('16K manifest is bounded; extra archive budget applies only to exact panorama attachment',()=>{
  const id='1'.repeat(64)
  assert.equal(projectInputLimit('wide.humanoit'),limit+backgroundLimit)
  assert.equal(projectInputLimit('wide.glb'),limit)
  assert.equal(projectInputLimit('wide.json'),limit)
  const scene={id,name:'wide.hdr',format:'hdr',size:400*1024*1024,width:16384,height:8192}
  assert.equal(checkedBackgroundAsset(scene).width,16384)
  assert.throws(()=>checkedBackgroundAsset({...scene,size:backgroundLimit+1}),/attachment/)
  assert.throws(()=>backgroundDimensions(16384,8192,'hdr',8192),/8192/)
  assert.equal(lightingResolution(undefined),1024);assert.equal(lightingResolution(777),1024)
  const budget=projectArchiveBudget(zipSync({'project.json':strToU8(JSON.stringify({preset:'neutral',attachments:{sceneBackground:scene}}))}))
  budget({name:'assets/'+id,originalSize:scene.size})
  budget({name:'assets/'+'2'.repeat(64),originalSize:349e6})
  assert.throws(()=>budget({name:'assets/'+'3'.repeat(64),originalSize:2e6}),/budget/)
  assert.throws(()=>budget({name:'assets/'+id,originalSize:scene.size+1}),/size/)
  assert.throws(()=>budget({name:'assets/'+id,originalSize:scene.size}),/Duplicate/)
  const ordinary=projectArchiveBudget(zipSync({'project.json':strToU8('{"preset":"neutral"}')}))
  assert.throws(()=>ordinary({name:'assets/'+id,originalSize:limit+100e6}),/budget/)
})

test('derived lighting survives eviction and redecoding of a large backdrop',async()=>{
  const scene=new Scene(),decoded=[],generated=[]
  const manager=sceneBackground(scene,{capabilities:{maxTextureSize:16384}},{
    decode:async()=>{const t=texture(4);decoded.push(t);return {texture:t,width:16384,height:8192,bytes:1024**3}},
    reflections:{generate:async()=>{const t=texture(4);generated.push(t);return {texture:t}},cancel(){},dispose(){}}})
  const asset=id=>({id:id.repeat(64),name:id+'.hdr',format:'hdr',size:1,width:16384,height:8192})
  const select=async id=>{const a=asset(id);await manager.prepare(a,async()=>new Uint8Array(1),{lighting:true,resolution:1024});manager.apply({id:a.id,mode:'panorama',lighting:true,brightness:100,lightingIntensity:100},1024);await new Promise(resolve=>setImmediate(resolve))}
  await select('a');const light=scene.environment
  await select('b');assert.equal(manager.has(asset('a').id),false)
  await select('a');assert.equal(scene.environment,light);assert.equal(decoded.length,3);assert.equal(generated.length,2)
  manager.dispose()
})
