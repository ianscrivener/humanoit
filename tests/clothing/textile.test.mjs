import {pngTexture} from './texture-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'

const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default {}'}
  return next(url,ctx)
}})
const {createWardrobe,addGarment,editRegion,resetRegion,packWardrobe,normalizeWardrobe}=await import('../../src/clothing/wardrobe.js')
const {shaderDefaults,createGarmentMaterial,garmentUniforms,updateGarmentMaterial}=await import('../../src/clothing/shader.js')
hooks.deregister()

test('optical textile changes preserve local maps, dye, cut and mechanical settings across saves',()=>{
  const w=createWardrobe()
  const map=pngTexture(1,1)
  for(const type of ['dress','skirt','custom']){
    const item=addGarment(w,type)
    const defaults=structuredClone(item.regions),pattern=structuredClone(item.pattern)
    const {whole,front}=item.regions
    const overrides={color:'#169896',rotation:32,mapScale:8,weaveTiling:7,colorMap:map,normalMap:map,occlusionMap:map}
    for(const [key,value] of Object.entries(overrides))editRegion(item,'front','material',key,value)
    for(const shader of ['fineWoven','brushedKnit','washedTwill']){
      editRegion(item,'whole','material','shader',shader)
      assert.equal(whole.material.color,defaults.whole.material.color)
      assert.equal(whole.material.occlusionMap,'')
      assert.deepEqual(front.material,{...shaderDefaults(shader),...overrides})
      editRegion(item,'front','material','yarnPitch',.5)
      assert.equal(front.material.yarnPitch,.5)
      assert.equal(whole.material.yarnPitch,shaderDefaults(shader).yarnPitch)
      assert.deepEqual(front.physical,defaults.front.physical)
      assert.equal(front.fabric,defaults.front.fabric)
      assert.deepEqual(item.pattern,pattern)
      const packed=packWardrobe(w)
      assert.deepEqual(packed.maps,[map])
      assert.deepEqual(normalizeWardrobe(JSON.parse(JSON.stringify(packed))),w)
    }
    editRegion(item,'front','material','shader','woven')
    assert.equal(front.material.normalMap,map)
    assert.equal(front.material.yarnPitch,undefined)
    resetRegion(item,'whole')
    assert.deepEqual(item.regions,defaults)
  }
})

test('textile tiles are shared, released and independent of library cut and shader precompilation',()=>{
  const build=(type,precompile=false)=>createGarmentMaterial({shader:'fineWoven'},{type,region:'front',precompile})
  const a=build('custom'),b=build('dress'),warm=build('skirt',true)
  const tile=m=>garmentUniforms(m).g_textile.value
  const first=tile(a)
  assert.ok(first?.isDataTexture&&first.generateMipmaps)
  assert.equal(first,tile(b))
  assert.equal(tile(warm),null)
  assert.deepEqual(a.defines,warm.defines)
  let released=0
  first.addEventListener('dispose',()=>released++)
  const version=a.version
  for(const shader of ['brushedKnit','washedTwill']){
    updateGarmentMaterial(a,{shader,yarnPitch:1.1})
    assert.notEqual(tile(a),first)
    assert.equal(tile(a).name,shader)
    assert.equal(garmentUniforms(a).g_yarnPitch.value,1.1)
    assert.equal(a.version,version)
  }
  updateGarmentMaterial(a,{shader:'woven'})
  assert.equal(tile(a),null)
  assert.equal(a.defines.CLOTH_TEXTILE,undefined)
  assert.equal(released,0)
  b.dispose()
  assert.equal(released,1)
  a.dispose();warm.dispose()
})
