import test from 'node:test'
import assert from 'node:assert/strict'
import {installLashSupport} from '../../scripts/character-runtime/lash-support.mjs'
import {lashLayout} from '../../src/character/lash-layout.js'
import {attachPortrait} from '../../src/character/portrait.js'

// Two disjoint cards sharing a texture rectangle. The upper card has a
// tucked row, with UVs exactly coincident with the exposed root.
function fixture(){
  const layout={strips:[2,3,0,1,4,5,9,8,7,6],stripTop:[1,0],stripCounts:[3,2],lashVariation:1,
    cardvertex:Array.from({length:10},(_,i)=>i),eyeLeft:[],eyeRight:[],teeth:[],toothUV:[],
    cardfaces:[9,7,6,9,6,8,0,2,1,1,2,3,2,4,3,3,4,5],
    carduv:[0,1,1,1,0,1,1,1,0,0,1,0,1,0,0,0,1,1,0,1]}
  const assetLashes=[-1,9,0,1,9,0,-1,10,0,1,10,0,-1,12,1,1,12,1,
    1,4,1,-1,4,1,1,6,0,-1,6,0]
  return {layout,roots:[0,1],rootOffsets:[0,1,2],rootWeights:[1,1],assetLashes,markers:[],mirror:[0,1],
    fit:{gains:[1,1],transform:[1,0,0,0,0,1,0,0,0,0,1,0]},
    gauges:['innerEyes','outerEyes','mouthWidth','lipHeight'].map(id=>({id,a:0,b:1}))}
}
const model=portrait=>({assets:new Map([['model.json',Buffer.from(JSON.stringify({portrait}))]])})

test('atlas components recover folded roots and margins independently of triangle order and scale',()=>{
  const {layout,assetLashes}=fixture()
  const shifted=assetLashes.map(x=>x*3-50)
  const rows=lashLayout(layout,shifted)
  for(const [key,values] of Object.entries(rows))assert.deepEqual(values,layout[key])
})

test('surface-only ribbon metadata reopens with the same guides, UVs, winding and drivers',()=>{
  const portrait=fixture(),m=model(portrait)
  assert.deepEqual(installLashSupport(m),{cards:2,points:10})
  const newer=JSON.parse(m.assets.get('model.json')).portrait
  for(const key of ['strips','stripCounts','stripTop','cardvertex'])assert.ok(!(key in newer.layout))
  const oldHead={patches:[]},newHead={patches:[]}
  attachPortrait(oldHead,portrait)
  attachPortrait(newHead,newer)
  assert.deepEqual(newHead,oldHead)
  assert.throws(()=>installLashSupport(m),/without surface reconstruction/)
  newer.layout.lashSurface=2
  assert.throws(()=>attachPortrait({patches:[]},newer),/surface version/)
})

test('avoid replacing any tables when the geometry cannot recover the old correspondence',()=>{
  const card=fixture()
  card.layout.stripTop.reverse()
  const m=model(card),before=m.assets.get('model.json')
  assert.throws(()=>installLashSupport(m),/Incompatible lash surface stripTop/)
  assert.equal(m.assets.get('model.json'),before)
  const {layout,assetLashes}=fixture()
  assert.throws(()=>lashLayout(layout,assetLashes.map(()=>0)),/margin/)
  layout.cardfaces[0]=65535
  assert.throws(()=>lashLayout(layout,assetLashes),/Invalid lash surface/)
})
