import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,Float32BufferAttribute} from 'three'
import {bakeOutfit} from '../../src/studio/bake.js'

test('only the opt-in combined studio face and its preview use aperture occlusion',()=>{
  const features=new Float32BufferAttribute([1,0,1,0],4)
  const figure={body:{uvTiles:['Front','Back'],baseIndex:[0]},surface:{uniforms:{},attributes:{features},attrs:'',assign:''}}
  const look={faceFidelity:true,shade:'studio'}
  const geometry=new BufferGeometry()
  let enabled
  const renderer={
    capabilities:{maxTextureSize:8192},getRenderTarget(){},setRenderTarget(){},
    getClearAlpha(){},getClearColor(){},setClearColor(){},
    render(mesh){enabled=mesh.material.uniforms.bakeAperture.value},
    readRenderTargetPixels(target,x,y,w,h,pixels){pixels.fill(255)}
  }
  const bake=options=>bakeOutfit({look,figure,renderer},geometry,32,options)
  assert.equal(bake().aoMap,null)
  assert.equal(enabled,false)
  features.setY(0,1)
  const combined=bake()
  assert.equal(enabled,true)
  assert.ok(combined.aoMap)
  assert.equal(combined.aoMap,combined.roughnessMap)
  bake({tile:0,preview:true})
  assert.equal(enabled,true)
  for(const tile of [0,1]){
    assert.equal(bake({tile}).maps.length,4)
    assert.equal(enabled,false)
  }
  look.shade='clay'
  assert.equal(bake().aoMap,null)
  assert.equal(enabled,false)
  look.shade='studio'
  look.renderStyle='anime'
  assert.equal(bake().aoMap,null)
  assert.equal(enabled,false)
  delete look.renderStyle
  look.faceFidelity=false
  assert.equal(bake().aoMap,null)
  assert.equal(enabled,false)
  bake({tile:0,preview:true})
  assert.equal(enabled,false)
})
