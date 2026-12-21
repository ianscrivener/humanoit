import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry} from 'three'
import {bakeOutfit} from '../../src/studio/bake.js'

test('only the opt-in combined studio face and its preview use aperture occlusion',()=>{
  const figure={body:{engine:'epic'},surface:{uniforms:{},attributes:{},attrs:'',assign:''}}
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
