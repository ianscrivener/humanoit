import test from 'node:test'
import assert from 'node:assert/strict'
import {BoxGeometry} from 'three'
import {bodyPacket} from '../../scripts/fit/room-packet.mjs'
import {compareFits} from '../../scripts/fit/room-compare.mjs'
import {scene} from '../../scripts/fit/room-render.mjs'

const box=new BoxGeometry(.2,.2,.2)
const frame={positions:box.attributes.position.array,joints:[0,0,0],rotations:[0,0,0,1],
  stature:169,tapes:{waist:{cm:70,samples:[[0,1,2,.25,.25,.5]]}}}
const body={jointNames:['head'],triangles:box.index.array}
const part=(id,positions)=>({id,type:'projectGarment',geometry:{version:1,
  parts:[{region:'sleeve',positions,indices:[0,1,2]}]}})
const panel=part('top',[-34,-45,99,45,-40,99,0,25,99])

test('pair preserves raw vertices and identifies the corrected region in millimetres',()=>{
  const packet=bodyPacket(body,frame)
  const file={version:1,items:[panel]}
  const original=scene(packet,[file])
  const {meshes,pieces,fitted}=scene(packet,[file],undefined,compareFits)
  assert.deepEqual(meshes,original.meshes)
  assert.equal(original.fitted,undefined)
  assert.ok(Math.abs(fitted[1].positions[2]-102)<.01)
  const {raw,fitted:fit,moved,maxMoveMm,region}=pieces[0].comparison
  assert.equal(moved,3)
  assert.equal(region,'sleeve')
  assert.equal(maxMoveMm,3)
  assert.equal(raw.regions[0].inside,3)
  assert.equal(raw.regions[0].minGapMm,-1)
  assert.equal(fit.regions[0].minGapMm,2)
  assert.ok(fit.complete)
})

test('face crossings survive a clean vertex count and layers retain their IDs',()=>{
  const bridge=part('bridge',[-160,-150,26,170,-150,26,0,180,26])
  const crossing=part('edge',[-50,-80,130,50,-80,130,0,50,-130])
  const {pieces}=scene(bodyPacket(body,frame),[{version:1,items:[bridge,crossing]}],undefined,compareFits)
  const a=pieces[0].comparison.raw,b=pieces[1].comparison.raw
  assert.equal(a.regions[0].inside,0)
  assert.ok(a.surfaces[0].crossings>0)
  assert.equal(b.surfaces[1].name,'bridge')
  assert.ok(b.surfaces[1].crossings>0)
})

test('a negative nearest normal behind an open face stays unknown',()=>{
  const packet=bodyPacket({...body,triangles:[0,1,2]},{
    ...frame,positions:[-.5,-.5,.1,.5,-.5,.1,0,.5,.1]})
  const {pieces}=scene(packet,[{version:1,items:[panel]}],undefined,compareFits)
  const [row]=pieces[0].comparison.raw.regions
  assert.equal(row.inside,0)
  assert.equal(row.unknown,3)
  assert.equal(row.minGapMm,null)
})
