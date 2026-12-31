import test from 'node:test'
import assert from 'node:assert/strict'
import {Group, Mesh, BufferGeometry} from 'three'
import {createGarmentMaterial,garmentUniforms,readyGarmentMaps} from '../../src/clothing/shader.js'

// Exercise the actual decoded-image dimension gate and map readiness.
// The image double supplies dimensions only; this is not a GPU-render test.
test('imported garment maps accept 4K dimensions and reject oversized textures',async t=>{
  const prior=globalThis.Image
  globalThis.Image=class {
    set src(uri){
      this.naturalWidth=uri.endsWith('AQ==')?4097:4096
      this.naturalHeight=4096
      queueMicrotask(()=>this.onload())
    }
  }
  t.after(()=>{if(prior===undefined)delete globalThis.Image;else globalThis.Image=prior})
  const group=new Group()
  const material=createGarmentMaterial({shader:'silk',colorMap:'data:image/png;base64,AA=='})
  group.add(new Mesh(new BufferGeometry(),material))
  await readyGarmentMaps(group)
  assert.equal(garmentUniforms(material).g_colorMapSet.value,true)
  const bad=createGarmentMaterial({shader:'silk',colorMap:'data:image/png;base64,AQ=='})
  const rejectGroup=new Group()
  rejectGroup.add(new Mesh(new BufferGeometry(),bad))
  await assert.rejects(readyGarmentMaps(rejectGroup),/garment texture could not load/)
  assert.equal(garmentUniforms(bad).g_colorMapSet.value,false)
  material.dispose();bad.dispose()
})
