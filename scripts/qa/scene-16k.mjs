// Opt-in CPU/memory test: the 16K texture itself uses 1 GiB as RGBA16F.
// Use a compact valid Radiance RLE panorama, not proprietary scene media.
import assert from 'node:assert/strict'
import {decodeBackground} from '../../src/studio/background-texture.js'
import {environmentTexture} from '../../src/studio/environment-texture.js'
import {DataUtils} from 'three'
const width=16384,height=8192
const header=new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y '+height+' +X '+width+'\n')
const row=[2,2,width>>8,width&255]
for(const value of [128,64,32,129]){
  for(let remaining=width;remaining>0;){
    const count=Math.min(127,remaining)
    row.push(128+count,value);remaining-=count
  }
}
const scanline=Uint8Array.from(row),bytes=new Uint8Array(header.length+height*row.length)
bytes.set(header)
for(let y=0;y<height;y++)bytes.set(scanline,header.length+y*row.length)
const original=await decodeBackground(bytes,'hdr',16384)
assert.equal(original.width,width);assert.equal(original.height,height)
assert.equal(original.texture.image.width,8192)
assert.equal(original.texture.image.height,4096)
assert.equal(original.texture.image.data.byteLength,256*1024**2)
const derived=environmentTexture(original.texture,1024)
assert.notEqual(original.texture,derived)
assert.equal(derived.image.width,1024);assert.equal(derived.image.height,512)
const originalValues=Array.from(original.texture.image.data.slice(0,3),DataUtils.fromHalfFloat)
assert.ok(originalValues.every(value=>value>0))
assert.deepEqual(Array.from(derived.image.data.slice(0,3),DataUtils.fromHalfFloat),originalValues)
assert.deepEqual(Array.from(derived.image.data.slice(-4,-1),DataUtils.fromHalfFloat),originalValues)
derived.dispose();original.texture.dispose()
console.log('PASS: 16384 × 8192 Radiance decoded, 8K GPU preview cap enforced, 1K HDR-aware downsample preserves original radiance.')
