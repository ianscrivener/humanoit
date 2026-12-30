import test from 'node:test'
import assert from 'node:assert/strict'
import {legCover} from '../../src/extremities/leg-cover.js'
import {enclosedVolume} from '../../src/extremities/calf-layers.js'

test('seating a thin ray does not collapse two cortical faces onto the same skin witness',()=>{
  const surface=new Float32Array([-.08,0,-.08, -.08,0,.08, .08,0,.08, .08,0,-.08])
  const map=[0,1,2,3]
  const seat=legCover({triangles:[0,1,2,0,2,3]},{positions:surface},map)
  const poses=[]
  // Outer normal is +Y. Both of these points start outside the skin.
  for(const [bone,id] of [[1,'distal2'],['foot','metatarsal2']]){
    const bind=new Float32Array([0,.002,0, 0,.001,0, .003,0,.002, -.003,-.004,.002])
    const part={id,positions:bind.slice(),indices:[0,1,2,1,0,3,2,1,3,0,2,3]}
    const volume=enclosedVolume(bind,part.indices)
    poses.push(seat.couple({part,bone,bind,local:bind.slice()}))
    assert.ok(bind[1]<-.0018)
    assert.ok(bind[1]-bind[4]>.00045)
    assert.ok(enclosedVolume(bind,part.indices)>.32*volume)
  }
  seat.dispose()
  for(const follow of poses)follow(surface)
})
