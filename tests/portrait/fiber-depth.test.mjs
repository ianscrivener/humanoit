import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {lightFibers,fiberState} from '../../src/portrait/fiber-light.js'

function setup(){
  const camera=new T.OrthographicCamera(-.04,.04,.04,-.04,.001,2),scene=new T.Scene()
  camera.position.z=.5
  camera.updateMatrixWorld()
  const draws=[],saved=new T.WebGLRenderTarget(10,10)
  const renderer={
    isWebGLRenderer:true,info:{render:{frame:1}},
    capabilities:{maxTextureSize:8192},target:saved,
    state:{buffers:{depth:{setMask(){}},color:{setMask(){}}}},
    getContext(){return {clearBufferfv(){}}},getCurrentViewport:v=>v.set(80,12,800,800),
    getRenderTarget(){return this.target},getActiveCubeFace(){return 2},getActiveMipmapLevel(){return 1},
    setRenderTarget(t,face,level){
      this.target=t
      if(t===saved)assert.deepEqual([face,level],[2,1])
    },
    renderBufferDirect(cam,sc,g,material,obj){
      assert.equal(cam,camera)
      assert.equal(sc,scene)
      assert.equal(g,obj.geometry)
      draws.push({material,target:this.target,phase:fiberState(obj).fiberPass.value})
    }
  }
  const layer=name=>lightFibers(new T.Mesh(new T.BufferGeometry(),null),{},name)
  function draw(mesh){
    draws.length=0
    mesh.material.onBeforeRender(renderer,scene,camera,mesh.geometry,mesh)
    return fiberState(mesh)
  }
  return {renderer,saved,camera,layer,draw,draws}
}

test('the nearest station is composited after the other fragments with one shared depth attachment',()=>{
  const {draw,draws,saved,layer}=setup()
  const brow=layer('brow'),lash=layer('lash')
  const u=draw(brow)
  assert.deepEqual(draws.map(d=>d.phase),[0,0,1])
  const [{target:optics},{target:depth},rear]=draws
  assert.equal(optics.texture.format,T.RGFormat)
  assert.equal(optics.width,2400)
  assert.equal(rear.target,saved)
  assert.equal(rear.material.depthWrite,false)
  assert.equal(u.fiberPass.value,2)
  assert.equal(u.fiberFront.value,depth.texture)
  assert.equal(u.fiberThrough.value,optics.texture)
  assert.equal(u.fiberResolve.value,1)
  let drops=0,filtered=0
  depth.addEventListener('dispose',()=>drops++)
  optics.addEventListener('dispose',()=>filtered++)
  const v=draw(lash)
  assert.equal(v.fiberFront.value,depth.texture)
  assert.equal(v.fiberThrough.value,null)
  assert.deepEqual(draws.map(d=>d.phase),[0,1])
  brow.material.dispose()
  assert.equal(filtered,1)
  assert.equal(drops,0)
  lash.material.dispose()
  assert.equal(drops,1)
  assert.equal(v.fiberFront.value,null)
})

test('budget, distant, empty and roots-only draws fall back without losing visibility diagnostics',()=>{
  const {draw,draws,camera,layer,renderer}=setup()
  const mesh=layer('brow')
  const u=draw(mesh)
  lightFibers(mesh,{fiberQuality:'low'},'brow')
  draw(mesh)
  assert.equal(draws.length,0)
  assert.equal(u.fiberResolve.value,0)
  assert.equal(u.fiberFront.value,null)
  assert.equal(u.fiberThrough.value,null)
  lightFibers(mesh,{fiberDebug:'visibility',fiberQuality:'low'},'brow')
  assert.equal(draw(mesh).fiberDebug.value,4)
  assert.equal(u.fiberPass.value,2)
  lightFibers(mesh,{fiberDebug:'roots'},'brow')
  assert.equal(draw(mesh).fiberPass.value,0)
  lightFibers(mesh,{},'brow')
  renderer.capabilities.maxTextureSize=1024
  assert.equal(draw(mesh).fiberPass.value,2)
  assert.equal(u.fiberResolve.value,0)
  renderer.capabilities.maxTextureSize=512
  assert.equal(draw(mesh).fiberPass.value,0)
  renderer.capabilities.maxTextureSize=8192
  camera.zoom=.1
  camera.updateProjectionMatrix()
  assert.equal(draw(mesh).fiberPass.value,0)
  camera.zoom=1
  camera.updateProjectionMatrix()
  mesh.geometry.setDrawRange(0,0)
  assert.equal(draw(mesh).fiberPass.value,0)
  mesh.material.dispose()
})

test('a failed private pass restores the original render surface',()=>{
  const {renderer,draw,layer,saved}=setup()
  renderer.renderBufferDirect=()=>{throw Error('synthetic interruption')}
  const mesh=layer('beard')
  assert.throws(()=>draw(mesh),/synthetic interruption/)
  assert.equal(renderer.target,saved)
  mesh.material.dispose()
})

test('moving brow windows reuse the target and preserve native pixel alignment',()=>{
  const {layer,draw,draws}=setup()
  const mesh=layer('brow')
  const state=fiberState(mesh)
  state.pose={uniforms:{}}
  state.browBox=new T.Box3(new T.Vector3(-.02,-.005,0),new T.Vector3(.02,.005,0))
  draw(mesh)
  const target=draws[0].target
  assert.ok(target.width<2400&&target.height<2400)
  assert.equal(target.viewport.z,2400)
  assert.equal(target.viewport.w,2400)
  const left=target.viewport.x
  let resize=false
  target.addEventListener('dispose',()=>resize=true)
  state.browBox.translate(new T.Vector3(.00205,0,0))
  draw(mesh)
  assert.equal(draws[0].target,target)
  assert.equal(resize,false)
  assert.equal(target.viewport.x,left-60)
  assert.equal(target.viewport.x,-3*state.fiberOrigin.value.x)
  assert.equal(target.viewport.y,-3*state.fiberOrigin.value.y)
  mesh.material.dispose()
})
