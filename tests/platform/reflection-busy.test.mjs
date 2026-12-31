import test from 'node:test'
import assert from 'node:assert/strict'
import {Scene,DataTexture,RGBAFormat,HalfFloatType,CubeUVReflectionMapping} from 'three'
import {sceneBackground} from '../../src/studio/scene-background.js'
import {reflectionDimensions,reflectionKey,reflectionTexture,validReflection} from '../../src/studio/reflection-texture.js'
import {reflectionStatusLabel} from '../../src/app/reflection-status.js'

const id=c=>c.repeat(64)
const asset=c=>({id:id(c),name:c+'.hdr',format:'hdr',size:1,width:1024,height:512})
const settings=(c,extra={})=>({mode:'panorama',id:id(c),projection:'grounded',lighting:true,brightness:100,lightingIntensity:100,...extra})
const flush=()=>new Promise(resolve=>setImmediate(resolve))
const atlas=width=>{
  const size=reflectionDimensions(width)
  return reflectionTexture({...size,data:new Uint16Array(size.width*size.height*4)},width)
}
function fixture(reflectionStorage){
  const scene=new Scene(),canvas=new EventTarget(),jobs=[],status=[],ready=[]
  let cancelled=0
  const manager=sceneBackground(scene,{domElement:canvas,capabilities:{maxTextureSize:8192}},{
    decode:async()=>({texture:new DataTexture(new Uint16Array(1024*512*4),1024,512,RGBAFormat,HalfFloatType),width:1024,height:512,bytes:1024*512*8}),
    reflections:{generate(args){return new Promise((resolve,reject)=>jobs.push({...args,resolve,reject}))},
      cancel(){cancelled++},dispose(){}},
    ...(reflectionStorage&&{reflectionStorage}),
    onStatus:s=>status.push(s),onReady:()=>ready.push(scene.environment)
  })
  const select=async(c,extra={})=>{await manager.prepare(asset(c),async()=>new Uint8Array(1));manager.apply(settings(c,extra),1024);await flush()}
  return {scene,canvas,jobs,status,ready,manager,select,get cancelled(){return cancelled}}
}
test('nonmodal status labels describe the temporary studio view without an invented percent',()=>{
  assert.equal(reflectionStatusLabel({state:'ready'}),'')
  assert.match(reflectionStatusLabel({state:'pending',width:1024}),/1K lighting.*Studio preview/)
  assert.match(reflectionStatusLabel({state:'failed',width:1024}),/Studio lighting active/)
})
test('cold scene applies backdrop immediately, keeps latest settings, then switches to finished CubeUV without another edit',async t=>{
  const f=fixture();t.after(()=>f.manager.dispose())
  await f.select('a')
  assert.equal(f.scene.environment,null)
  assert.equal(f.manager.pending,true)
  assert.ok(f.scene.children.some(c=>c.visible&&c.name==='Grounded panorama'))
  assert.equal(f.jobs.length,1)
  f.manager.apply(settings('a',{brightness:50,lightingIntensity:200,rotation:42}),1024)
  assert.equal(f.jobs.length,1)
  const texture=atlas(1024)
  f.jobs[0].resolve({texture,cache:'generated',timings:{filterSubmissionMs:5}})
  await flush()
  assert.equal(f.scene.environment,texture)
  assert.equal(texture.mapping,CubeUVReflectionMapping)
  assert.equal(f.scene.environmentIntensity,.5)
  assert.equal(f.scene.environmentRotation.y,42*Math.PI/180)
  assert.equal(f.manager.pending,false)
  assert.equal(f.ready.length,1)
  f.manager.apply(settings('a',{lighting:false}),1024)
  assert.equal(f.scene.environment,null)
  f.manager.apply(settings('a'),1024)
  assert.equal(f.scene.environment,texture)
  assert.equal(f.jobs.length,1)
  const alias={...asset('a'),id:id('c'),name:'calibrated.hdr'}
  f.manager.aliasCalibratedScene(id('a'),alias)
  f.manager.apply(settings('c'),1024)
  assert.equal(f.scene.environment,texture)
})
test('stale background jobs cannot replace the active scene; failed jobs remain studio until explicitly retried',async t=>{
  const f=fixture();t.after(()=>f.manager.dispose())
  await f.select('a');await f.select('b')
  assert.equal(f.cancelled,1)
  const stale=atlas(1024);let disposed=false;stale.addEventListener('dispose',()=>disposed=true)
  f.jobs[0].resolve({texture:stale});await flush()
  assert.equal(disposed,true);assert.equal(f.scene.environment,null)
  f.jobs[1].reject(Error('synthetic WebGL failure'));await flush()
  assert.equal(f.manager.status().state,'failed')
  f.manager.apply(settings('b',{brightness:50}),1024);await flush()
  assert.equal(f.jobs.length,2,'ordinary slider changes must not retry failed jobs')
  f.manager.apply(settings('b',{lighting:false}),1024)
  f.manager.apply(settings('b'),1024);await flush()
  assert.equal(f.jobs.length,3)
  f.canvas.dispatchEvent(new Event('webglcontextlost'))
  const afterLoss=atlas(1024);f.jobs[2].resolve({texture:afterLoss});await flush()
  assert.equal(f.scene.environment,null)
})
test('reflection atlas geometry and versioned cache key are validated',()=>{
  assert.deepEqual(reflectionDimensions(1024),{width:768,height:1024})
  assert.deepEqual(reflectionDimensions(8192),{width:6144,height:8192})
  assert.equal(validReflection({width:768,height:1024,data:new Uint16Array(4)},1024),false)
  assert.notEqual(reflectionKey(id('a'),8192,1024),reflectionKey(id('a'),4096,1024))
  assert.notEqual(reflectionKey(id('a'),8192,1024),reflectionKey(id('a'),8192,2048))
})

test('clear evicts both caches without blanking the active atlas or altering backdrop; next lighting request is cold',async t=>{
  let clears=0
  const f=fixture({usage:async()=>({bytes:0,limit:512*1024**2}),clear:async()=>{clears++}})
  t.after(()=>f.manager.dispose())
  const events=[],unwatch=f.manager.watchReflectionCache(s=>events.push(s))
  await f.select('a')
  await assert.rejects(f.manager.clearReflections(),/Wait for reflection generation/)
  const a=atlas(1024);let aDisposed=0;a.addEventListener('dispose',()=>aDisposed++)
  f.jobs[0].resolve({texture:a});await flush()
  await f.select('b')
  const b=atlas(1024);let bDisposed=0;b.addEventListener('dispose',()=>bDisposed++)
  f.jobs[1].resolve({texture:b});await flush()
  const backdrop=f.scene.children.find(c=>c.name==='Grounded panorama')
  const previousData=backdrop.material.uniforms.panorama.value
  await f.manager.clearReflections()
  assert.equal(clears,1)
  assert.equal(aDisposed,1)
  assert.equal(bDisposed,0)
  assert.equal(f.scene.environment,b)
  assert.equal(backdrop.material.uniforms.panorama.value,previousData)
  assert.equal(events.at(-1).cached,0)
  f.manager.apply(settings('b',{brightness:50}),1024)
  assert.equal(f.jobs.length,2,'brightness edit must not refill the cache')
  assert.equal(f.scene.environment,b)
  assert.equal(f.scene.environmentIntensity,.25)
  await f.manager.clearReflections()
  assert.equal(bDisposed,0,'repeated clear must retain current atlas')
  f.manager.apply(settings('b',{lighting:false}),1024)
  assert.equal(f.scene.environment,null);assert.equal(bDisposed,1)
  f.manager.apply(settings('b'),1024);await flush()
  assert.equal(f.jobs.length,3,'switching back is a new cold request')
  assert.equal(f.scene.environment,null)
  unwatch();const before=events.length
  f.jobs[2].resolve({texture:atlas(1024)});await flush()
  assert.equal(events.length,before,'panel teardown removes the cache listener')
})
test('clear serializes storage deletion with new generation and handles failed deletion without disposing valid atlas',async t=>{
  let finish,fail=false
  const f=fixture({clear:()=>fail?Promise.reject(Error('storage denied')):new Promise(resolve=>{finish=resolve})})
  t.after(()=>f.manager.dispose())
  await f.select('a')
  const a=atlas(1024)
  f.jobs[0].resolve({texture:a});await flush()
  fail=true
  await assert.rejects(f.manager.clearReflections(),/storage denied/)
  assert.equal(f.scene.environment,a)
  assert.equal(f.manager.status().state,'ready')
  fail=false
  const clearing=f.manager.clearReflections()
  await assert.rejects(f.manager.clearReflections(),/Wait/)
  await f.select('b')
  assert.equal(f.jobs.length,1,'do not start generation during disk clear')
  finish();await clearing;await flush()
  assert.equal(f.jobs.length,2,'start only the newly requested map after disk clear')
})

test('the last studio rig stays on until an enabled panorama is ready and returns for photos',async t=>{
  const {makeLight,sceneRigLook}=await import('../../src/studio/rig-light.js')
  const {setSceneLightingMode}=await import('../../src/app/scene-light.js')
  const f=fixture(),rig=makeLight(f.scene)
  t.after(()=>{rig.dispose();f.manager.dispose()})
  const look={light:'softbox',keyPower:73,point1Power:2,exposure:-.5}
  const ctx={s:{look},edit(fn){fn(this.s)}}
  function lamps(){
    const visible=sceneRigLook(look,f.manager.status().state==='ready')
    rig.setMood(visible.light,visible)
    return [rig.hemi,rig.key,rig.fill,rig.edge,rig.back,...rig.points].map(l=>l.intensity)
  }
  const initial=lamps()
  assert.ok(initial.slice(0,6).every(v=>v>0))
  setSceneLightingMode(ctx,'Background')
  assert.deepEqual(lamps(),initial)
  look.sceneBackground=settings('a')
  await f.select('a')
  assert.deepEqual(lamps(),initial)
  f.jobs[0].resolve({texture:atlas(1024)})
  await flush()
  assert.ok(f.scene.environment)
  assert.ok(lamps().every(v=>v===0))
  look.sceneBackground.lighting=false
  f.manager.apply(look.sceneBackground)
  assert.deepEqual(lamps(),initial)
  look.sceneBackground=settings('a')
  f.manager.apply(look.sceneBackground)
  assert.ok(lamps().every(v=>v===0))
  look.sceneBackground={id:id('c'),mode:'image',lighting:false,brightness:100}
  await f.manager.prepare({...asset('c'),format:'jpg'},async()=>new Uint8Array(1))
  f.manager.apply(look.sceneBackground)
  assert.equal(f.scene.environment,null)
  assert.deepEqual(lamps(),initial)
  look.sceneBackground=settings('b')
  await f.select('b')
  f.jobs[1].reject(Error('synthetic map failure'))
  await flush()
  assert.equal(f.manager.status().state,'failed')
  assert.deepEqual(lamps(),initial)
  assert.equal(look.light,'none')
  assert.equal(look.sceneRigPreset,'softbox')
  assert.equal(look.keyPower,73)
  assert.equal(sceneRigLook({light:'none',sceneRigPreset:'invalid'},false).light,'nocturne')
})
