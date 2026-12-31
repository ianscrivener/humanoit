import test from 'node:test'
import assert from 'node:assert/strict'
import {readState} from '../../src/metahuman/states.js'
import {vertices,bones} from '../../src/state/binary.js'
import {body5,body15,face} from './fixture.mjs'

test('body version 5 keeps measurements, translation, delta scale and flags',()=>{
  const s=readState('body',body5({targets:[['Height',180],['Waist',70.5]],translation:[.5,1.5,-2],scale:.75,floor:true,type:4}))
  assert.equal(s.version,5)
  assert.deepEqual(s.targets,[['Height',180],['Waist',70.5]])
  assert.deepEqual(Array.from(s.translation),[.5,1.5,-2])
  assert.equal(s.scale,.75)
  assert.equal(s.floor,true)
  assert.equal(s.type,4)
  assert.equal(s.gui.length,8)
  assert.equal(s.positions.length,3*vertices)
  assert.equal(s.joints.length,3*bones)
  assert.equal(s.positions[0],10)
})

test('body version 5 may have no deltas',()=>{
  const s=readState('body',body5({deltas:false,joints:false}))
  assert.equal(s.v.length,0)
  assert.equal(s.j.length,0)
  // The joints of the result are not optional.
  assert.throws(()=>readState('body',body5({posed:false})),/matrix/)
})

test('current body versions go to the Creator reader',()=>{
  for(const version of [14,15])assert.equal(readState('body',body15({version})).version,version)
})

test('face versions 1, 2 and 3 are read and version 1 keeps its number',()=>{
  const bytes=face(1),copy=bytes.slice()
  assert.equal(readState('face',bytes).version,1)
  assert.deepEqual(bytes,copy)
  assert.equal(readState('face',face(2)).version,2)
  assert.equal(readState('face',face(3)).version,3)
})

test('unknown versions and damaged states are refused',()=>{
  for(const version of [4,6,8,13,16])assert.throws(()=>readState('body',body5({version})),new RegExp('body state version '+version+' is not supported'))
  assert.throws(()=>readState('face',face(4)),/face state version 4/)
  const bytes=body5()
  assert.throws(()=>readState('body',bytes.subarray(0,bytes.length-1)),/truncated/)
  assert.throws(()=>readState('body',new Uint8Array([...bytes,0])),/trailing/)
  assert.throws(()=>readState('face',bytes),/face header/)
  assert.throws(()=>readState('body',body5({type:19})),/body attributes/)
  assert.throws(()=>readState('body',body5({controls:4000})),/body controls/)
  assert.throws(()=>readState('body',body5({targets:[['../x',1]]})),/measurement name/)
})
