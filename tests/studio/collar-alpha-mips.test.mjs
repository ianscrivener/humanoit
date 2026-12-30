import test from 'node:test'
import assert from 'node:assert/strict'
import {premultiplyLayerRGBA,createLayers,layerGLSL} from '../../src/skin/texture-layers.js'

test('collar alpha mips preserve covered pigment and tangent normal',()=>{
  // Two authored covered texels sharing a small mip with two transparent
  // black texels. Include fractional alpha, matching migrated collar edges.
  for(const rgb of [[220,174,135],[128,124,255],[190,190,190]]){
    const raw=new Uint8Array([...rgb,255,...rgb,128,0,0,0,0,0,0,0,0]);
    const premult=premultiplyLayerRGBA(raw.slice());
    const avg=a=>[0,1,2,3].map(c=>(a[c]+a[c+4]+a[c+8]+a[c+12])/4);
    const plain=avg(raw),mip=avg(premult),reconstructed=mip.slice(0,3).map(c=>c*255/mip[3]);
    for(let c=0;c<3;c++){
      assert.ok(Math.abs(reconstructed[c]-rgb[c])<1.1);
      assert.ok(plain[c]<rgb[c]*.6);
    }
    assert.equal(mip[3],plain[3]);
    assert.deepEqual(Array.from(premult.slice(8)),[0,0,0,0,0,0,0,0]);
  }
})

test('only flagged chest channels are reconstructed, independent of other slots',()=>{
  const layer=createLayers();layer.use({indices:{mapChestBaseColor:0,mapChestNormal:1,mapChestCavity:2},premultiplied:{mapChestBaseColor:true,mapChestCavity:true}});
  assert.deepEqual(layer.uniforms.customChestPremult.value.toArray(),[1,0,1]);
  layer.use({indices:{mapChestNormal:0}});
  assert.deepEqual(layer.uniforms.customChestPremult.value.toArray(),[0,0,0]);
  assert.match(layerGLSL,/if\(premult<\.5\)return vec4\(texel.rgb,1\.\);/);
  assert.match(layerGLSL,/texel.rgb\/max\(texel.a,/);
  assert.match(layerGLSL,/min\(chest,customBlend\*texel.a\)/);
  layer.dispose();
})
