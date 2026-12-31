import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {pngTexture} from './texture-fixture.mjs'
import {createGarmentMaterial,garmentUniforms,readyGarmentMaps,preserveCutoutSampling,updateGarmentMaterial} from '../../src/clothing/shader.js'
test('masked garment alpha remains at source sampling; unrelated same-URI maps retain mips',async t=>{
 const prior=globalThis.Image
 globalThis.Image=class{set src(u){this.naturalWidth=this.naturalHeight=256;queueMicrotask(()=>this.onload())}}
 t.after(()=>{if(prior===undefined)delete globalThis.Image;else globalThis.Image=prior})
 const uri='data:image/png;base64,AA=='
 const shoe=createGarmentMaterial({shader:'leather',opacity:1,opacityMap:uri,roughnessMap:uri},{type:'projectProp',region:'shoe'})
 const lace=createGarmentMaterial({shader:'woven',opacity:1,opacityCutout:true,opacityMap:uri},{type:'projectProp',region:'trim'})
 const blend=createGarmentMaterial({shader:'lace',opacity:.8,opacityMap:uri})
 const group=new T.Group();for(const m of [shoe,lace,blend])group.add(new T.Mesh(new T.BufferGeometry(),m))
 await readyGarmentMaps(group)
 const u=garmentUniforms(shoe),l=garmentUniforms(lace),b=garmentUniforms(blend)
 assert.equal(u.g_opacityMap.value,l.g_opacityMap.value)
 for(const tex of [u.g_opacityMap.value,l.g_opacityMap.value]){assert.equal(tex.generateMipmaps,false);assert.equal(tex.minFilter,T.LinearFilter)}
 assert.notEqual(u.g_opacityMap.value,u.g_roughnessMap.value)
 assert.equal(u.g_roughnessMap.value.generateMipmaps,true);assert.equal(b.g_opacityMap.value.generateMipmaps,true)
 for(const m of [shoe,lace,blend])m.dispose()
})
test('portable packed cutout sampler disables destructive mip averaging',()=>{
 const tex=preserveCutoutSampling(new T.Texture());assert.equal(tex.generateMipmaps,false);assert.equal(tex.minFilter,T.LinearFilter);assert.equal(tex.magFilter,T.LinearFilter);tex.dispose()
})
test('actual portable material carries cutout alpha and non-mip sampler',async t=>{
 const {garmentMaterials}=await import('../../src/clothing/export.js')
 const prior=globalThis.document
 globalThis.document={createElement(){
  const canvas={width:1,height:1};let pixels=new Uint8ClampedArray([255,255,255,255])
  const ctx={drawImage(img){pixels=Uint8ClampedArray.from(img.data||[255,255,255,255])},getImageData(){return {data:pixels.slice()}},fillRect(){pixels.fill(255)},putImageData(im){pixels=im.data.slice()}}
  canvas.getContext=()=>ctx;canvas.pixels=()=>pixels;return canvas
 }}
 t.after(()=>{if(prior===undefined)delete globalThis.document;else globalThis.document=prior})
 const src=createGarmentMaterial({shader:'leather',opacity:1,opacityMap:'data:image/png;base64,AA==',weaveNormalStrength:0,weaveContrast:0},{type:'projectProp',region:'shoe'})
 const u=garmentUniforms(src);const mask=new T.DataTexture(Uint8Array.of(0,0,0,255,255,0,0,255),2,1);u.g_opacityMap.value=mask;u.g_opacityMapSet.value=true
 const g=new T.BufferGeometry();const materials=garmentMaterials(),m=materials.portable(src,g)
 assert.equal(m.alphaTest,.5);assert.equal(m.transparent,false);assert.equal(m.depthWrite,true)
 assert.equal(m.map.generateMipmaps,false);assert.equal(m.map.minFilter,T.LinearFilter)
 assert.deepEqual([...m.map.image.pixels()],[255,255,255,0,255,255,255,255])
 materials.dispose();src.dispose();mask.dispose()
})
test('changing the opacity sampler role releases the old cache binding and keeps a shared role only while used',async t=>{
 const prior=globalThis.Image
 globalThis.Image=class{set src(u){this.naturalWidth=this.naturalHeight=8;queueMicrotask(()=>this.onload())}}
 t.after(()=>{if(prior===undefined)delete globalThis.Image;else globalThis.Image=prior})
 const uri=pngTexture(8,8,17),options={type:'projectProp',region:'trim'}
 const blend={shader:'woven',opacity:.8,opacityMap:uri},cutout={...blend,opacity:1,opacityCutout:true}
 const material=createGarmentMaterial(blend,options),group=new T.Group()
 group.add(new T.Mesh(new T.BufferGeometry(),material))
 await readyGarmentMaps(group)
 const old=garmentUniforms(material).g_opacityMap.value
 let disposed=0;old.addEventListener('dispose',()=>disposed++)
 updateGarmentMaterial(material,cutout,options)
 assert.equal(disposed,1)
 await readyGarmentMaps(group)
 const masked=garmentUniforms(material).g_opacityMap.value
 assert.notEqual(masked,old);assert.equal(masked.generateMipmaps,false)
 const second=createGarmentMaterial(cutout,options)
 group.add(new T.Mesh(new T.BufferGeometry(),second))
 await readyGarmentMaps(group)
 assert.equal(garmentUniforms(second).g_opacityMap.value,masked)
 let maskDisposed=0;masked.addEventListener('dispose',()=>maskDisposed++)
 updateGarmentMaterial(material,blend,options)
 await readyGarmentMaps(group)
 assert.equal(maskDisposed,0)
 assert.notEqual(garmentUniforms(material).g_opacityMap.value,masked)
 assert.equal(garmentUniforms(material).g_opacityMap.value.generateMipmaps,true)
 second.dispose();assert.equal(maskDisposed,1)
 material.dispose();for(const x of group.children)x.geometry.dispose()
})
