import test from 'node:test'
import assert from 'node:assert/strict'
import {Box3,PCFSoftShadowMap,PerspectiveCamera,Scene,Vector3} from 'three'
import {reviewCameras} from '../../src/automation/review-render.js'
import {makeLight} from '../../src/studio/rig-light.js'
import {configurePortraitShadows,disposePortraitShadows} from '../../scripts/fit/render-lab/portrait-shadows.mjs'

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`)

function studio(t){
  const scene=new Scene(),light=makeLight(scene)
  const center=new Vector3(-.12,1.52,.31),options={center,renderer:{
    shadowMap:{enabled:true,type:PCFSoftShadowMap,autoUpdate:false,needsUpdate:false},
    capabilities:{maxTextureSize:4096,reversedDepthBuffer:false}
  }}
  const [front,side]=reviewCameras(new Box3(),{center,span:.38})
  t.after(()=>{disposePortraitShadows(light);light.dispose()})
  return {light,scene,options,front,side,center}
}

test('detached portrait shadows use millimetre bias and a 3 degree source at the fitted head',t=>{
  const {light,options,front,side,center}=studio(t)
  const stock=light.key.shadow
  let stockDisposals=0
  const originalTarget={dispose(){stockDisposals++}}
  stock.map=originalTarget
  for(const camera of [front,side]){
    light.setMood('daylight',{lightAngle:123,keyElevation:71,keyShadow:85})
    const restore=configurePortraitShadows(light,camera,options)
    const shadow=light.key.shadow,cam=shadow.camera
    assert.notEqual(shadow,stock)
    assert.equal(shadow.map,null)
    near(shadow.intensity,.85)
    assert.deepEqual(shadow.mapSize.toArray(),[2048,2048])
    near(cam.right-cam.left,.62)
    near(cam.top-cam.bottom,.62)
    near(shadow.normalBias*1000,.55)
    near(-shadow.bias*(cam.far-cam.near)*1000,.2)
    near(shadow.radius*.62/2048,.1*Math.tan(3*Math.PI/180))
    const p=center.clone().project(cam)
    near(p.x,0);near(p.y,0)
    assert.ok(Math.abs(p.z)<1)
    assert.equal(options.renderer.shadowMap.needsUpdate,true)
    restore()
    assert.equal(options.renderer.shadowMap.needsUpdate,false)
    assert.equal(light.key.shadow,stock)
    assert.equal(stock.map,originalTarget)
    near(stock.camera.right-stock.camera.left,2.8)
    near(stock.normalBias,.00195)
    near(stock.bias,-.000115)
  }
  disposePortraitShadows(light)
  assert.equal(stockDisposals,0)
})

test('calibrated cameras follow their optical center and refresh every active directional caster',t=>{
  const {light,options,side,center}=studio(t)
  side.position.y+=.011
  side.rotateY(.009)
  side.left+=.007
  side.right+=.007
  side.updateProjectionMatrix()
  side.updateMatrixWorld()
  const target=center.clone().applyMatrix4(side.matrixWorldInverse)
  target.x=.007;target.y=0
  target.applyMatrix4(side.matrixWorld)
  assert.ok(center.distanceTo(target)>.01)
  light.setMood('softbox',{keyShadow:42})
  const originals=[light.key,light.fill,light.edge,light.back].map(l=>l.shadow)
  light.fill.castShadow=true
  light.edge.castShadow=true
  light.fill.shadow.intensity=.28
  light.edge.shadow.intensity=.51
  const keyRadius=light.key.shadow.radius
  const restore=configurePortraitShadows(light,side,options)
  for(const [i,role] of [light.key,light.fill,light.edge].entries()){
    assert.notEqual(role.shadow,originals[i])
    const p=target.clone().project(role.shadow.camera)
    near(p.x,0);near(p.y,0)
    near(role.shadow.intensity,originals[i].intensity)
  }
  assert.equal(light.back.shadow,originals[3])
  restore()
  for(const [i,role] of [light.key,light.fill,light.edge,light.back].entries())
    assert.equal(role.shadow,originals[i])
  assert.equal(light.key.shadow.radius,keyRadius)
})

test('one private map survives repeated captures while failure and disposal restore exact state',t=>{
  const {light,options,front,side}=studio(t)
  options.renderer.shadowMap.needsUpdate=true
  const stock=light.key.shadow
  const first=configurePortraitShadows(light,front,options)
  const shadow=light.key.shadow
  let disposed=0
  const map=shadow.map={dispose(){disposed++}}
  first()
  light.setMood('daylight',{lightAngle:66,keyShadow:19})
  assert.throws(()=>{
    const restore=configurePortraitShadows(light,side,options)
    try{
      first()
      assert.equal(light.key.shadow,shadow)
      assert.equal(shadow.map,map)
      near(shadow.intensity,.19)
      assert.throws(()=>configurePortraitShadows(light,front,options),/current portrait/)
      throw Error('render interrupted')
    }finally{restore()}
  },/render interrupted/)
  assert.equal(light.key.shadow,stock)
  assert.equal(options.renderer.shadowMap.needsUpdate,true)
  assert.equal(disposed,0)
  const restore=configurePortraitShadows(light,front,options)
  disposePortraitShadows(light)
  disposePortraitShadows(light)
  restore()
  assert.equal(disposed,1)
  assert.equal(light.key.shadow,stock)
})

test('invalid settings and an unsupported second light leave the ordinary renderer intact',t=>{
  const {light,options,front,center}=studio(t)
  const stock=light.key.shadow,fill=light.fill.shadow
  const setup=(camera=front,opts=options)=>configurePortraitShadows(light,camera,opts)
  assert.throws(()=>setup(new PerspectiveCamera()),/orthographic/)
  assert.throws(()=>setup(front,{...options,center:center.clone().addScalar(2)}),/close view/)
  assert.throws(()=>setup(reviewCameras(new Box3(),{center,span:2})[0]),/close view/)
  const renderer=options.renderer
  for(const patch of [{shadowMap:{enabled:false}},{shadowMap:{enabled:true,type:0}},
    {capabilities:{reversedDepthBuffer:true}},{capabilities:{maxTextureSize:1024}}])
    assert.throws(()=>setup(front,{...options,renderer:{...renderer,...patch}}),/PCF Soft/)
  light.setMood('daylight',{keySpot:true})
  assert.throws(()=>setup(),/directional/)
  light.setMood('daylight')
  light.fill.castShadow=true
  light.fill.position.set(0,55,0)
  assert.throws(()=>setup(),/depth range/)
  assert.equal(light.key.shadow,stock)
  assert.equal(light.fill.shadow,fill)
  assert.equal(renderer.shadowMap.needsUpdate,false)
})
