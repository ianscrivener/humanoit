import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {rig} from '../../scripts/qa/shape.mjs'
import {epicRoot} from '../../services/epic-paths.mjs'
import {definitionPreview,prepareDefinition,athleticKey} from '../../src/epic/definition.js'
import {loadEpicPresets} from '../../src/presets/epic.js'
import {bindRuntime,stateFor} from '../../src/app/runtime.js'
import {normalizeProject} from '../../src/app/storage.js'
import {calculate} from '../../src/app/models.js'

const path=join(epicRoot,'BodySources','Athletic.body')
const local={skip:!existsSync(path)}
test('Petite retains her shape, skeleton and measurement targets at zero',local,async()=>{
  const b=await rig(),state=stateFor('asian','epic')
  const before=calculate(b,state)
  const positions=before.restPositions.slice(),values=before.raw.slice(),targets={...state.targets}
  prepareDefinition(b,readFileSync(path))
  state.detail.muscleDefinition=100
  const full=calculate(b,normalizeProject(state))
  assert.deepEqual(full.raw,values)
  assert.deepEqual(state.targets,targets)
  let core=0,leg=0,arm=0
  for(let i=0;i<b.vertexCount;i++){
    const k=3*i,y=b.anchor[k+1],x=Math.abs(b.anchor[k])
    const d=Math.hypot(...[k,k+1,k+2].map(j=>full.restPositions[j]-positions[j]))
    assert.ok(d<.012)
    if(y>1.46||x>.49||y<.12)assert.equal(d,0)
    if(y>1&&y<1.15&&x<.08&&b.anchor[k+2]>.045)core=Math.max(core,d)
    if(b.regions.thigh[i]>.9)leg=Math.max(leg,d)
    if(b.regions.bicep[i]>.9)arm=Math.max(arm,d)
  }
  assert.ok(core>.003&&leg>.0005&&arm>.0005)
  state.detail.muscleDefinition=0
  assert.deepEqual(calculate(b,state).restPositions,positions)
})
test('definition drags are reversible and leave the fitted body untouched until release',local,async()=>{
  const body=await rig(),state=stateFor('asian','epic')
  prepareDefinition(body,readFileSync(path))
  for(const [start,end] of [[0,100],[100,0],[35,70]]){
    state.detail.muscleDefinition=start
    const m=calculate(body,state),before=m.positions.slice()
    const preview=definitionPreview(body,m,m.positions,start)
    const expected=preview(end).positions.slice()
    assert.notDeepEqual(expected,before)
    assert.deepEqual(preview(start).positions,before)
    assert.deepEqual(preview(end).positions,expected)
    assert.deepEqual(m.positions,before)
    state.detail.muscleDefinition=end
    const final=calculate(body,state)
    let max=0
    for(let i=0;i<expected.length;i++)max=Math.max(max,Math.abs(expected[i]-final.positions[i]))
    assert.ok(max<.0005,'definition preview jump in metres: '+max)
  }
})
test('Athletic is available only to body blending and its offsets survive reopening',local,async()=>{
  const root=await rig(),library=await loadEpicPresets(root)
  const runtime={root,library,athletic:readFileSync(path)}
  const ctx={s:stateFor('asian','epic'),body:root,runtime,library}
  bindRuntime(ctx)
  assert.deepEqual(ctx.presetChoices(),[['asian','Petite'],['anime','Anime'],['evan','Evan']])
  assert.deepEqual(ctx.blendChoices(),[[athleticKey,'Athletic'],['asian','Petite'],['evan','Evan']])
  assert.throws(()=>normalizeProject({...ctx.s,preset:athleticKey}))
  ctx.s.layers=[{region:'Torso',type:'Shape',sources:[{key:athleticKey,weight:.4}]}]
  ctx.s.targets={}
  ctx.s=normalizeProject(ctx.s)
  await ctx.prepareBlend()
  const full=ctx.fitIdentity().restPositions.slice()
  ctx.s.bodyDelta=0
  assert.notDeepEqual(ctx.fitIdentity().restPositions,full)
  ctx.s.bodyDelta=1
  assert.deepEqual(ctx.fitIdentity().restPositions,full)
})
