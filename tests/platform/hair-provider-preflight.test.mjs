import test from 'node:test'
import assert from 'node:assert/strict'
import {providerImage} from '../../src/hair-studio/provider-image.js'

const png=(w,h)=>{
 const b=Buffer.alloc(33);b.set([137,80,78,71,13,10,26,10]);b.writeUInt32BE(13,8);b.write('IHDR',12)
 b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);b[24]=8;b[25]=2
 return b
}
test('cloud provider rejects oversized payload before full base64 or raster allocation',async t=>{
 const oldAtob=globalThis.atob,oldImage=globalThis.Image,seen=[]
 globalThis.atob=s=>{seen.push(s.length);return oldAtob(s)}
 globalThis.Image=class {constructor(){throw Error('must not create a decoder')}}
 t.after(()=>{globalThis.atob=oldAtob;globalThis.Image=oldImage})
 await assert.rejects(providerImage('data:image/png;base64,'+'A'.repeat(Math.ceil(19e6/3)*4+4)),/oversized/)
 assert.deepEqual(seen,[])
 const oversized=Buffer.concat([png(7000,7000),Buffer.alloc(2*1024*1024)]).toString('base64')
 await assert.rejects(providerImage('data:image/png;base64,'+oversized),/48 megapixels/)
 assert.equal(seen.length,1);assert.ok(seen[0]<oversized.length)
})
