import test from 'node:test'
import assert from 'node:assert/strict'
import {readCompressed} from '../../src/metahuman/compressed.js'
import {container,decompress,rawHash} from './fixture.mjs'

// Blocks of 1024 bytes: two full ones and a shorter last one.
const raw=new Uint8Array(2500).map((_,i)=>i*7+(i>>8))
const make=options=>container(raw,{exponent:10,...options})

test('the block size exponent and the last block give the block sizes',async()=>{
  let given
  const out=await readCompressed(make(),o=>{given=o;return decompress(o)})
  assert.deepEqual(given.blocks.map(b=>b.rawSize),[1024,1024,452])
  assert(given.blocks.every(b=>b.data.length<b.rawSize))
  assert.equal(given.rawSize,2500)
  assert.deepEqual(given.rawHash,rawHash(raw))
  assert.deepEqual(out.data,raw)
  assert.equal(out.checked,false)
  assert.equal((await readCompressed(make(),async o=>({data:decompress(o),hashChecked:true}))).checked,true)
})

test('blocks stored as they are are copied and only the others are unpacked',async()=>{
  for(const asIs of [[0],[1],[2],[0,2]]){
    let given
    const out=await readCompressed(make({asIs}),o=>{given=o;return {data:decompress(o),hashChecked:true}})
    assert.deepEqual(out.data,raw,asIs.join())
    assert.equal(given.blocks.length,3-asIs.length)
    assert.equal(given.rawSize,given.blocks.reduce((n,b)=>n+b.rawSize,0))
    assert(!('rawHash' in given))
    // The hash is of the whole buffer, which the decompressor never saw.
    assert.equal(out.checked,false)
  }
})

test('a buffer with no compressed block needs no decompressor',async()=>{
  const out=await readCompressed(make({asIs:[0,1,2]}))
  assert.deepEqual(out.data,raw)
  assert.equal(out.checked,null)
  const plain=container(raw,{method:0})
  assert.equal(new DataView(plain.buffer).getUint32(12),1)
  assert.deepEqual((await readCompressed(plain)).data,raw)
})

test('a damaged layout is refused',async()=>{
  const bytes=make()
  const edit=(change,length=bytes.length)=>{
    const a=new Uint8Array(length)
    a.set(bytes.subarray(0,length))
    const v=new DataView(a.buffer)
    v.setBigUint64(24,BigInt(length))
    change(v)
    return readCompressed(a,decompress)
  }
  // The last block claims more than its unpacked size.
  const last=64+4*2,size=new DataView(bytes.buffer).getUint32(last)
  await assert.rejects(edit(v=>v.setUint32(last,size+500),bytes.length+500),/block size/)
  await assert.rejects(edit(v=>v.setUint32(64,0)),/block size/)
  await assert.rejects(edit(()=>{},bytes.length+1),/trailing bytes/)
  await assert.rejects(edit(v=>v.setBigUint64(24,1n)),/stored size/)
  await assert.rejects(edit(v=>v.setUint32(12,2)),/block layout/)
  await assert.rejects(readCompressed(bytes,decompress,2499),/out of range/)
})

test('a failing decompressor is reported',async()=>{
  await assert.rejects(readCompressed(make()),/No decompressor/)
  await assert.rejects(readCompressed(make(),()=>{throw null}),/Decompression failed · null/)
  for(const result of [null,5,[1],new Float32Array(2500),new Uint8Array(2499)])
    await assert.rejects(readCompressed(make(),()=>result),/wrong size/)
})
