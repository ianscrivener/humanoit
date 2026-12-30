import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {referenceCrop} from '../../src/app/reference-focus.js'
import {cameraForReference} from '../../src/app/reference-camera.js'

test('the reference board frames the head of a body without a face when its eyes or mouth are asked for',()=>{
  const model={joints:[0,1,0,0,1.6,0],positions:new Float32Array(9)}
  const ctx={body:{jointNames:['pelvis','c_head']},stage:{model,figure:{group:{position:new Vector3()}}}}
  const view={angle:'Front',item:()=>null,viewCamera:cameraForReference()}
  const crop=id=>referenceCrop(ctx,view,{id,side:'both'},null,0,800,600,1)
  assert.ok(Math.abs(crop('head').y-1.652)<1e-6)
  for(const id of ['eyes','mouth'])assert.deepEqual(crop(id),crop('head'))
})
