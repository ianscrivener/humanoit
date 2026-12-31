import test from 'node:test'
import assert from 'node:assert/strict'
import {MeshPhysicalMaterial,Scene,ShaderLib,Vector3,Vector4} from 'three'
import {activePipeline,pipelineValues,resolvePipeline,checkPipelines,setPipelineValues} from '../../src/studio/preview-pipelines.js'
import {keyVector,makeLight,moods} from '../../src/studio/rig-light.js'
import {updateSkinHighlights} from '../../src/skin/material.js'
import {enamelLight} from '../../src/extremities/enamel-light.js'
import {createFloor} from '../../src/studio/floor.js'

test('Portrait study is a draft and leaves existing lighting gains intact',()=>{
  const look={shade:'studio',pipelineSettings:{realistic:{fill:62},anime:{ink:45}}}
  const original=structuredClone(look)
  const p=activePipeline(look),draft={...pipelineValues(p,look),...p.preset.settings}
  const frame=resolvePipeline(look,{id:p.id,settings:draft})
  assert.deepEqual(look,original)
  assert.equal(frame.look.fillPower,62)
  assert.equal(frame.look.realisticShading.portrait,true)
  assert.ok(frame.look.realisticShading.diffusion>0)
  assert.equal(resolvePipeline(look).look.realisticShading.diffusion,0)
  setPipelineValues(look,p,draft)
  assert.deepEqual(resolvePipeline(look).settings,draft)
  setPipelineValues(look,p,pipelineValues(p))
  assert.deepEqual(look.pipelineSettings,{anime:{ink:45}})
})

test('portrait lighting can be dismissed without changing a close key, scene or exposure',t=>{
  const look={shade:'studio',light:'sand',keyColor:'#ffb486',keySpot:true,keyTarget:[0,.2,0],
    lightAngle:-59,keyElevation:46,exposure:.25,rimIndependent:true,rimPower:45,edgePower:55}
  const original=structuredClone(look)
  const light=makeLight(new Scene())
  t.after(()=>light.dispose())
  const base=resolvePipeline(look)
  base.preview({light},base.look)
  const lamp=light.activeKey,position=lamp.position.clone(),color=lamp.color.clone()
  assert.ok(lamp.isSpotLight)
  const draft={id:'realistic',settings:{...base.settings,portrait:true,exposure:.8}}
  const frame=resolvePipeline(look,draft)
  const seen=[]
  const figure={updateRealisticShading:l=>seen.push(l)}
  frame.preview({light,figure},frame.look)
  assert.equal(seen[0],frame.look)
  assert.equal(light.activeKey,light.key)
  assert.ok(light.key.shadow.radius>1)
  const direction=light.key.position.clone().sub(light.key.target.position)
  assert.ok(direction.distanceTo(keyVector(new Vector3(),frame.look))<1e-12)
  assert.equal(light.setMood(frame.look.light,frame.look),moods.sand)
  assert.equal(frame.look.exposure,1.05)
  base.preview({light,figure},base.look)
  assert.equal(light.activeKey,lamp)
  assert.ok(position.equals(lamp.position)&&color.equals(lamp.color))
  assert.deepEqual(look,original)
})

test('skin gains follow authored material and do not compound during preview or playback',()=>{
  const uniforms=Object.fromEntries(['skinLight','skinSpecks','skinOil'].map(id=>[id,{value:new Vector4(0,0,6,0)}]))
  const look={shade:'studio',skinNormal:36,skinSpecular:40,skinGloss:60}
  const projected=resolvePipeline({...look,pipelineSettings:{realistic:{microrelief:50,reflections:150}}})
  for(let i=0;i<4;i++)updateSkinHighlights(uniforms,projected.look)
  assert.equal(uniforms.skinSpecks.value.y,.18)
  assert.ok(Math.abs(uniforms.skinLight.value.x-.60)<1e-12)
  assert.ok(uniforms.skinOil.value.y>.6)
  assert.equal(uniforms.skinLight.value.z,6)
  updateSkinHighlights(uniforms,resolvePipeline(look).look)
  assert.equal(uniforms.skinSpecks.value.y,.36)
  assert.equal(uniforms.skinLight.value.x,.4)
  assert.equal(uniforms.skinOil.value.y,.6)
})

test('a temporary window catchlight restores the original nail program on dismissal',t=>{
  const enamel=new MeshPhysicalMaterial(),update=enamelLight(),plates=[{enamel}]
  t.after(()=>enamel.dispose())
  const initial=enamel.customProgramCacheKey()
  const look={shade:'studio',pipelineSettings:{realistic:{nailWindow:52}}}
  update(resolvePipeline(look).look,plates)
  const shader={uniforms:{},fragmentShader:ShaderLib.physical.fragmentShader}
  enamel.onBeforeCompile(shader)
  const cards=shader.uniforms.polishCards.value
  assert.ok(cards[9].w>0&&cards[9].z<0&&cards[11].w>cards[10].w)
  update(resolvePipeline({...look,shade:'wire'}).look,plates)
  assert.equal(enamel.customProgramCacheKey(),initial)
})

test('None zeroes authored nail reflection cards without replacing the active program',t=>{
  const enamel=new MeshPhysicalMaterial(),update=enamelLight(),plates=[{enamel}]
  t.after(()=>enamel.dispose())
  const look={light:'softbox',polishPower:80}
  update(look,plates)
  const compile=enamel.onBeforeCompile,version=enamel.version
  const shader={uniforms:{},fragmentShader:ShaderLib.physical.fragmentShader}
  compile(shader)
  const cards=shader.uniforms.polishCards.value
  assert.ok(cards[0].w>0)
  const before=cards.map(card=>card.toArray())
  update({...look,light:'none'},plates)
  assert.equal(enamel.onBeforeCompile,compile)
  assert.equal(enamel.version,version)
  assert.ok(cards.every((card,index)=>index%3!==0||card.w===0))
  update(look,plates)
  assert.equal(enamel.version,version)
  assert.deepEqual(cards.map(card=>card.toArray()),before)
})

test('ground detail shares the existing projection and enhanced effects are opt-in',t=>{
  const floor=createFloor(null,new Scene())
  t.after(()=>floor.destroy())
  const look={shade:'studio'}
  const defaults=pipelineValues(activePipeline(look))
  assert.equal(defaults.portrait,false)
  assert.equal(defaults.contactDetail,0)
  assert.equal(defaults.diffusion,0)
  assert.equal(defaults.deepDiffusion,false)
  assert.equal(floor.surface.uniforms.contactDetail.value,0)
  assert.ok(floor.surface.uniforms.contactMap.value.isRenderTargetTexture)
  assert.equal(floor.surface.uniforms.contactMap.value.image.width,floor.surface.uniforms.nearMap.value.image.width)
  for(const values of [{contactDetail:-1},{portrait:1},{diffusion:101},{deepDiffusion:'true'},{microrelief:Infinity}]){
    assert.throws(()=>checkPipelines({...look,pipelineSettings:{realistic:values}}),/Invalid Realistic/)
  }
})
