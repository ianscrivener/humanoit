import test from 'node:test'
import assert from 'node:assert/strict'
import {MeshStandardMaterial,Texture,Vector2} from 'three'
import {expressionAtlas,encodeResponse} from '../src/studio/expression-atlas.js'
import {posedMaps} from '../src/studio/posed-maps.js'
import {bindPoseMix} from '../src/rig/pose-mix.js'
import {bindFaceSkin,skinResponse} from '../src/rig/face-skin.js'

test('expression channels combine only on the active side and release malformed input',()=>{
  const mixed={mouthSmileLeft:.7,eyeSquintLeft:.5,mouthPucker:.4,browDownRight:.86,eyeBlinkRight:.75}
  const left=skinResponse(mixed,'Left'),right=skinResponse(mixed,'Right')
  assert.equal(left.combined,.35)
  assert.equal(right.combined,0)
  assert.equal(right.squint,.27)
  assert.equal(right.frown,.86)
  assert.equal(left.purse,right.purse)
  assert.equal(skinResponse({mouthSmileLeft:Infinity,eyeSquintLeft:.4},'Left').smile,0)
})

test('encoded color and normal deltas preserve all neutral channels, masks and extreme side weights',()=>{
  const rest=[Uint8Array.of(40,50,60,1,20,90,14,255),Uint8Array.of(128,128,110,0,128,128,110,0)]
  const pose=rest.map(x=>x.slice())
  assert.equal(encodeResponse(rest,pose),null)
  pose[0][0]=60;pose[1][5]=76;pose[1][7]=86
  const bytes=encodeResponse(rest,pose)
  assert.equal(bytes[3],0)
  assert.equal(bytes[7],86)
  assert.ok(bytes[0]>128)
  assert.ok(bytes[13]<128)
  assert.equal(bytes[15],86)
  for(const i of [1,2,4,5,6,8,9,10,12,14])assert.equal(bytes[i],128)
})

function fixture(look={}){
  const posed=posedMaps()
  posed.use({posedSmileMask:2,posedSmileNormal:0})
  const surface={overrides:{posed}},body={engine:'epic',head:{rawControls:['mouthCornerPullL','eyeSquintInnerL','browDownR']}}
  const stage={figure:{surface,body},look:{faceFidelity:true,shade:'studio',posedMaps:true,...look}}
  const atlas=expressionAtlas(stage,128)
  if(!atlas)return
  let target='previous',drawn
  const renderer={
    setRenderTarget(next){target=next},getRenderTarget(){return target},
    render(mesh){drawn=mesh.material.uniforms},
    readRenderTargetPixels(_target,x,y,w,h,buffer){
      const color=drawn.bakeOutput.value===6
      const {x:raised,z:squint,w:smile}=drawn.motionUpperL.value
      const combined=drawn.motionLowerL.value.w
      const value=raised+squint+smile+combined
      if(smile)assert.equal(drawn.poseLayers.value[0].z,2)
      buffer.set(color?[52+20*value,112,103,255]:[128,128-10*value,105+20*value,127*value])
    }
  }
  atlas.bake(renderer,{material:{uniforms:{bakeTile:{value:new Vector2()},bakeOutput:{}}}},null)
  assert.equal(target,'previous')
  assert.equal(posed.uniforms.poseCount.value,0)
  atlas.sample([0,0,0],0)
  atlas.sample([1,.75,.5],1)
  atlas.sample([0,0,0],2)
  const buffers=[]
  const json={asset:{},bufferViews:buffers}
  atlas.write({json,processBufferView(a){return {id:buffers.push(a.array.buffer)-1}}})
  const material=new MeshStandardMaterial({map:new Texture(),normalMap:new Texture(),roughnessMap:new Texture()})
  const bodyMesh={isMesh:true,userData:{faceSkin:true},material,
    morphTargetDictionary:{mouthSmileLeft:0,eyeSquintLeft:1,halfSmile:2},morphTargetInfluences:[.5,1,.5]}
  const poseGrid={inputs:['mouthSmileLeft'],targets:[{name:'mouthSmileLeft',u:1},{name:'halfSmile',u:.5}]}
  const scene={traverse(fn){fn({userData:{ultrahuman:{poseGrid}}});fn(bodyMesh)}}
  return {scene,bodyMesh,parser:{json,getDependency:(_,id)=>buffers[id]},material}
}

test('standalone helper loads deterministic layers and tracks, reads morph grids, scrubs and disposes',async()=>{
  assert.equal(fixture({faceFidelity:false}),undefined)
  assert.equal(fixture({skinMotion:false}),undefined)
  const gltf=fixture(),{material}=gltf,original=material.onBeforeCompile
  assert.deepEqual(gltf.parser.json,fixture().parser.json)
  const skin=await bindFaceSkin(gltf)
  await assert.rejects(bindFaceSkin(gltf),/already bound/)
  assert.deepEqual(skin.actions,['raise','squint','smile','combined'])
  const shader={uniforms:{},fragmentShader:['map_fragment','roughnessmap_fragment','normal_fragment_maps','opaque_fragment'].map(id=>'#include <'+id+'>').join('\n')}
  material.onBeforeCompile(shader)
  const {skinWeights,skinDetails,skinInspect,skinResponses}=shader.uniforms
  const read=()=>skinWeights.value.slice(0,4).map(v=>v.toArray())
  skin()
  assert.deepEqual(read(),[[0,0],[1,0],[.75,0],[.75,0]])
  skin({mouthSmileRight:1,eyeSquintRight:.8,browInnerUp:.22})
  assert.deepEqual(read(),[[.22,.22],[0,.8],[0,1],[0,.8]])
  assert.ok(skin.at('Expression mix',1.5))
  const half=read()
  assert.deepEqual(half,[[0,0],[.375,0],[.5,0],[.375,0]])
  skin.at('Expression mix',.5)
  assert.deepEqual(read(),half)
  assert.equal(skin.at('Missing',1),false)
  assert.ok(read().flat().every(v=>v===0))
  skin.detail(0,1);skin.inspect(true)
  assert.deepEqual(skinDetails.value.toArray(),[0,1])
  assert.equal(skinInspect.value,1)
  let disposals=0
  skinResponses.value.addEventListener('dispose',()=>disposals++)
  skin.dispose();skin.dispose()
  assert.equal(disposals,1)
  assert.equal(material.onBeforeCompile,original)
})

test('invalid material data never patches a mesh or prevents a retry',async()=>{
  const gltf=fixture({skinMotionProcedural:false}),info=gltf.parser.json.asset.extras.faceSkin
  assert.deepEqual(info.actions.map(a=>a.name),['smile'])
  const original=gltf.material.onBeforeCompile
  info.size=8000
  await assert.rejects(bindFaceSkin(gltf),/Invalid/)
  assert.equal(gltf.material.onBeforeCompile,original)
  info.size=128
  const skin=await bindFaceSkin(gltf)
  skin.dispose()
})

test('game mix samples and residual morphs drive the same surface as manual input',async()=>{
  const gltf=fixture(),{bodyMesh,scene,material}=gltf
  const poseMix={version:1,samples:['mixHalf','mixFull'],reference:{mouthSmileLeft:1,eyeSquintLeft:.5}}
  Object.assign(bodyMesh.morphTargetDictionary,{mixHalf:3,mixFull:4})
  bodyMesh.morphTargetInfluences=[0,0,0,0,0]
  scene.traverse=fn=>{fn({userData:{ultrahuman:{poseMix}}});fn(bodyMesh)}
  const pose=bindPoseMix(scene),skin=await bindFaceSkin(gltf)
  const shader={uniforms:{},fragmentShader:['map_fragment','roughnessmap_fragment','normal_fragment_maps','opaque_fragment'].map(id=>'#include <'+id+'>').join('\n')}
  material.onBeforeCompile(shader)
  const read=()=>shader.uniforms.skinWeights.value.map(v=>v.toArray())
  for(const weights of [{mouthSmileLeft:.625,eyeSquintLeft:.75},pose.reference,{}]){
    assert.equal(pose(weights),true)
    skin()
    const mixed=read()
    skin(weights)
    assert.deepEqual(mixed,read())
  }
  skin.dispose()
})
