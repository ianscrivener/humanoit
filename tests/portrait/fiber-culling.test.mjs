import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {ribbonGeometry} from '../../src/portrait/fiber-ribbon.js'
import {fiberState,lightFibers,updateFiberFrame} from '../../src/portrait/fiber-light.js'
import {fiberShadows} from '../../src/portrait/fiber-shadow.js'
import {fiberInView,previewFiberCulling} from '../../src/portrait/fiber-culling.js'

function setup(){
  const scene=new T.Scene(),face=new T.Group()
  const material=new T.MeshStandardMaterial(),body=new T.Mesh(new T.PlaneGeometry(1,1),material)
  body.position.y=1.57
  const figure={mesh:body,surface:{material},group:scene,portrait:{face,group:face}}
  fiberShadows(body,figure.portrait)
  const geometry=new T.PlaneGeometry(.0001,.004).translate(0,1.57,.09)
  geometry.setAttribute('color',new T.Float32BufferAttribute(Array(16).fill(1),4))
  geometry.setAttribute('uv',new T.Float32BufferAttribute([0,0,1,0,0,1,1,1],2))
  const mesh=updateFiberFrame(lightFibers(new T.Mesh(geometry),{},'beard'))
  mesh.layers.enable(3)
  face.add(mesh)
  scene.add(face,body)
  const renderer={info:{render:{frame:1}},getCurrentViewport:v=>v.set(0,0,512,512)}
  const camera=new T.OrthographicCamera(-1,1,1,-1)
  camera.position.set(0,1.57,2)
  camera.userData.studioViewport=true
  const pass=previewFiberCulling()
  function prepare(){
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    camera.updateProjectionMatrix()
    pass.prepare(renderer,camera,figure)
    return camera.layers.test(mesh.layers)
  }
  return {mesh,body,prepare,scene,renderer,camera,pass,state:fiberState(mesh)}
}

test('fully transferred ribbons skip render-list collection but supply both shadow and pigment',()=>{
  const {mesh,body,prepare,scene,renderer,camera,pass,state}=setup()
  const mask=mesh.layers.mask
  assert.equal(prepare(),false)
  assert.equal(fiberInView(camera,mesh),true)
  assert.equal(fiberInView(camera.clone(),mesh),false)
  body.onBeforeRender(renderer,scene,camera,body.geometry,body.material)
  assert.equal(state.fiberFade.value,1)
  const bytes=state.fiberField.value.image.data
  assert.ok(bytes.subarray(0,bytes.length/2).some(Boolean))
  assert.ok(bytes.subarray(bytes.length/2).some(Boolean))
  pass.restore()
  assert.equal(mesh.layers.mask,mask)
  assert.equal(mesh.geometry.drawRange.count,Infinity)
  camera.zoom=3
  assert.equal(prepare(),true)
})

test('keep long tips, inspection, shadow-only, fidelity and non-studio passes, or missing receivers',()=>{
  const {mesh,body,prepare,camera,state}=setup()
  for(const [obj,key,value] of [[state,'reach',.009],[state,'quality','high'],[state.fiberDebug,'value',1],
    [state.fiberShadowOnly,'value',true],[mesh.userData,'fiberLayer','lash'],[mesh,'castShadow',true],
    [body,'visible',false],[body,'material',new T.MeshBasicMaterial()],[body.position,'x',4],
    [camera.userData,'studioViewport',false]]){
    const before=obj[key]
    obj[key]=value
    assert.equal(prepare(),true,key)
    obj[key]=before
  }
  mesh.layers.set(3)
  assert.equal(prepare(),false)
  assert.equal(fiberInView(camera,mesh),false)
})

test('reject only known live bounds outside the lens, leaving room for the filter at the edge',()=>{
  const {mesh,prepare,state,pass}=setup()
  state.quality='high'
  state.pose={}
  Object.defineProperty(state,'points',{get(){assert.fail('Do not materialize CPU stations for culling')}})
  mesh.position.x=2
  assert.equal(prepare(),true)
  state.bounds=new T.Sphere(new T.Vector3(0,1.57,.09),.05)
  assert.equal(prepare(),false)
  pass.restore()
  mesh.position.x=1.051
  assert.equal(prepare(),true)
})

function posedLayer(layer,roots=512){
  const f=setup(),{mesh,state}=f
  const segments=2,stride=segments+1
  const geometry=ribbonGeometry(roots,segments)
  mesh.geometry=geometry
  mesh.userData.fiberLayer=layer
  const skin=new Float32Array(3*4)
  skin.set([0,1.57,0,0, 2,1.57,0,0, -2,1.57,0,0])
  const bindings=new Float32Array(12*roots),path=new Float32Array(12*stride*roots)
  for(let i=0;i<roots;i++){
    const j=i%2
    bindings.set([j,j,j],i*12)
    bindings[i*12+10]=.004
    for(let k=0;k<stride;k++)path.set([j,j,j],12*(i*stride+k))
  }
  const tex=data=>({value:{image:{data}}})
  state.quality='high'
  state.pose={count:stride*roots,version:1,uniforms:{
    groomSkin:tex(skin),groomBindings:tex(bindings),groomPath:tex(path),
    groomStride:{value:stride},groomScale:{value:1}
  }}
  return {...f,geometry,master:geometry.index,skin,bindings,path}
}

test('paged draw keeps master order and reuses visible pages through motion and restoration',()=>{
  const {prepare,pass,geometry,master,skin,state}=posedLayer('beard')
  assert.ok(prepare())
  const packed=geometry.index,v=packed.version
  assert.notEqual(packed,master)
  assert.equal(geometry.drawRange.count,256*12)
  for(let i=0;i<256;i++)
    assert.deepEqual(packed.array.subarray(12*i,12*i+12),master.array.subarray(24*i,24*i+12))
  pass.restore()
  assert.equal(geometry.index,master)
  assert.equal(geometry.drawRange.count,master.count)
  skin[0]=.02
  state.pose.version++
  prepare()
  assert.equal(geometry.index,packed)
  assert.equal(packed.version,v)
  pass.restore()
  skin[0]=2
  skin[4]=0
  state.pose.version++
  prepare()
  assert.equal(geometry.index,packed)
  assert.equal(packed.version,v+1)
  assert.equal(packed.array[0],master.array[12])
  pass.restore()
  geometry.addEventListener('dispose',()=>assert.equal(geometry.attributes._fiberIndex,packed))
  geometry.dispose()
  assert.equal(geometry.attributes._fiberIndex,undefined)
})

test('conservative bounds keep tip overhangs for both brow knot and corrected beard paths',()=>{
  for(const layer of ['brow','beard']){
    const {prepare,geometry,master,skin,path,bindings}=posedLayer(layer,2)
    if(layer==='brow')path.set([0,0,0],12*5)
    else{
      skin[4]=1.05
      bindings[12+10]=.03
    }
    assert.ok(prepare())
    assert.equal(geometry.index,master)
  }
})

test('offscreen cells still contribute, and diagnostic and restricted ranges stay untouched',()=>{
  const {prepare,camera,pass,mesh,state,skin,geometry,master}=posedLayer('beard')
  skin[0]=3
  assert.equal(prepare(),false)
  assert.ok(fiberInView(camera,mesh))
  assert.equal(geometry.drawRange.count,master.count)
  pass.restore()
  skin[0]=0
  state.pose.version++
  state.fiberDebug.value=1
  assert.ok(prepare())
  assert.equal(geometry.index,master)
  state.fiberDebug.value=0
  geometry.setDrawRange(12,12)
  assert.ok(prepare())
  assert.equal(geometry.index,master)
  assert.deepEqual(geometry.drawRange,{start:12,count:12})
})

test('only changed pages upload, and oversized preview lists fall back to the master draw',()=>{
  const {geometry,master,bindings,skin,prepare,pass,state}=posedLayer('beard',384)
  // The first 128 roots stay put. Swap the other two groups.
  for(let i=0;i<384;i++){
    const j=Math.floor(i/128)
    bindings.set([j,j,j],12*i)
  }
  skin[4]=.5
  prepare()
  const page=geometry.index
  pass.restore()
  skin[4]=2
  skin[8]=-.5
  state.pose.version++
  prepare()
  assert.equal(geometry.index,page)
  assert.deepEqual(page.updateRanges,[{start:128*12,count:128*12}])
  pass.restore()
  master.count=2**21+4
  geometry.drawRange.count=master.count
  state.pose.count=master.count/4
  prepare()
  assert.equal(geometry.index,master)
})
