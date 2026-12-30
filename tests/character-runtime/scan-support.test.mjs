import test from 'node:test'
import assert from 'node:assert/strict'
import {fitScanPasses} from '../../scripts/character-runtime/scan-support.mjs'
import {decodeScanPasses} from '../../src/conform/custom/regions.js'

const surface={vertexCount:4,originMesh:Float32Array.of(0,0,0, 1,0,0, 1,1,0, 0,1,0),
  triangles:Uint32Array.of(0,1,2,0,2,3)}
const names=['toes_fingers_invert','body_only','toes_fingers']
const values=Float32Array.of(1,.75,.25,0, 0,.5,.5,1, 0,.25,.75,1)

test('private scan transitions are fitted to the active surface, keeping complementary passes and pinned points',()=>{
  const old={masks:values.slice()}
  const {summary,record}=fitScanPasses(surface,names,old)
  assert.deepEqual(old.masks,values)
  assert.equal(summary.count,6)
  assert.equal(record.fields.length,8)
  const result=decodeScanPasses(record,4,names)
  for(const [i,x] of result.entries()){
    if(values[i]===0||values[i]===1)assert.equal(values[i],x)
    else assert.ok(x!==values[i]&&Math.abs(x-values[i])<=2**-23)
  }
  for(let i=0;i<4;i++)assert.equal(result[i],Math.fround(1-result[8+i]))
  result.fill(0)
  assert.notEqual(decodeScanPasses(record,4,names)[0],0)
  assert.deepEqual(decodeScanPasses(old,4,names),values)
  assert.notStrictEqual(decodeScanPasses(old,4,names).buffer,old.masks.buffer)
})

test('invalid hand and foot calibration is rejected before starting a scan worker',()=>{
  const masks=values.slice()
  masks[0]=.9
  assert.throws(()=>fitScanPasses(surface,names,{masks}),/inverse/)
  assert.throws(()=>fitScanPasses({...surface,triangles:[0,1,4]},names,{masks}),/surface/)
  assert.throws(()=>decodeScanPasses({version:2,fields:masks},4,names),/layout/)
  assert.throws(()=>decodeScanPasses({version:1,fields:masks},4,names),/layout/)
  assert.throws(()=>decodeScanPasses({masks:masks.fill(NaN)},4,names),/value/)
})
