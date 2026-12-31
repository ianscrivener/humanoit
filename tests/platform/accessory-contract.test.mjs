import test from 'node:test'
import assert from 'node:assert/strict'
import {fixtures,makeKit,archetypes} from '../../src/accessories/catalog.mjs'
import {validateAccessory,validateSet,encodeSet,decodeSet} from '../../src/accessories/contract.mjs'

test('non-destructive v1 roundtrip, hidden state, labels, transform, keys and zones',()=>{
  const set=fixtures()
  set[2].motion.sourceRate=.82
  set[2].motion.socketFlap=17
  set[2].motion.sourceGain=.25
  set[2].mounts=[{part:set[2].parts[0].name,center:[0,0,0],radius:.015}]
  set[1].tracks=[{joint:1,times:[0,1],values:[0,0,0,1,0,1,0,0]}]
  set[0].visible=false
  set[1].offset=[.04,.02,-.15]
  const saved=structuredClone(set)
  const copy=decodeSet(encodeSet(set))
  assert.deepEqual(copy,saved)
  assert.deepEqual(set,saved)
  for(const k of archetypes){
    const items=makeKit(k)
    assert.deepEqual(decodeSet(encodeSet(items)),items)
  }
})
test('reject duplicate identities, unknown anchors and changed texture sources',()=>{
  const [a]=fixtures()
  assert.throws(()=>validateSet([a,a]),/duplicate id/)
  assert.throws(()=>validateSet([a],{},['other']),/anchor/)
  a.source={name:'part.glb',slot:'outer',sha256:'f'.repeat(64)}
  a.parts[0].material.mapImage=1
  const refs={outer:{id:a.source.sha256}}
  const saved=encodeSet([a],refs)
  assert.throws(()=>decodeSet(saved,{outer:{id:'e'.repeat(64)}}),/source/)
  assert.deepEqual(decodeSet(saved,refs),[a])
})
test('bad data never falls back to a body weight or silently normalizes',()=>{
  for(const bad of [
    x=>x.joints[1].parent=1,x=>x.joints[0].parent=1,x=>x.joints[1].name=x.joints[0].name,
    x=>x.joints[1].quaternion=[0,0,0,0], x=>x.parts[0].weights[0]=NaN,
    x=>x.parts[0].weights.splice(0,4,0,0,0,0),x=>x.parts[0].joints[0]=800,
    x=>x.parts[0].positions[1]=Infinity,x=>x.parts[0].indices[2]=13e8,
    x=>x.scale[2]=0,x=>x.parts[0].material.map='https://example.invalid/image.png',
    x=>x.motion.sourceGain=1.5,x=>x.motion.sourceRate=0,
    x=>x.mounts=[{center:[0,0,0],radius:1}], x=>x.source.slot='head',
    x=>x.tracks=[{joint:0,times:[1,0],values:[0,0,0,1,0,0,0,1]}]
  ]){
    const x=fixtures()[1]
    bad(x)
    assert.throws(()=>validateAccessory(x),/Invalid accessory/)
  }
})
test('the same layer can be removed, restored and independently hidden without changing siblings',()=>{
  const items=fixtures()
  const history=[encodeSet(items)]
  items[2].visible=false
  history.push(encodeSet(items))
  const undo=decodeSet(history[0]),redo=decodeSet(history[1])
  assert.equal(undo[2].visible,true)
  assert.equal(redo[2].visible,false)
  assert.deepEqual(undo.slice(0,2),redo.slice(0,2))
})
