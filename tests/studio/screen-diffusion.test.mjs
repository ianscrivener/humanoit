import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {qualityPipeline} from '../../src/studio/quality-pipeline.js'
import {resolvePipeline} from '../../src/studio/preview-pipelines.js'
import {qualitySet} from '../../src/studio/quality.js'

function harness(t){
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(),orbit={getDistance:()=>1}
  const body=()=>{
    const material=new T.MeshStandardMaterial(),mesh=new T.Mesh(new T.BoxGeometry(),material)
    scene.add(mesh)
    t.after(()=>{mesh.geometry.dispose();material.dispose()})
    return {mesh,surface:{material}}
  }
  const main=body(),other=body(),prop=body()
  prop.mesh.layers.enable(2)
  const trace=[]
  let target=null,fail=false,split=false,exitLayer=null
  const renderer={
    getContext:()=>({getExtension:()=>null}),extensions:{has:()=>true},getPixelRatio:()=>1,
    transmissionResolutionScale:1,domElement:{width:800,height:600},capabilities:{maxTextureSize:4096},
    getRenderTarget:()=>target,setRenderTarget:value=>{target=value},
    render(mesh){
      if(mesh!==scene){
        const u=mesh.material.uniforms
        if(!u.skinDepth){trace.push('composite');return}
        assert.equal(u.dermisSplit.value,split)
        assert.equal(u.exitLayer.value,exitLayer)
        assert.notEqual(u.source.value,target?.texture)
        assert.ok(u.sceneDepth.value.isDepthTexture)
        assert.ok(u.skinDepth.value.isDepthTexture)
        assert.notEqual(u.sceneDepth.value,u.skinDepth.value)
        trace.push([u.radius.value,u.axis.value.x?'x':'y',u.finish.value,u.displaySpace.value])
        return
      }
      if(!pipeline.capture){
        if(target?.isXRRenderTarget)assert.equal(target.samples,0)
        trace.push('scene')
        return
      }
      trace.push('skin')
      assert.equal(target.textures.length,split?2:1)
      exitLayer=target.textures[1]??null
      pipeline.capture.prepare(scene,main,other)
      assert.equal(prop.mesh.layers.mask,0)
      for(const f of [main,other]){
        assert.notEqual(f.mesh.material,f.surface.material)
        const shader={fragmentShader:T.ShaderLib.standard.fragmentShader}
        f.mesh.material.onBeforeCompile(shader)
        assert.equal(shader.fragmentShader.includes('layout(location = 1) out highp vec4 dermisExit;'),split)
        assert.ok(shader.fragmentShader.includes(split?'vec4(totalDiffuse/exitPigment,':'vec4(totalDiffuse,'))
      }
      if(fail)throw Error('shader error')
      pipeline.capture.restore()
    }
  }
  const nativeCancel=globalThis.cancelAnimationFrame
  globalThis.cancelAnimationFrame=()=>{}
  const pipeline=qualityPipeline(renderer)
  t.after(()=>{
    pipeline.dispose()
    if(nativeCancel===undefined)delete globalThis.cancelAnimationFrame
    else globalThis.cancelAnimationFrame=nativeCancel
  })
  function draw(settings={},quality,shade='studio'){
    trace.length=0
    split=settings.dermisSplit===true
    const {look}=resolvePipeline({shade,quality,pipelineSettings:{realistic:settings}})
    try{pipeline.draw(scene,camera,orbit,look,true)}
    finally{
      assert.equal(target,null)
      assert.equal(prop.mesh.layers.mask,5)
      for(const f of [main,other])assert.equal(f.mesh.material,f.surface.material)
    }
    return [...trace]
  }
  return {draw,fail(){fail=true}}
}

test('Studio diffusion preserves the direct default and scopes the second layer to Realistic',t=>{
  const {draw}=harness(t)
  assert.deepEqual(draw(),['scene'])
  assert.deepEqual(draw({deepDiffusion:true}),['scene'])
  assert.deepEqual(draw({diffusion:75}),['scene','skin',[.00047,'x',false,true],[.00047,'y',true,true]])
  const deep={diffusion:75,deepDiffusion:true}
  assert.deepEqual(draw(deep),['scene','skin',[.00047,'x',false,true],[.00047,'y',false,true],
    [.00165,'x',false,true],[.00165,'y',true,true]])
  assert.deepEqual(draw(deep,undefined,'wire'),['scene'])
  assert.deepEqual(draw(),['scene'])
})

test('profile diffusion works in linear light before grading and respects the SSS switch',t=>{
  const {draw}=harness(t)
  const settings={diffusion:55}
  assert.deepEqual(draw(settings,qualitySet('High')),['scene','skin',[.00047,'x',false,false],
    [.00047,'y',true,false],'composite'])
  assert.deepEqual(draw(settings,qualitySet('Medium')),['scene','composite'])
})

test('failed diffuse draws restore target, scene layers and borrowed materials',t=>{
  const {draw,fail}=harness(t)
  fail()
  assert.throws(()=>draw({diffusion:55}),/shader error/)
  assert.deepEqual(draw(),['scene'])
})

test('separating exit pigment changes only the receiver when diffusion is active',t=>{
  const {draw,fail}=harness(t)
  assert.deepEqual(draw({dermisSplit:true}),['scene'])
  const baseline=draw({diffusion:55,deepDiffusion:true})
  for(const dermisSplit of [true,true,false,true,false]){
    assert.deepEqual(draw({diffusion:55,deepDiffusion:true,dermisSplit}),baseline)
  }
  const split={diffusion:55,dermisSplit:true}
  assert.deepEqual(draw(split,qualitySet('Medium')),['scene','composite'])
  assert.deepEqual(draw(split,undefined,'wire'),['scene'])
  fail()
  assert.throws(()=>draw(split),/shader error/)
  assert.deepEqual(draw(),['scene'])
})
