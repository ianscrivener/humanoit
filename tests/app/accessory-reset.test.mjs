import assert from 'node:assert/strict'
import {test} from 'node:test'
import {restoreTab,resetPoint} from '../../src/app/reset.js'
import {project} from '../../src/app/models.js'
import {bundle,readProject} from '../../src/app/storage.js'
import {fixtures} from '../../src/accessories/catalog.mjs'

test('Clothing Reset restores saved accessories including an empty save and keeps undo snapshots',async()=>{
  const initial=project('neutral')
  const current={...structuredClone(initial),accessories:fixtures()}
  const undo=structuredClone(current)
  const reset=restoreTab(structuredClone(current),resetPoint(initial).state,'Clothing','Accessories')
  assert.deepEqual(reset.accessories??[],[])
  assert.deepEqual(current,undo)
  assert.deepEqual((await readProject(await bundle(reset))).accessories??[],[])
  assert.deepEqual((await readProject(await bundle(undo))).accessories,undo.accessories)
  const saved={...initial,accessories:fixtures()}
  saved.accessories[0].visible=false
  saved.accessories[1].joints[1].pose=[4,-15,0]
  const baseline=resetPoint(saved).state
  const changed={...structuredClone(saved),accessories:[]}
  const restored=restoreTab(changed,baseline,'Clothing','Accessories')
  assert.deepEqual(restored.accessories,saved.accessories)
  assert.deepEqual((await readProject(await bundle(restored))).accessories,saved.accessories)
  restored.accessories[0].visible=true
  assert.equal(baseline.accessories[0].visible,false)
})
