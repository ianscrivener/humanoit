import {test} from 'node:test'
import assert from 'node:assert/strict'
import {rig} from '../../scripts/qa/shape.mjs'
import {calculate,project} from '../../src/app/models.js'
import {applyPetiteFit} from '../../src/survey/petite-fit.js'
import {createWardrobe,addGarment,editRegion,packWardrobe,normalizeWardrobe} from '../../src/clothing/wardrobe.js'
import sleeves from '../../docs/shirt-sleeves.json' with {type:'json'}
import {createTailored} from '../../src/clothing/tailored.js'
import {packDrape,readDrape,normalizeDrape} from '../../src/clothing/drape.js'

test('bake validation and signed submillimetre encoding',()=>{
  const context={key:'0'.repeat(24),base:[0,0,0],rotations:[0,0,0,1]}
  const record=packDrape(context,[.03002,-.003,-.00001])
  const restored=readDrape(record)
  assert.deepEqual(restored,new Float32Array([.03002,-.003,-.00001]))
  assert.throws(()=>packDrape(context,[Infinity,0,0]))
  assert.throws(()=>packDrape(context,[0]))
  assert.throws(()=>normalizeDrape({...record,offsets:'########'}))
  assert.throws(()=>normalizeDrape({...record,rotations:[NaN,0,0,0]}))
})

const body=await rig()
for(const type of ['sweater','jacket'])test(type+' bake survives garment reload, reposes and invalidates when the cut or cloth changes',()=>{
  const state=applyPetiteFit(project('asian')),model=calculate(body,state)
  const w=createWardrobe(),item=addGarment(w,type),piece=createTailored(body,item,{identity:()=>model})
  piece.update(model,item,0)
  const job=piece.bakeInput()
  const result=job.input.positions.map((v,i)=>i%3===1?v-.003:v)
  assert.ok(job.valid())
  piece.pin(12,true)
  assert.ok(!job.valid())
  piece.reset()
  item.drape=packDrape(job,result)
  const loaded=normalizeWardrobe(packWardrobe(w)).items[0]
  piece.update(model,loaded,0)
  assert.ok(piece.baked)
  assert.ok(piece.positions.every((x,i)=>Math.abs(x-result[i])<1e-6))
  assert.ok(piece.bakeInput().base.every((x,i)=>x===job.base[i]))
  const lowered=calculate(body,{...state,pose:'relaxed'})
  piece.update(lowered,loaded,0)
  assert.ok(piece.baked&&piece.positions.every(Number.isFinite))
  // The poser reuses its position and joint buffers between evaluations.
  calculate(body,state)
  editRegion(loaded,'whole','material','color','#aabbcc')
  piece.update(model,loaded,0)
  assert.ok(piece.baked)
  editRegion(loaded,'bodice','physical','weight',600)
  piece.update(model,loaded,0)
  assert.ok(!piece.baked)
  assert.ok(piece.rest.needed)
  assert.ok(piece.positions.every((x,i)=>Math.abs(x-result[i])<1e-6))
  assert.ok(piece.bakeInput().base.every((x,i)=>x===job.base[i]))
  piece.update(model,item,0)
  assert.ok(piece.baked)
  editRegion(item,'sleeves','fit','ease',10)
  piece.update(model,item,0)
  assert.ok(!piece.baked)
  piece.dispose()
})

test('a skirt bake survives reload and invalidates on pattern edits',async()=>{
  const {createLoose}=await import('../../src/clothing/loose.js')
  const model=calculate(body,applyPetiteFit(project('asian')))
  const w=createWardrobe(),item=addGarment(w,'skirt')
  const piece=createLoose(body,item,model)
  try{
    piece.update(model,item,0)
    const snapshot=piece.bakeInput()
    assert.equal(snapshot.input.input.count,1)
    const positions=Array.from(snapshot.base,v=>v+.001)
    item.drape=packDrape(snapshot,positions)
    const loaded=normalizeWardrobe(packWardrobe(w)).items[0]
    piece.update(model,loaded,0)
    assert.ok(piece.baked)
    assert.ok(piece.cloth.positions.every((v,i)=>Math.abs(v-positions[i])<1e-6))
    editRegion(loaded,'whole','physical','weight',410)
    piece.update(model,loaded,0)
    assert.ok(piece.rest.needed&&!piece.baked)
    assert.ok(piece.cloth.positions.every((v,i)=>Math.abs(v-positions[i])<1e-6))
    const next=piece.bakeInput()
    const replacement=Array.from(next.base,v=>v+.002)
    piece.rest.apply(packDrape(next,replacement))
    piece.update(model,loaded,0)
    assert.ok(!piece.rest.needed)
    assert.ok(piece.cloth.positions.every((v,i)=>Math.abs(v-replacement[i])<1e-6))
    loaded.pattern.panels[0].points[3].x+=3
    piece.update(model,loaded,0)
    assert.ok(!piece.baked)
  }finally{piece.dispose()}
})

test('a sewn sleeve rebases on the new arm pose before a fresh bake',async()=>{
  const {createLoose}=await import('../../src/clothing/loose.js')
  const state=applyPetiteFit(project('asian'))
  const frame=calculate(body,state)
  const item=addGarment(createWardrobe(),'shirt',{pattern:sleeves})
  const piece=createLoose(body,item,frame)
  try{
    piece.update(frame,item,0)
    const first=piece.bakeInput()
    item.drape=packDrape(first,Array.from(first.base))
    piece.update(frame,item,0)
    assert.ok(piece.baked)
    const relaxed=calculate(body,{...state,pose:'relaxed'})
    piece.update(relaxed,item,0)
    assert.ok(!piece.baked&&piece.rest.needed)
    const fresh=createLoose(body,item,relaxed)
    try{
      fresh.update(relaxed,item,0)
      const base=piece.bakeInput().base
      assert.deepEqual(base,fresh.bakeInput().base)
      assert.ok(base.some((v,i)=>Math.abs(v-first.base[i])>.3))
    }finally{fresh.dispose()}
  }finally{piece.dispose()}
})
