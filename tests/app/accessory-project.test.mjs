import assert from 'node:assert/strict'
import test from 'node:test'
import {project} from '../../src/app/models.js'
import {bundle,projectFiles,readProject} from '../../src/app/storage.js'
import {requireFullRig} from '../../src/accessories/assets.js'
import {fixtures} from '../../src/accessories/catalog.mjs'
import {encodeSet} from '../../src/accessories/contract.mjs'
import {validate} from '../../src/platform/project-file.js'
import {zipSync} from 'fflate'
import {digest} from '../../src/platform/web/projects.js'

test('portable projects preserve hidden pieces, edited poses and motion without changing ordinary projects',async()=>{
  const state=project('neutral')
  const plain=await projectFiles(state)
  assert.deepEqual(await projectFiles({...state,accessories:[]}),plain)
  const items=fixtures()
  items[0].visible=false
  items[1].joints[1].pose=[4,-15,0]
  items[2].motion.link=.25
  items[2].parts[0].material.color='#bb9977'
  const saved={...state,accessories:items}
  const archive=await bundle(saved)
  await validate(archive,digest)
  const reopened=await readProject(archive)
  assert.deepEqual(reopened.accessories,JSON.parse(JSON.stringify(items)))
  assert.deepEqual((await projectFiles(reopened))['accessories.json'],encodeSet(items))
  assert.throws(()=>requireFullRig(reopened),/Animation rig GLB/)
  for(const item of reopened.accessories)item.visible=false
  assert.doesNotThrow(()=>requireFullRig(reopened))
  const files=await projectFiles(saved)
  delete files['accessories.json']
  await assert.rejects(readProject(zipSync(files)),/incomplete/)
  assert.deepEqual(await projectFiles(state),plain)
})
