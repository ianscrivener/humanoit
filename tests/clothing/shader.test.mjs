import test from 'node:test'
import assert from 'node:assert/strict'
import {DoubleSide,FrontSide,ShaderLib} from 'three'
import {createWardrobe,addGarment,packWardrobe,normalizeWardrobe} from '../../src/clothing/wardrobe.js'
import {applySheerKnit} from '../../src/clothing/stocking-material.js'
import {
  createGarmentMaterial,updateGarmentMaterial,garmentUniforms,
  normalizeMaterial,shaderDefaults,materialControls,shaderOptions
} from '../../src/clothing/shader.js'

test('sheer knit preserves fit and contact and serializes separate toe and heel materials',()=>{
  const wardrobe=createWardrobe(),item=addGarment(wardrobe,'stocking',{side:'left'})
  item.regions.band.contact.enabled=false
  item.regions.whole.fit.stretch=105
  item.regions.toe.damage.threshold=171
  const before=structuredClone(item)
  assert.equal(applySheerKnit(item),item)
  assert.equal(item.side,'left')
  assert.deepEqual(item.regions.band,before.regions.band)
  const {leg,heel,toe}=item.regions
  assert.ok(leg.material.opacity<toe.material.opacity&&toe.material.opacity<heel.material.opacity)
  for(const name of ['whole','leg','heel','toe']){
    const {material,...other}=item.regions[name]
    assert.deepEqual({...other,material:before.regions[name].material},before.regions[name])
    assert.equal(material.frostFootCoverage,.889)
    assert.equal(material.frostBodyCoverage,.829)
    assert.equal(material.weaveTiling,12)
    assert.equal(material.pearlGrainScale,572)
    assert.equal(material.color,leg.material.color)
  }
  toe.material.color='#111111'
  assert.notEqual(toe.material.color,leg.material.color)
  assert.deepEqual(normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(wardrobe)))),wardrobe)
})

test('every inspector parameter round trips on its own material family',()=>{
  for(const [shader] of shaderOptions){
    const fields=materialControls(shader).flatMap(group=>group.fields)
    const defaults=shaderDefaults(shader)
    assert.deepEqual(Object.keys(defaults).sort(),['shader',...fields.map(f=>f.key)].sort())
    assert.deepEqual(normalizeMaterial(JSON.parse(JSON.stringify(defaults))),defaults)
    for(const field of fields){
      const {key,type,min,max}=field
      const value=type==='number'?(min+max)/2:type==='boolean'?!defaults[key]:
        type==='color'?'#990012':'data:image/png;base64,AA=='
      assert.equal(normalizeMaterial({shader,[key]:value})[key],value,shader+'/'+key)
    }
  }
  const a=shaderDefaults('hosiery'),b=shaderDefaults('silk')
  assert.equal(a.weaveNormalStrength,.845)
  assert.equal(a.pearlPullEdgeWidth,.0122)
  assert.equal(a.frostFootCoverage,.889)
  assert.equal(b.secondaryShift,-.135)
  assert.equal(b.primarySmoothness,.445)
  assert.ok(!('pearlStrength' in b))
  assert.ok(!('detailTiling' in a))
})

test('material imports accept bounded inline images and finite numeric settings only',()=>{
  const m=normalizeMaterial({
    shader:'constructor',color:'bad',primaryShift:-10,opacity:Infinity,roughness:32,
    normalMap:'https://example.org/texture.png',colorMap:'data:image/svg+xml;base64,AA==',
    detailNormal:'data:image/png;base64,'+'A'.repeat(24000000),opacityMap:'data:image/webp;base64,AA==',
    twoSided:0,bad:42
  },{shader:'silk',color:'#123456',opacity:.45})
  assert.equal(m.shader,'silk')
  assert.equal(m.color,'#123456')
  assert.equal(m.opacity,.45)
  assert.equal(m.roughness,1)
  assert.equal(m.primaryShift,-1)
  assert.equal(m.twoSided,true)
  assert.equal(m.normalMap,'')
  assert.equal(m.colorMap,'')
  assert.equal(m.detailNormal,'')
  assert.equal(m.opacityMap,'data:image/webp;base64,AA==')
  assert.ok(!('bad' in m))
})

test('wool panels share a generated yarn tile and release it after the last use',()=>{
  const sleeve=createGarmentMaterial({shader:'wool'})
  const cuff=createGarmentMaterial({shader:'wool',woolStripe:true,woolRepeat:16})
  const yarn=garmentUniforms(cuff).g_woolLoops.value
  assert.ok(yarn.isDataTexture&&yarn.generateMipmaps)
  assert.equal(garmentUniforms(sleeve).g_woolLoops.value,yarn)
  assert.equal(garmentUniforms(sleeve).g_woolRepeat.value,64)
  assert.equal(garmentUniforms(cuff).g_woolRepeat.value,16)
  let released=0
  yarn.addEventListener('dispose',()=>released++)
  updateGarmentMaterial(sleeve,{shader:'wool',woolFade:415})
  assert.equal(garmentUniforms(sleeve).g_woolLoops.value,yarn)
  assert.equal(garmentUniforms(sleeve).g_woolFade.value,415)
  updateGarmentMaterial(cuff,{shader:'woven'})
  assert.equal(garmentUniforms(cuff).g_woolLoops.value,null)
  assert.ok(!cuff.defines.CLOTH_WOOL)
  assert.equal(released,0)
  sleeve.dispose()
  cuff.dispose()
  assert.equal(released,1)
})

test('only fitted stockings get a constant depth bias and still test against foreground objects',()=>{
  const settings=shaderDefaults('hosiery')
  for(const type of ['stocking','ribbon','skirt','custom']){
    const m=createGarmentMaterial(settings,{type})
    updateGarmentMaterial(m,{...settings,opacity:.5},{type})
    assert.equal(m.polygonOffset,type==='stocking')
    assert.equal(m.polygonOffsetFactor,0)
    if(type==='stocking')assert.ok(m.polygonOffsetUnits<0)
    assert.equal(m.depthTest,true)
    assert.equal(m.depthWrite,false)
    assert.equal(m.opacity,.5)
    m.dispose()
  }
})

test('material updates track region edits without mutating the shared preset or other regions',()=>{
  const settings=shaderDefaults('hosiery')
  const leg=createGarmentMaterial(settings,{region:'leg'})
  const foot=createGarmentMaterial(settings,{region:'toe'})
  const shader={...ShaderLib.standard,uniforms:{}}
  leg.onBeforeCompile(shader)
  assert.ok(shader.vertexShader.includes('vFabricState=vec4(strain,damage,contact,lift)'))
  assert.ok(shader.fragmentShader.includes('RE_Direct clothDirect'))
  assert.equal(shader.uniforms.g_regionFoot.value,0)
  assert.equal(garmentUniforms(foot).g_regionFoot.value,1)
  const version=leg.version
  settings.weaveTiling=33
  settings.color='#ab56ef'
  updateGarmentMaterial(leg,settings)
  assert.equal(leg.color.getHex(),0xab56ef)
  assert.equal(leg.version,version)
  assert.equal(shader.uniforms.g_weaveTiling.value,33)
  assert.equal(garmentUniforms(foot).g_weaveTiling.value,12)
  assert.equal(leg.depthWrite,false)
  updateGarmentMaterial(leg,settings,{diagnostic:'damage'})
  assert.equal(leg.transparent,false)
  assert.equal(shader.uniforms.g_diagnostic.value,3)
  updateGarmentMaterial(leg,settings,{diagnostic:'none'})
  assert.equal(leg.transparent,true)
  assert.equal(leg.opacity,settings.opacity)
  updateGarmentMaterial(leg,{shader:'silk',twoSided:false})
  assert.equal(leg.side,FrontSide)
  updateGarmentMaterial(leg,{shader:'woven'})
  assert.equal(leg.side,DoubleSide)
  assert.equal(leg.depthWrite,true)
  assert.equal(leg.transparent,false)
  leg.dispose()
  foot.dispose()
  assert.equal(garmentUniforms(leg),undefined)
})

test('only pleated woven panels share the twill, and changing fabric releases it',()=>{
  const a=createGarmentMaterial({shader:'woven'},{pleated:true})
  const b=createGarmentMaterial({shader:'woven'},{pleated:true})
  const other=createGarmentMaterial({shader:'woven',stripedHem:true})
  const tile=garmentUniforms(a).g_twill.value
  assert.equal(garmentUniforms(b).g_twill.value,tile)
  assert.ok(tile.generateMipmaps&&tile.anisotropy>1)
  assert.equal(garmentUniforms(other).g_twill.value,null)
  let released=0
  tile.addEventListener('dispose',()=>released++)
  updateGarmentMaterial(a,{shader:'satin'})
  assert.equal(garmentUniforms(a).g_twill.value,null)
  assert.equal(a.defines.CLOTH_TWILL,undefined)
  assert.equal(released,0)
  b.dispose()
  assert.equal(released,1)
  a.dispose()
  other.dispose()
})
