import test from 'node:test'
import assert from 'node:assert/strict'
import {pose,head} from '../../scripts/precision/measure.mjs'
import {project} from '../../src/app/models.js'
import {bundle,readProject} from '../../src/app/storage.js'
import {controlCatalog} from '../../src/automation/controls-catalog.js'

test('ear depth translates both ears together and leaves the central face intact',()=>{
  const before=pose({preset:'neutral'}).slice()
  for(const earDepth of [-50,50]){
    const p=pose({preset:'neutral',values:{earDepth}})
    for(const v of [8143,8020,22111,4384]){
      for(const i of [v,head.mirrorVertex(v)]){
        const delta=(p[3*i+2]-before[3*i+2])*1000
        assert.ok(delta*Math.sign(earDepth)>3&&Math.abs(delta)<6)
      }
    }
    for(const i of [825,17088,16958,5339,6135])
      assert.deepEqual(p.slice(i*3,i*3+3),before.slice(i*3,i*3+3))
  }
  assert.deepEqual(pose({preset:'neutral',values:{earDepth:0}}),before)
})

test('ear depth is available to automation and persists without changing ear angle',async()=>{
  const s=project('neutral')
  s.head.values.earAngle=14
  const ctx={s,body:{controls:[],head:{controls:head.controls,expressions:[],rawControls:[],teethControls:[]}}}
  const entry=controlCatalog(ctx).get('face.earDepth')
  assert.equal(entry.info.value,0)
  assert.equal(entry.info.readOnly,false)
  entry.write(-40)
  const saved=await readProject(await bundle(s))
  assert.equal(saved.head.values.earDepth,-40)
  assert.equal(saved.head.values.earAngle,14)
})
