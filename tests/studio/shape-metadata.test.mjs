import {test} from 'node:test'
import assert from 'node:assert/strict'
import {expressionMetadata} from '../../src/studio/face-capabilities.js'

test('rig metadata only identifies shapes that are actually included in the GLB',()=>{
  for(const rig of [{},{shapes:[]},{gameMix:{},shapes:null}]){
    const meta=expressionMetadata(rig)
    assert.equal(meta.shapes,0)
    assert.equal(Object.hasOwn(meta,'shapeSource'),false)
    assert.deepEqual(meta.limitations,['Local calibration'])
  }
  const shapes=[{name:'synthetic',private:'attachment label'}]
  assert.match(expressionMetadata({shapes}).shapeSource,/fitted to the neutral face/)
  for(const info of [{poseGrid:{}},{gameMix:{}}]){
    const meta=expressionMetadata({...info,shapes})
    assert.equal(meta.shapes,1)
    assert.match(meta.shapeSource,/Sampled/)
    assert.doesNotMatch(JSON.stringify(meta),/MetaHuman|UE 5|attachment label/)
  }
})
