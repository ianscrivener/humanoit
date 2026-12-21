import assert from 'node:assert/strict'
import test from 'node:test'
import {copyForHistory,meshComparison,restoreHistory,sameComparison} from '../../src/clothing/mesh-snapshot.js'
import {versionOf} from '../../src/automation/outfit.js'

const part=s=>s.wardrobe.items[0].geometry.parts[0]
const fixture=()=>({
  look:{clothing:true,shade:'studio'},
  wardrobe:{selected:'badge',items:[{id:'badge',type:'projectProp',visible:true,
    regions:{whole:{material:{color:'#765432'},fit:{offset:2}}},
    geometry:{version:1,anchor:'spine_03',parts:[
      {region:'pin',positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2],uv:[0,0,1,0,0,1]},
      {region:'back',positions:[0,0,1,1,0,1,0,1,1],indices:[2,1,0]}
    ]}}]}
})
test('90 edits retain one immutable copy per mesh buffer and independent controls',()=>{
  const state=fixture()
  const stack=Array.from({length:90},(_,i)=>{
    state.wardrobe.items[0].regions.whole.fit.offset=i
    return copyForHistory(state)
  })
  const [first]=stack
  assert.equal(first.wardrobe.items[0].regions.whole.fit.offset,0)
  assert.equal(stack.at(-1).wardrobe.items[0].regions.whole.fit.offset,89)
  for(const key of ['positions','indices','uv']){
    assert.equal(new Set(stack.map(s=>part(s)[key])).size,1)
    assert.notEqual(part(first)[key],part(state)[key])
    assert.throws(()=>{part(first)[key][0]=3},TypeError)
  }
  assert.deepEqual(stack.at(-1),state)
  assert.deepEqual(structuredClone(stack.at(-1)),state)
})
test('undo, redo and in-place changes preserve earlier geometry and restore writable data',()=>{
  const live=fixture(),before=copyForHistory(live)
  part(live).positions[0]=4
  const after=copyForHistory(live)
  assert.equal(part(before).positions[0],0)
  assert.notEqual(part(after).positions,part(before).positions)
  assert.equal(part(after).uv,part(before).uv)
  const undo=restoreHistory(before)
  assert.deepEqual(undo,fixture())
  assert.equal(part(copyForHistory(undo)).indices,part(before).indices)
  part(undo).indices.reverse()
  const redo=restoreHistory(after)
  assert.deepEqual(redo,live)
  part(redo).uv[0]=3
  assert.deepEqual(part(after).uv,[0,0,1,0,0,1])
  assert.deepEqual(part(before).indices,[0,1,2])
})
test('equal replacements compare by value and every buffer and metadata edit invalidates outfit versions',()=>{
  const ctx={s:fixture()}
  let version=versionOf(ctx),previous=meshComparison(ctx.s)
  ctx.s.wardrobe=structuredClone(ctx.s.wardrobe)
  assert.equal(versionOf(ctx),version)
  assert.ok(sameComparison(previous,meshComparison(ctx.s)))
  for(const mutate of [
    p=>p.positions[3]++,p=>p.indices.reverse(),p=>p.uv[0]++,p=>delete p.uv,
    p=>p.region='strap',()=>ctx.s.wardrobe.items[0].visible=false,()=>ctx.s.look.clothing=false
  ]){
    mutate(part(ctx.s))
    const next=meshComparison(ctx.s)
    assert.equal(sameComparison(previous,next),false)
    assert.notEqual(versionOf(ctx),version)
    previous=next
    version=versionOf(ctx)
  }
})
test('ordinary documents and layers without imported meshes still clone by value',()=>{
  for(const doc of [{look:{}},{wardrobe:{items:[{id:'shirt',regions:{}}]}}]){
    const snapshot=copyForHistory(doc)
    assert.deepEqual(snapshot,doc)
    assert.notEqual(snapshot.look??snapshot.wardrobe,doc.look??doc.wardrobe)
    assert.ok(sameComparison(meshComparison(doc),meshComparison(snapshot)))
  }
})
