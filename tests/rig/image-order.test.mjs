import test from 'node:test'
import assert from 'node:assert/strict'
import {chunks,writeGlb,compactGlb} from '../../src/rig/sparse.js'

function example(reverse){
  const a=[9,8,7,6],b=[5,4,3,2,1,0,0,0],extra=[11,12,13,14]
  const data=reverse?[b,extra,a]:[a,extra,b]
  let byteOffset=0
  const bufferViews=data.map(({length:byteLength})=>{
    const view={buffer:0,byteLength,byteOffset}
    byteOffset+=byteLength
    return view
  })
  const json={buffers:[{byteLength:byteOffset}],bufferViews,
    images:(reverse?[2,0,2]:[0,2,0]).map(bufferView=>({bufferView,mimeType:'image/png'})),
    textures:[{sampler:0,source:1},{sampler:2,source:0},{sampler:1,source:2}],
    nodes:[{children:[1]},{skin:0}],scenes:[{nodes:[0]}],meshes:[]}
  return writeGlb(json,Uint8Array.from(data.flat()))
}

test('fidelity GLBs retain texture sources and custom data despite image encoding order',()=>{
  for(const posed of [true,false]){
    const run=reverse=>compactGlb(example(reverse),{posed,orderTextures:true})
    const out=run(true)
    assert.deepEqual(out,run(false))
    const {json,bin}=chunks(out)
    const first=id=>bin[json.bufferViews[id].byteOffset]
    const images=json.textures.map(({source,sampler})=>[sampler,first(json.images[source].bufferView)])
    assert.deepEqual(images,[[0,5],[2,9],[1,9]])
    assert.equal(first(1),11)
    assert.deepEqual(json.scenes[0].nodes,posed?[0]:[0,1])
  }
})
