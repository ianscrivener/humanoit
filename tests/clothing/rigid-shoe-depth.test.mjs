import test from 'node:test'
import assert from 'node:assert/strict'
import {createGarmentMaterial,updateGarmentMaterial} from '../../src/clothing/shader.js'
const opacityMap='data:image/png;base64,AA=='
test('rigid opaque leather shoes write depth with an opacity cutout',()=>{
  const options={type:'projectProp',region:'shoe'}
  const material=createGarmentMaterial({shader:'leather',opacity:1,opacityMap},options)
  assert.equal(material.transparent,false)
  assert.equal(material.depthWrite,true)
  assert.equal(material.defines.CLOTH_RIGID_SHOE_CUTOUT,1)
  updateGarmentMaterial(material,{shader:'leather',opacity:.5,opacityMap},options)
  assert.equal(material.transparent,true)
  assert.equal(material.depthWrite,false)
  assert.equal(material.defines.CLOTH_RIGID_SHOE_CUTOUT,undefined)
  material.dispose()
})
test('ordinary sheer and mapped fabric remains blended',()=>{
  const m=createGarmentMaterial({shader:'silk',opacity:1,opacityMap},{type:'projectGarment',region:'whole'})
  assert.equal(m.transparent,true)
  assert.equal(m.defines.CLOTH_RIGID_SHOE_CUTOUT,undefined)
  m.dispose()
})

test('explicit opaque cutout keeps woven masks in the depth buffer',()=>{
  const m=createGarmentMaterial({shader:'woven',opacity:1,opacityMap,opacityCutout:true},{type:'projectProp',region:'frill'})
  assert.equal(m.transparent,false)
  assert.equal(m.depthWrite,true)
  assert.equal(m.defines.CLOTH_RIGID_SHOE_CUTOUT,1)
  updateGarmentMaterial(m,{shader:'woven',opacity:1,opacityMap,opacityCutout:false},{type:'projectProp',region:'frill'})
  assert.equal(m.transparent,true)
  assert.equal(m.defines.CLOTH_RIGID_SHOE_CUTOUT,undefined)
  m.dispose()
})

test('project shoe regions get the same cutout depth bias as rigid shoe props',()=>{
  for(const region of ['upper','lining','sole','heel']){
    const options={type:'projectShoes',region}
    const m=createGarmentMaterial({shader:'leather',opacity:1,opacityMap},options)
    assert.equal(m.transparent,false)
    assert.equal(m.depthWrite,true)
    assert.equal(m.polygonOffset,true)
    assert.equal(m.polygonOffsetUnits,-4)
    updateGarmentMaterial(m,{shader:'leather',opacity:.5,opacityMap},options)
    assert.equal(m.transparent,true)
    assert.equal(m.polygonOffset,false)
    m.dispose()
  }
})
