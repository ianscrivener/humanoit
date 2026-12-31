import test from 'node:test'
import assert from 'node:assert/strict'
import {preserveAccessoryImages} from '../../src/accessories/images.mjs'

const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const fixture=()=>({
  nodes:[{mesh:0},{mesh:1,extras:{accessory:{id:'a',name:'web'}}}],
  meshes:[0,1].map(material=>({primitives:[{material}]})),
  materials:[{}, {pbrMetallicRoughness:{baseColorTexture:{index:1}},normalTexture:{index:2}}],
  textures:[0,1,2].map(source=>({source})),
  images:[0,1,2].map(bufferView=>({bufferView,mimeType:'image/jpeg'})),
  bufferViews:[0,1,2].map(()=>({byteLength:1}))
})
const apply=(material)=>preserveAccessoryImages([{id:'a',parts:[{name:'web',material}]}])
test('repack restores exact base and normal bytes, preserving body contents',()=>{
  const json=fixture(), chunks=[0,1,2].map(v=>Uint8Array.of(v)), first=chunks[0]
  apply({map:png,normalMap:png})(json,chunks)
  assert.equal(chunks[0],first)
  for(const i of [1,2]){
    assert.equal(Buffer.from(chunks[i]).toString('base64'),png.split(',')[1])
    assert.equal(json.bufferViews[i].byteLength,chunks[i].length)
    assert.equal(json.images[i].mimeType,'image/png')
  }
})
test('reject a missing image or an ambiguous material mapping',()=>{
  const json=fixture()
  assert.throws(()=>apply({map:png})(json,[]),/Missing exported/)
  json.textures[2].source=1
  assert.throws(()=>apply({map:png,normalMap:'data:image/jpeg;base64,aQ=='})(json,[[],[]]),/share one/)
  json.nodes[1].extras.accessory.id='wrong'
  assert.throws(()=>apply({map:png})(json,[]),/Missing accessory/)
})
