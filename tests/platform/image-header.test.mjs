import assert from 'node:assert/strict'
import test from 'node:test'
import {base64ImageHeader,blobImageHeader,dataImageHeader,imageHeaderBytes} from '../../src/platform/image-header.js'

const png=(w,h)=>{
  const b=Buffer.alloc(33)
  b.set([137,80,78,71,13,10,26,10]);b.writeUInt32BE(13,8);b.write('IHDR',12)
  b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);b[24]=8;b[25]=2
  return b
}
const jpeg=(w,h)=>Buffer.from([255,216,255,192,0,11,8,h>>8,h&255,w>>8,w&255,1,1,17,0,255,217])
const webp=(w,h)=>{
  const b=Buffer.alloc(30);b.write('RIFF',0);b.writeUInt32LE(22,4);b.write('WEBPVP8X',8);b.writeUInt32LE(10,16)
  b.writeUIntLE(w-1,24,3);b.writeUIntLE(h-1,27,3);return b
}
const options={maxBytes:24e6,maxSide:4096,maxPixels:4096**2}
test('PNG, JPEG and WebP dimensions are checked from declarations without raster decode',async()=>{
  for(const [format,make] of [['png',png],['jpeg',jpeg],['webp',webp]]){
    const bytes=make(4096,4096),b64=bytes.toString('base64'),type='image/'+format
    assert.deepEqual(base64ImageHeader(b64,options),{width:4096,height:4096,format})
    assert.deepEqual(await blobImageHeader(new Blob([bytes],{type}),{...options,type}),{width:4096,height:4096,format})
    assert.throws(()=>base64ImageHeader(make(4097,4096).toString('base64'),options),/exceeds/)
    await assert.rejects(blobImageHeader(new Blob([make(4096,4097)],{type}),{...options,type}),/exceeds/)
    assert.throws(()=>dataImageHeader('data:image/png;base64,'+jpeg(1,1).toString('base64'),{...options,maxEncoded:24e6}),/Invalid/)
  }
  const animated=webp(1,1);animated[20]=2
  assert.throws(()=>base64ImageHeader(animated.toString('base64'),options),/still/)
})

test('encoded limits checked before atob; valid headers inspect only bounded prefix',async t=>{
  const original=globalThis.atob,calls=[]
  globalThis.atob=s=>{calls.push(s.length);return original(s)};t.after(()=>globalThis.atob=original)
  assert.throws(()=>base64ImageHeader('A'.repeat(64),{maxBytes:16}),/oversized/)
  assert.throws(()=>dataImageHeader('data:image/png;base64,'+'A'.repeat(64),{maxEncoded:32,maxBytes:32}),/oversized/)
  assert.deepEqual(calls,[])
  const oversized=Buffer.concat([png(2**24,1),Buffer.alloc(imageHeaderBytes*2)]).toString('base64')
  assert.throws(()=>base64ImageHeader(oversized,options),/exceeds/)
  assert.equal(calls.length,1);assert.ok(calls[0]<=Math.ceil(imageHeaderBytes/3)*4)
  let sliced=0
  await assert.rejects(blobImageHeader({size:100,slice(){sliced++;throw Error('must not read')}},{maxBytes:10}),/limit/)
  assert.equal(sliced,0)
})
