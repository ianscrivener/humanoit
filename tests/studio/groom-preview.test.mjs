import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {groomMasks,groomPortraits,previewTile} from '../../src/studio/groom-preview.js'

test('mask preview keeps fractional shaft coverage and combined shaved roots at independent resolutions',()=>{
  const tile={coverage:[0,.25]}
  const strand={uv:{u:.375,v:.875}},cut={uv:{u:.875,v:.375}}
  const groom={
    atlas:{size:8,each:fn=>fn(tile,1,4,6)},
    hairs:[strand,strand,{uv:null}],retained:[cut],
    descriptor:{rootSize:4,footprintPx:1}
  }
  const {coverage,roots}=groomMasks(groom)
  assert.equal(coverage.length,64)
  assert.equal(coverage[6*8+4],16384)
  assert.equal(coverage.filter(Boolean).length,1)
  assert.equal(roots.length,16)
  assert.equal(roots[1],255)
  assert.equal(roots[2*4+3],255)
  assert.equal(roots.filter(Boolean).length,2)
  const shaved=groomMasks({...groom,hairs:[],atlas:{size:8,each(){}}})
  assert.equal(shaved.coverage.some(Boolean),false)
  assert.equal(shaved.roots[2*4+3],255)
})

test('invalid preview input fails before geometry allocation',()=>{
  const stage={figure:{body:{engine:'epic'}},renderer:{capabilities:{maxTextureSize:4096}},look:{faceFidelity:true}}
  assert.throws(()=>previewTile(stage,2049),/texture size/)
  assert.throws(()=>previewTile(stage,4096),/smaller tile/)
  stage.look.fiberOutput='none'
  assert.throws(()=>previewTile(stage,2048),/Enable facial hair/)
  stage.look.fiberOutput='strands'
  stage.look.fiberBakeGroup='oops'
  assert.throws(()=>previewTile(stage,2048),/fiberBakeGroup/)
})

test('failed offscreen render restores the target and shadow request and disposes only preview resources',()=>{
  const previous={},released=[]
  let target=previous
  const renderer={
    shadowMap:{needsUpdate:false},getRenderTarget:()=>target,setRenderTarget:v=>{target=v},
    render(scene,camera){
      assert.notEqual(target,previous)
      assert.notEqual(camera,stage.camera)
      assert.equal(renderer.shadowMap.needsUpdate,true)
      target.addEventListener('dispose',()=>released.push('target'))
      const material=scene.children.find(c=>c.isMesh).material
      assert.equal(material.aoMap,material.roughnessMap)
      for(const key of ['map','roughnessMap','normalMap'])
        material[key].addEventListener('dispose',()=>released.push(key))
      material.addEventListener('dispose',()=>released.push('material'))
      throw Error('Interrupted draw')
    }
  }
  const anchor=[0,1.5,0, .02,1.5,0, 0,1.6,0]
  const face=new T.Group(),eye=new T.Mesh()
  face.add(eye)
  eye.material.addEventListener('dispose',()=>released.push('live'))
  const stage={renderer,look:{},camera:new T.PerspectiveCamera(),figure:{
    body:{anchor,baseIndex:[0,1,2]},mesh:new T.Mesh(),portrait:{face}
  }}
  stage.camera.position.set(0,1.5,1)
  stage.camera.updateMatrixWorld()
  const projection=stage.camera.projectionMatrix.clone()
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(anchor,3))
  geometry.setAttribute('uv',new T.Float32BufferAttribute([0,0,.5,0,0,1],2))
  geometry.setIndex([0,1,2])
  const maps=Array.from({length:3},()=>new Uint8Array(4))
  assert.throws(()=>groomPortraits(stage,geometry,{maps,w:1,h:1}),/Interrupted draw/)
  assert.equal(target,previous)
  assert.equal(renderer.shadowMap.needsUpdate,false)
  assert.equal(eye.parent,face)
  assert.ok(projection.equals(stage.camera.projectionMatrix))
  assert.deepEqual(released.sort(),['map','material','normalMap','roughnessMap','target'])
})
