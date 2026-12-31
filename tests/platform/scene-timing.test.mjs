import test from 'node:test'
import assert from 'node:assert/strict'
import {Scene,DataTexture,RGBAFormat,HalfFloatType} from 'three'
import {sceneAction,sceneSpan,traceSpan,traceNote,sceneTrace,sceneTiming,sceneTimingFailure,renderSceneCounters} from '../../src/studio/scene-timing.js'
import {sceneBackground} from '../../src/studio/scene-background.js'
import {setBackground} from '../../src/app/background-library.js'
import {setSceneLightingMode} from '../../src/app/scene-light.js'

function reports(){return JSON.parse(sceneTiming.report()).actions}
function phases(report){return report.phases.map(row=>row.label)}
function enable(t){
  sceneTiming.clear();sceneTiming.enable()
  t.after(()=>{sceneTiming.disable();sceneTiming.clear()})
}
test('disabled diagnostics return the original value/promise and collect nothing',async()=>{
  sceneTiming.disable();sceneTiming.clear()
  const p=Promise.resolve(7)
  assert.equal(sceneAction('Disabled',{},trace=>{assert.equal(trace,null);return p}),p)
  assert.equal(await p,7)
  assert.deepEqual(reports(),[])
})
test('nested phases, counters, asynchronous isolation, and error status',async t=>{
  enable(t)
  let release
  const a=sceneAction('First',{},async trace=>{
    await traceSpan(trace,'Read A',()=>new Promise(r=>{release=r}))
    assert.equal(sceneTrace(),null)
    return traceSpan(trace,'A commit',()=>sceneSpan('A render',()=>renderSceneCounters(
      {info:{memory:{textures:2,geometries:3},programs:[{}]}},()=>42)))
  })
  assert.equal(sceneTrace(),null)
  sceneAction('Second',{},trace=>traceSpan(trace,'B only',()=>traceNote(trace,'B cached',{cache:'hit'})))
  release()
  assert.equal(await a,42)
  const [b,first]=reports()
  assert.equal(b.action,'Second')
  assert.deepEqual(phases(b),['B only','B cached'])
  assert.equal(first.action,'First')
  assert.deepEqual(phases(first),['Read A','A commit','A render','render CPU submission (first draw)','renderer counters'])
  const commit=first.phases.find(row=>row.label==='A commit')
  assert.equal(first.phases.find(row=>row.label==='A render').parent,commit.id)
  assert.deepEqual(first.phases.find(row=>row.label==='renderer counters').details.before,{programs:1,textures:2,geometries:3})
  assert.ok(first.phases.every(row=>row.durationMs>=0&&row.startMs>=0))
  await assert.rejects(sceneAction('Rejected',{},trace=>traceSpan(trace,'Failure',async()=>{throw Error('test')})),/test/)
  assert.equal(sceneTiming.latest().status,'failed')
  sceneAction('Caught by editor',{},()=>sceneTimingFailure('Editor edit aborted'))
  assert.equal(sceneTiming.latest().status,'failed')
  assert.equal(sceneTrace(),null)
})
test('history is bounded and clear/disable stops capture',t=>{
  enable(t)
  for(let i=0;i<33;i++)sceneAction('Action '+i,{},()=>true)
  assert.equal(reports().length,30)
  assert.equal(reports()[0].action,'Action 3')
  sceneTiming.clear();sceneTiming.disable()
  sceneAction('Not captured',{},()=>true)
  assert.deepEqual(reports(),[])
})
test('cold and warm background selection record real cache, decode and downsampling paths',async t=>{
  enable(t)
  const source=new DataTexture(new Uint16Array(4*2*4),4,2,RGBAFormat,HalfFloatType)
  // Real manager, lightweight injected decode/derive to isolate call paths.
  let decoded=0,derived=0
  const runtime=new Scene()
  const manager=sceneBackground(runtime,{capabilities:{maxTextureSize:16384}},{
    decode:async()=>{decoded++;return {texture:source,width:2048,height:1024,bytes:source.image.data.byteLength}},
    reflections:{generate:async()=>{derived++;return {texture:new DataTexture(new Uint16Array(4*2*4),4,2,RGBAFormat,HalfFloatType),timings:{downsampleMs:1},cache:'generated'}},cancel(){},dispose(){}}
  })
  t.after(()=>manager.dispose())
  const asset={id:'a'.repeat(64),name:'fixture.hdr',format:'hdr',size:16,width:2048,height:1024}
  const ctx={s:{look:{light:'none',environmentResolution:1024},attachments:{},camera:{}},
    stage:{background:manager,model:{},update(model,look){
      sceneSpan('Stage update',()=>sceneSpan('Apply background/environment',()=>manager.apply(look.sceneBackground,look.environmentResolution)))
    }},
    edit(fn){fn(this.s);this.stage.update(this.stage.model,this.s.look)}}
  const select=()=>setBackground(ctx,{mode:'panorama',id:asset.id,lighting:true},
    {list:async()=>[asset],read:async()=>new Uint8Array(16),calibration:async()=>null})
  await select()
  await new Promise(resolve=>setImmediate(resolve))
  const cold=reports().find(a=>a.action==='Select/edit background')
  const work=reports().find(a=>a.action==='Generate reflection maps')
  assert.ok(phases(cold).includes('Decode panorama/image'))
  assert.ok(phases(work).includes('Reflection worker'))
  assert.equal(work.phases.find(p=>p.label==='Reflection worker phases').details.downsampleMs,1)
  assert.equal(cold.phases.find(p=>p.label==='Backdrop cache').details.cache,'miss')
  assert.ok(cold.phases.some(p=>p.label==='Stage update'))
  await select()
  const warm=sceneTiming.latest()
  assert.equal(warm.phases.find(p=>p.label==='Backdrop cache').details.cache,'hit')
  assert.ok(!phases(warm).includes('Decode panorama/image'))
  assert.ok(!phases(warm).includes('HDR lighting downsample'))
  assert.equal(decoded,1);assert.equal(derived,1)
  setSceneLightingMode(ctx,'Light rig')
  assert.equal(sceneTiming.latest().action,'Switch lighting mode')
  assert.equal(sceneTiming.latest().details.liveModel,true)
  setSceneLightingMode(ctx,'Background')
  assert.equal(derived,1)
})
