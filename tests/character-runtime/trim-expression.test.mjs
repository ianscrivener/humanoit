import test from 'node:test'
import assert from 'node:assert/strict'
import {readArray} from '../../src/character/arrays.js'
import {evaluateChannels} from '../../src/head/rig.js'
import {installExpressionTrim} from '../../scripts/character-runtime/trim-expression.mjs'

// Two active products straddle a multi-input neck product. Another
// inactive product occupies the last row, with an empty span before it.
function fixture(mutate=()=>{}){
  const offsets=new Uint32Array(809)
  offsets.fill(1,1,2)
  offsets.fill(2,2,264)
  offsets.fill(3,264,265)
  offsets.fill(5,265,266)
  offsets.fill(6,266,808)
  offsets[808]=7
  const head={
    jointControlOffsets:offsets,
    jointChannels:Uint16Array.of(0,1,2,2,4,3,0),
    jointValues:Float32Array.of(1,.5,2,40,12,.25,-50),
    psdRows:Uint16Array.of(263,264,265,264,263,807,265),
    psdCols:Uint16Array.of(0,0,1,808,1,825,1),
    psdValues:Float32Array.of(1,2,1,1,4,1,1),
    tail:Uint16Array.of(12,13)
  }
  mutate(head)
  const face={petiteFrame:{},expressionRefit:{version:1},layerBytes:4,parameters:{}}
  const chunks=[Buffer.of(1,2,3,4)]
  let cursor=4
  for(const [key,array] of Object.entries(head)){
    const type=array instanceof Uint16Array?'u2':array instanceof Uint32Array?'u4':'f4'
    face.parameters[key]=[type,cursor,array.length]
    chunks.push(Buffer.from(array.buffer),Buffer.alloc((4-array.byteLength%4)%4))
    cursor+=Math.ceil(array.byteLength/4)*4
  }
  const assets=new Map([['model.json',Buffer.from(JSON.stringify({face}))],['face.student',Buffer.concat(chunks)]])
  return {head,assets}
}

test('drop entire inactive products and preserve active spans, channel order and evaluation',()=>{
  const {head,assets}=fixture(),prior=structuredClone(head)
  const source=assets.get('face.student')
  const result=installExpressionTrim({head,assets})
  assert.equal(result.removedProducts,2)
  assert.equal(result.removedTerms,3)
  assert.equal(result.removedResponses,3)
  const bytes=assets.get('face.student'),{parameters}=JSON.parse(assets.get('model.json')).face
  assert.equal(bytes.length+result.bytesSaved,source.length)
  assert.deepEqual(source.subarray(0,4),bytes.subarray(0,4))
  const db=Object.fromEntries(Object.entries(parameters).map(([k,ref])=>[k,readArray(bytes,ref)]))
  assert.deepEqual(head,prior)
  assert.deepEqual(db.tail,head.tail)
  assert.deepEqual(db.psdRows,Uint16Array.of(263,265,263,265))
  assert.deepEqual(db.psdCols,Uint16Array.of(0,1,1,1))
  assert.deepEqual(db.jointChannels,Uint16Array.of(0,1,2,3))
  assert.equal(db.jointControlOffsets.length,809)
  assert.equal(db.jointControlOffsets[264],db.jointControlOffsets[265])
  assert.equal(db.jointControlOffsets[807],db.jointControlOffsets[808])
  assert.equal(db.jointControlOffsets[808],4)
  for(const x of [0,.2,.8,1])for(const y of [0,.15,.5,1]){
    const raw=Float32Array.of(x,y)
    assert.deepEqual(evaluateChannels(db,raw),evaluateChannels(head,raw))
  }
  assert.throws(()=>installExpressionTrim({head,assets}),/without expression trimming/)
})

test('reject stale, malformed or already live-only tables before replacing either buffer',()=>{
  for(const [mutate,error] of [
    [h=>h.psdCols[3]=264,/layout/],
    [h=>h.psdCols[3]=826,/layout/],
    [h=>h.jointControlOffsets[808]=2,/layout/],
    [h=>h.psdCols.fill(0),/No inactive/],
    [null,/Stale/]
  ]){
    const model=fixture(mutate??(()=>{})),before=new Map(model.assets)
    if(!mutate)model.head.jointValues[2]=10
    assert.throws(()=>installExpressionTrim(model),error)
    for(const [key,bytes] of before)assert.strictEqual(model.assets.get(key),bytes)
  }
})
