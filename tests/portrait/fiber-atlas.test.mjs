import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {castProjection} from '../../src/portrait/fiber-cast.js'
import {fiberShadows} from '../../src/portrait/fiber-shadow.js'
import {fiberState,lightFibers,updateFiberFrame} from '../../src/portrait/fiber-light.js'
import {ribbonGeometry} from '../../src/portrait/fiber-ribbon.js'

function fixture(){
  const scene=new T.Scene(),face=new T.Group(),body=new T.Mesh(undefined,new T.MeshStandardMaterial())
  const hair=lightFibers(new T.Mesh(ribbonGeometry(1,1)),{},'beard')
  const g=hair.geometry
  g.attributes.position.array.set([0,1.57,.09,.0001,1.57,.09,0,1.574,.09,.0001,1.574,.09])
  g.attributes.color.array.fill(1)
  updateFiberFrame(hair)
  scene.add(body,face)
  face.add(hair)
  const portrait={face,group:face,faceFidelity:true}
  fiberShadows(body,portrait)
  const state=fiberState(hair)
  let syncs=0
  state.pose={uniforms:{},version:1,maxStep:.004,sync(){syncs++}}
  const camera=new T.OrthographicCamera(-.5,.5,.5,-.5)
  const target=new T.WebGLCubeRenderTarget(64),draws=[],clears=[]
  let active,complete=true
  const gl={getParameter:()=>[1,64],FRAMEBUFFER_COMPLETE:1,checkFramebufferStatus:()=>+complete,
    clearBufferfv:(type,i)=>clears.push(i)}
  const renderer={
    isWebGLRenderer:true,capabilities:{maxVertexTextures:16,maxTextureSize:4096},extensions:{has:()=>true},
    info:{render:{frame:0}},getCurrentViewport:v=>v.set(0,0,512,512),
    getRenderTarget:()=>target,getActiveCubeFace:()=>3,getActiveMipmapLevel:()=>1,
    setRenderTarget:(...args)=>active=args,getContext:()=>gl,state:{buffers:{color:{setMask(){}}}},
    renderBufferDirect:(cam,s,geometry,material,obj)=>draws.push([obj.type,geometry.drawRange.count])
  }
  function render(zoom){
    camera.zoom=zoom
    camera.updateProjectionMatrix()
    renderer.info.render.frame++
    body.onBeforeRender(renderer,scene,camera,body.geometry,body.material)
    assert.deepEqual(active,[target,3,1])
  }
  return {draws,clears,render,state,scene,portrait,body,hair,camera,fail(){complete=false},syncs:()=>syncs}
}

test('atlas follows pose versions, reuses both channels across zoom and restores the active attachment',()=>{
  const {draws,clears,render,state,body,hair,fail,syncs}=fixture()
  render(4)
  const field=state.fiberField.value
  assert.ok(field.isRenderTargetTexture)
  assert.deepEqual(clears,[0,1])
  assert.deepEqual(draws,[['Points',4],['Mesh',3]])
  render(.2)
  assert.equal(state.fiberFade.value,1)
  assert.equal(draws.length,2)
  state.pose.version++
  render(.2)
  assert.equal(draws.length,4)
  assert.equal(syncs(),0)
  assert.equal(state.fiberField.value,field)
  let released=false
  field.renderTarget.addEventListener('dispose',()=>released=true)
  body.material.dispose()
  assert.ok(released)
  fail()
  render(.2)
  assert.ok(state.fiberField.value.isData3DTexture)
  assert.equal(syncs(),1)
  assert.equal(draws.length,4)
  assert.equal(body.material.defines.FIBER_ATLAS,undefined)
  assert.equal(hair.material.defines.FIBER_ATLAS,undefined)
})

test('projected shadow reuses its caster image across views and switches to the existing volume at distance',()=>{
  const {draws,render,state,scene,camera,body,syncs}=fixture()
  const key=new T.DirectionalLight()
  key.position.set(-1,0,1)
  scene.add(key)
  scene.updateMatrixWorld()
  render(12)
  const map=state.fiberCastMap.value
  assert.ok(map.isRenderTargetTexture)
  assert.equal(state.fiberCastMix.value,1)
  assert.deepEqual(draws,[['Points',4],['Mesh',3],['Mesh',6]])
  const before=state.viewToCast.value.clone()
  camera.matrixWorld.makeTranslation(.02,0,0)
  render(5)
  assert.ok(state.fiberCastMix.value>0&&state.fiberCastMix.value<1)
  assert.equal(state.fiberCastMap.value,map)
  assert.ok(!state.viewToCast.value.equals(before))
  assert.equal(draws.length,3)
  render(.1)
  assert.equal(state.fiberCastMap.value,null)
  assert.equal(state.fiberCastMix.value,0)
  assert.equal(state.fiberFade.value,1)
  key.position.x=1
  scene.updateMatrixWorld()
  render(12)
  assert.equal(draws.length,4,'rotating the key only redraws the projected image')
  state.pose.version++
  render(12)
  assert.equal(draws.length,7,'a pose edit redraws both representations')
  assert.equal(syncs(),0)
  let released=false
  map.renderTarget.addEventListener('dispose',()=>released=true)
  body.material.dispose()
  assert.ok(released)
})

test('a ray toward any key stays on one texel with signed depth in millimetres',()=>{
  const receiver=new T.Vector3(.035,1.604,.1)
  for(const direction of [[0,1,0],[-1,0,1],[1,2,-3]]){
    const key=new T.Vector3(...direction).normalize()
    const transform=castProjection(key,new T.Matrix4())
    const a=receiver.clone().applyMatrix4(transform)
    for(const delta of [-2,2]){
      const b=receiver.clone().addScaledVector(key,.001*delta).applyMatrix4(transform)
      assert.ok(Math.hypot(a.x-b.x,a.y-b.y)<1e-10)
      assert.ok(Math.abs(b.z-a.z-delta)<1e-8)
    }
  }
})

test('fully occupied skin keeps its vertex volume without a fragment sampler',()=>{
  const {draws,render,state,scene,body}=fixture()
  body.material.defines.JEWELRY_SLOTS=1
  const key=new T.DirectionalLight()
  scene.add(key)
  scene.updateMatrixWorld()
  render(12)
  const shader={...T.ShaderLib.standard,uniforms:{}}
  body.material.onBeforeCompile(shader,{capabilities:{maxTextures:16}})
  assert.equal(state.fiberCastMap.value,null)
  assert.equal(draws.length,2)
  assert.doesNotMatch(shader.fragmentShader,/fiberCastMap/)
  assert.match(shader.vertexShader,/fiberAtlas/)
})

test('turning fidelity off releases both fields while temporary inspector hides retain them',()=>{
  const {render,state,scene,hair,portrait}=fixture()
  scene.add(new T.DirectionalLight())
  scene.updateMatrixWorld()
  render(12)
  let disposed=0
  for(const field of [state.fiberField.value,state.fiberCastMap.value]){
    field.renderTarget.addEventListener('dispose',()=>disposed++)
  }
  hair.material.visible=false
  render(12)
  assert.equal(disposed,0)
  portrait.faceFidelity=false
  render(12)
  assert.equal(disposed,2)
  assert.equal(state.fiberField.value,null)
  assert.equal(state.fiberCastMap.value,null)
  assert.equal(state.fiberCastMix.value,0)
  assert.equal(state.fiberCastReady.value,false)
  portrait.faceFidelity=hair.material.visible=true
  render(12)
  assert.equal(state.fiberCastMix.value,1)
})

test('rebuilding an edited layer preserves projected shadow draw order through undo',()=>{
  const {draws,render,hair,portrait,scene}=fixture()
  const fuzz=lightFibers(new T.Mesh(ribbonGeometry(1,2)),{fuzzRootShadow:40},'fuzz')
  fiberState(fuzz).pose={uniforms:{},version:1,maxStep:.004}
  portrait.face.add(fuzz)
  scene.add(new T.DirectionalLight())
  scene.updateMatrixWorld()
  function shadows(){
    draws.length=0
    render(12)
    // Only the projected strips have six vertices per segment.
    return draws.filter(([kind,count])=>kind==='Mesh'&&count>3).map(([,count])=>count)
  }
  const original=hair.geometry
  assert.deepEqual(shadows(),[6,12])
  hair.geometry=ribbonGeometry(1,3)
  assert.deepEqual(shadows(),[18,12])
  hair.geometry=original
  assert.deepEqual(shadows(),[6,12])
})
