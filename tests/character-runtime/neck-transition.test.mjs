import test from 'node:test'
import assert from 'node:assert/strict'
import {neckPortrait} from '../../src/character/neck-transition.js'
import {fitNeckTransition,installNeckTransition} from '../../scripts/character-runtime/neck-transition.mjs'

function fixture(){
  const body={originMesh:Float32Array.of(0,0,0,1,0,0,1,1,0,0,1,0,1,2,0,0,2,0,0,-1,0,1,-1,0),
    quads:Uint32Array.of(0,1,2,3,3,2,4,5,1,0,6,7)}
  const head={mask:Float32Array.of(0,0,.25,.75,1,1)}
  const spec={body:{headCount:6},face:{petiteFrame:[]},portrait:{fit:{gains:[...head.mask],transform:[]}}}
  return {body,head,assets:new Map([['model.json',Buffer.from(JSON.stringify(spec))]])}
}

test('collar refinement stores only transition points and leaves both hard stops intact',()=>{
  const model=fixture(),prior=structuredClone(model.body),oldMask=model.head.mask.slice()
  const read=()=>JSON.parse(model.assets.get('model.json')).portrait
  const old=read()
  assert.equal(neckPortrait(old,model.body.originMesh,6),old)
  const summary=installNeckTransition(model)
  assert.equal(summary.fixed,4)
  assert.equal(summary.changed,2)
  assert.ok(summary.peak>0&&summary.peak<=2**-24)
  const card=read()
  assert.equal(card.fit.gains,undefined)
  assert.deepEqual(card.fit.neckTransition.ids,[2,3])
  const {fit:{gains:w}}=neckPortrait(card,model.body.originMesh,6)
  assert.deepEqual(w.slice(0,2),[0,0])
  assert.deepEqual(w.slice(-2),[1,1])
  assert.ok(w[2]>.25&&w[3]<.75)
  assert.deepEqual(model.head.mask,oldMask)
  assert.deepEqual(model.body,prior)
  assert.throws(()=>installNeckTransition(model),/current Petite collar/)
})

test('collar band rejects stale sources, overlapping ranges and open body seams',()=>{
  const {body,head,assets}=fixture()
  head.mask[1]=.1
  assert.throws(()=>installNeckTransition({body,head,assets}),/current Petite collar/)
  assert.throws(()=>fitNeckTransition(body,head.mask),/Open neck seam/)
  head.mask[1]=0
  body.originMesh[4]=3
  assert.throws(()=>fitNeckTransition(body,head.mask),/Overlapping/)
  body.originMesh[4]=0
  body.originMesh[7]=0
  assert.throws(()=>fitNeckTransition(body,head.mask),/spacing/)
})

test('decoder rejects ambiguous, malformed or detached transition bands',()=>{
  const {body,head}=fixture()
  const source=fitNeckTransition(body,head.mask)
  const decode=(values={},extra={})=>neckPortrait({fit:{neckTransition:{...source,...values},...extra}},body.originMesh,6)
  for(const edit of [{version:0},{weights:[0,.5]},{weights:[.5,1]},{weights:[.5,Infinity]},
    {ids:[-1,2]},{ids:[2,2]},{ids:[3,2]},{ids:[2,9]},{ids:[2]},{split:0},{split:10},{split:NaN}]){
    assert.throws(()=>decode(edit),/neck/)
  }
  assert.throws(()=>decode({},{gains:[]}),/neck/)
})
