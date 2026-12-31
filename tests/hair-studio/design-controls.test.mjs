import assert from 'node:assert/strict'
import test from 'node:test'
import {designHair} from '../../src/hair-studio/design/fit.js'
import {envelope,lockFrames} from '../../src/hair-studio/design/sections.js'
import {parseLockRecipe} from '../../src/hair-studio/author.js'
import {commands} from '../../src/automation/design-protocol.js'
import {hairDraft} from '../../scripts/fit/hair-draft.mjs'

const fringe={name:'Fringe',points:[[14,103,36],[63,54,72],[67,-23,72],[72,-110,96]],width:18,depth:6}
const reference={family:'reference',locks:[fringe],front:[[10,-85,85]],profile:[[0,-98,90]],cheek:7}
const sections=[[.22,18,6,0],[.45,34,9,40],[.68,18,6,0]]
test('reports why exact paths ignore row fitting and cheek while allowing curls',()=>{
  const {recipe,controls,...rest}=designHair(reference)
  assert.deepEqual(recipe.locks,[fringe])
  assert.deepEqual(controls.explicit,['Fringe'])
  for(const axis of ['front','profile','cheek'])
    assert.deepEqual(controls[axis],{affected:[],reason:'explicit-paths'})
  assert.equal(controls.curl.reason,'not-requested')
  const output={proposal:crypto.randomUUID(),groups:['Fringe'],controls,...rest,researchOnly:false}
  commands.humanoit_design_hair.outputSchema.parse(output)
  const curled=designHair({...reference,curl:{groups:['Fringe']}})
  assert.deepEqual(curled.controls.curl,{affected:['Fringe']})
  assert.equal(curled.controls.front.reason,'explicit-paths')
})
test('reports the actual names moved by the accepted pass and honors mixed paths',()=>{
  const lock={...fringe,name:'Right frame 1'}
  const spec={family:'bob',locks:[lock],cheek:7}
  const prior=designHair(spec),fit=designHair({...spec,front:[[0,-125,125]]})
  const names=fit.recipe.locks.filter((l,i)=>l.points.some((p,j)=>p[0]!==prior.recipe.locks[i].points[j][0])).map(l=>l.name)
  assert.ok(names.length>0)
  assert.deepEqual(fit.controls.front.affected,names)
  assert.ok(!names.includes(lock.name))
  assert.ok(prior.controls.cheek.affected.length)
  assert.ok(!prior.controls.cheek.affected.includes(lock.name))
  const missing=designHair({...spec,cheek:0,front:[[-830,-45,45]]})
  assert.equal(missing.controls.front.reason,'uncovered')
  assert.equal(missing.controls.cheek.reason,'zero')
})
test('local arc controls preserve root frame, base weight and tip and update the projection',()=>{
  const base=designHair(reference)
  const spec={...reference,locks:[{...fringe,sections}]}
  const edit=designHair(spec)
  const [a,b]=[base,edit].map(plan=>parseLockRecipe(plan.recipe).rows[0])
  assert.equal(a.weight,b.weight)
  const before=lockFrames(a),after=lockFrames(b)
  assert.deepEqual(before[0],after[0])
  assert.deepEqual(before.at(-1),after.at(-1))
  assert.deepEqual(before.map(f=>f.center),after.map(f=>f.center))
  const mid=after.findIndex(f=>f.u>.43)
  assert.ok(after[mid].width>30)
  assert.ok(after[mid].axis.dot(before[mid].axis)<.9)
  assert.notDeepEqual(envelope(a)[mid],envelope(b)[mid])
  assert.notDeepEqual(base.front.after.rows,edit.front.after.rows)
  assert.deepEqual(edit.recipe.locks,spec.locks)
  commands.humanoit_design_hair.inputSchema.parse({design:spec})
})
test('invalid section controls are rejected from MCP and raw lock recipes',()=>{
  for(const rows of [[],[[0,11,6,0]],[[.4,0,6,0]],[[.5,11,6,0],[.3,14,3,0]],[[1,11,6,-182]],[[1.1,11,6,0]]]){
    const locks=[{...fringe,sections:rows}]
    assert.throws(()=>designHair({...reference,locks}))
    assert.throws(()=>parseLockRecipe({version:1,name:'Synthetic',locks}),/Lock recipe/)
  }
})
test('draft geometry names are escaped and the same targets appear in both projections',()=>{
  const spec={...reference,locks:[{...fringe,sections,name:'<cut> & sweep'}]}
  const draft=hairDraft(designHair(spec).recipe,spec)
  assert.match(draft,/&lt;cut&gt; &amp; sweep/)
  assert.doesNotMatch(draft,/<cut>/)
  assert.equal(draft.match(/<polygon /g).length,2)
  assert.match(draft,/cx="-85" cy="-10"/)
  assert.match(draft,/cx="98" cy="0"/)
})

test('live proposal validates path geometry, reports ignored edits and leaves the project untouched',async()=>{
  const {run}=await import('../../src/automation/design.js')
  const ctx={s:{engine:'epic',look:{},attachments:{}}}
  const before=structuredClone(ctx.s)
  const propose=design=>run(ctx,'humanoit_design_hair',{design},{guard(){}})
  const result=await propose(reference)
  commands.humanoit_design_hair.outputSchema.parse(result)
  assert.equal(result.controls.front.reason,'explicit-paths')
  const short={...fringe,points:[[14,103,36],[15,103,36]]}
  await assert.rejects(propose({family:'reference',locks:[short]}),/Invalid lock recipe/)
  assert.deepEqual(ctx.s,before)
})
