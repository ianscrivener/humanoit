import test from 'node:test'
import assert from 'node:assert/strict'
import {Scene,Color,WebGLRenderTarget} from 'three'
import {setLightRigPreset,setSceneLightingMode} from '../src/app/scene-light.js'
import {localLights,makeLight,moods} from '../src/studio/rig-light.js'

test('point lights are dark by default and stay in world space when the studio rotates',()=>{
  const scene=new Scene(),rig=makeLight(scene)
  const [a,b]=rig.points
  assert.equal(rig.points.length,localLights.length)
  assert.ok(rig.points.every(l=>!l.visible&&l.intensity===0))
  const setup={point1Power:2,point1X:-70,point1Y:28,point1Z:0,point1Color:'#ef9151',exposure:-1}
  rig.setMood('daylight',setup)
  assert.ok(a.visible&&!b.visible)
  assert.equal(a.intensity,1)
  assert.equal(a.decay,2)
  assert.equal(a.distance,0)
  assert.ok(a.color.equals(new Color(setup.point1Color)))
  assert.ok(Math.abs(a.position.x+.7)<1e-6&&Math.abs(a.position.y-.28)<1e-6&&a.position.z===0)
  const p=a.position.clone()
  rig.setMood('graphite',{...setup,lightAngle:123,point2Power:1.2})
  assert.ok(a.position.equals(p)&&a.visible&&b.visible)
  assert.equal(b.intensity,.6)
  rig.setMood()
  assert.ok(rig.points.every(l=>!l.visible&&l.intensity===0))
})

test('invalid local light settings stay finite and isolated',()=>{
  const rig=makeLight(new Scene()),[a,b]=rig.points
  rig.setMood('nocturne',{point1Power:Infinity,point1X:NaN,point2Power:1e6,point2Y:-500,point2Color:'oops'})
  assert.ok(!a.visible&&Number.isFinite(a.position.x))
  assert.equal(b.color.getHex(),0xffffff)
  assert.equal(b.position.y,-1)
  assert.equal(b.intensity,20)
})

test('None mutes all studio lamps without changing shader light counts or authored lighting',()=>{
  const scene=new Scene(),rig=makeLight(scene)
  const settings={keySpot:true,fillSpot:true,point1Power:3,point2Power:5,
    ambientPower:80,keyPower:143,fillPower:57,rimIndependent:true,rimPower:66,edgePower:91,
    realisticShading:{portrait:true},keyShadow:65,keyFlag:true}
  const saved=structuredClone(settings)
  rig.setMood('softbox',settings)
  const prior=scene.children.filter(x=>x.isLight).map(x=>[x.uuid,x.visible,x.intensity])
  assert.ok(prior.some(([,visible,intensity])=>visible&&intensity>0))
  assert.ok(rig.activeKey.isSpotLight)
  const spot=rig.activeKey,flag=spot.map
  spot.shadow.map=new WebGLRenderTarget(8,8)
  assert.ok(flag)
  assert.equal(rig.setMood('none',settings),moods.none)
  assert.equal(rig.activeKey,spot)
  assert.equal(spot.map,flag)
  assert.equal(spot.shadow.autoUpdate,false)
  assert.equal(spot.shadow.needsUpdate,false)
  assert.equal(rig.key.shadow.intensity,.65)
  for(const lamp of scene.children.filter(x=>x.isLight)){
    assert.equal(lamp.intensity,0,lamp.name||lamp.type)
    assert.equal(lamp.visible,prior.find(([id])=>id===lamp.uuid)[1])
  }
  assert.deepEqual(settings,saved)
  rig.setMood('softbox',settings)
  assert.equal(spot.shadow.autoUpdate,true)
  assert.equal(spot.map,flag)
  for(const [id,visible,intensity] of prior){
    const lamp=scene.getObjectByProperty('uuid',id)
    assert.equal(lamp.visible,visible)
    assert.equal(lamp.intensity,intensity)
  }
  rig.dispose()
})

test('None keeps normal directional topology and only initializes a missing shadow once',()=>{
  const scene=new Scene(),rig=makeLight(scene)
  const visible=()=>scene.children.filter(x=>x.isLight&&x.visible).map(x=>x.uuid)
  const initial=visible()
  rig.setMood('none')
  assert.deepEqual(visible(),initial)
  assert.ok(scene.children.filter(x=>x.isLight).every(x=>x.intensity===0))
  assert.equal(rig.key.shadow.autoUpdate,false)
  assert.equal(rig.key.shadow.needsUpdate,true)
  rig.key.shadow.map=new WebGLRenderTarget(8,8)
  rig.setMood('none')
  assert.equal(rig.key.shadow.needsUpdate,false)
  rig.setMood('nocturne')
  assert.deepEqual(visible(),initial)
  assert.equal(rig.key.shadow.autoUpdate,true)
  assert.ok(rig.key.intensity>0)
  rig.dispose()
})

test('static light presets update the posed frame without refitting, retain undo and use the normal draw path during motion',()=>{
  const model={},updates=[],edits=[]
  const ctx={s:{look:{light:'softbox'}},stage:{model,update:(m,l)=>updates.push([m,l.light])},
    edit(fn,phase,options){edits.push({phase,options});fn(this.s)}}
  setLightRigPreset(ctx,'none')
  assert.deepEqual(updates,[[model,'none']])
  assert.deepEqual(edits,[{phase:'commit',options:{panel:true,scene:false}}])
  setLightRigPreset(ctx,'none')
  assert.equal(edits.length,1)
  ctx.motion={active:true}
  setLightRigPreset(ctx,'daylight')
  assert.equal(ctx.s.look.light,'daylight')
  assert.equal(edits[1].options.scene,true)
  assert.equal(updates.length,1)
  ctx.loading=true
  setLightRigPreset(ctx,'none')
  assert.equal(ctx.s.look.light,'daylight')
})

test('scene mode switches preserve authored rig, camera and panorama settings and restore the last rig',()=>{
  const original={light:'softbox',keyPower:73,polishPower:42,point1Power:2,sceneBackground:{mode:'panorama',lighting:false,rotation:33,brightness:70,lightingIntensity:125}}
  const ctx={s:{look:structuredClone(original),camera:{fov:45}},stage:{model:{},update(){}},edit(fn){fn(this.s)}}
  setLightRigPreset(ctx,'none')
  assert.deepEqual(ctx.s.look,{...original,sceneRigPreset:'softbox',light:'none',sceneBackground:{...original.sceneBackground,lighting:true}})
  setSceneLightingMode(ctx,'Light rig')
  assert.deepEqual(ctx.s.look,original)
  assert.deepEqual(ctx.s.camera,{fov:45})
  setLightRigPreset(ctx,'none')
  const restored=JSON.parse(JSON.stringify(ctx.s))
  ctx.s=restored
  setSceneLightingMode(ctx,'Light rig')
  assert.deepEqual(ctx.s.look,original)
  ctx.s.look={light:'none',sceneRigPreset:'invalid'}
  setSceneLightingMode(ctx,'Light rig')
  assert.deepEqual(ctx.s.look,{light:'nocturne'})
  ctx.s.look={light:'daylight',sceneBackground:{mode:'image',lighting:false}}
  setSceneLightingMode(ctx,'Background')
  assert.equal(ctx.s.look.light,'none')
  assert.equal(ctx.s.look.sceneBackground.lighting,false)
})
