import test from 'node:test'
import assert from 'node:assert/strict'
import {imageMap} from '../../src/clothing/image-map.js'
import {textureDimensions} from '../../src/clothing/texture-budget.js'
import {decodeMap} from '../../src/clothing/garment-file.js'
import {pngTexture} from '../clothing/texture-fixture.mjs'

test('garment routes reject oversized declarations before createImageBitmap',async t=>{
 const prior=globalThis.createImageBitmap,priorAtob=globalThis.atob,decodes=[],payloads=[]
 globalThis.createImageBitmap=(...args)=>{decodes.push(args);throw Error('must not decode')}
 globalThis.atob=payload=>{payloads.push(payload.length);return priorAtob(payload)}
 t.after(()=>{globalThis.createImageBitmap=prior;globalThis.atob=priorAtob})
 const valid=pngTexture(1,1),b=Buffer.from(valid.split(',')[1],'base64')
 b.writeUInt32BE(100000,16);b.writeUInt32BE(100000,20)
 const huge='data:image/png;base64,'+b.toString('base64')
 await assert.rejects(imageMap(new Blob([b],{type:'image/png'})),/exceeds/)
 assert.throws(()=>textureDimensions(huge),/4096/)
 await assert.rejects(decodeMap(huge.split(',')[1],undefined,{maxSide:512,maxEncoded:1_500_000}),/512/)
 assert.deepEqual(decodes,[])
 const before=payloads.length
 await assert.rejects(decodeMap('A'.repeat(1_500_004),undefined,{maxSide:512,maxEncoded:1_500_000}),/oversized/)
 assert.equal(payloads.length,before)
 assert.deepEqual(textureDimensions(pngTexture(4096,4096)),{width:4096,height:4096})
})
