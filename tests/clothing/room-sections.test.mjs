import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {restore,wearerSections} from '../../scripts/fit/room-packet.mjs'
import {syntheticPacket} from './room-section-fixture.mjs'

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' does not match '+b)

test('the hash binds section labels, with legacy packets still usable for rendering',()=>{
  const packet=syntheticPacket()
  const changed={...packet,sectionLabels:packet.sectionLabels.replace('l','r')}
  assert.throws(()=>wearerSections(changed),/changed/)
  const old=syntheticPacket({legacy:true})
  assert.ok(restore(old).ref.positions.length)
  assert.throws(()=>wearerSections(old),/Regenerate/)
})

test('the cut follows the wearer at exact heights between packet slices',()=>{
  for(const radius of [100,158]){
    const packet=JSON.parse(JSON.stringify(syntheticPacket({torsoRadius:radius})))
    const {torso}=wearerSections(packet)
    assert.ok(torso.levels.includes(1000))
    assert.equal(torso.waist,1000)
    assert.deepEqual(torso.missing,[])
    for(const height of [torso.waist,1057.3]){
      const ring=torso.at(height,4)
      assert.equal(ring.length,4)
      near(ring[0][2],radius*.8)
      near(ring[1][0],radius)
      near(ring[3][0],-radius)
      for(const p of ring)near(p[1],height)
    }
    assert.throws(()=>torso.at(900,2),/points/)
    assert.throws(()=>torso.at(1301),/section/)
  }
})

test('both arm cuts face forward and wind around their own sloped forearm axes',()=>{
  const {arm_l,arm_r}=wearerSections(syntheticPacket())
  for(const arm of [arm_l,arm_r]){
    near(arm.elbow,245)
    near(arm.wrist,495)
    const d=arm.wrist-17.25
    const {origin,axis,across}=arm.frame(d)
    const normal=new Vector3(...axis)
    near(normal.y,-60/250)
    assert.equal(Math.sign(normal.x),arm===arm_l?1:-1)
    const ring=arm.at(d,24)
    near(ring[0][2],32)
    assert.ok(new Vector3(...ring[6]).sub(new Vector3(...origin)).dot(new Vector3(...across))>30)
    for(const point of ring)near(new Vector3(...point).sub(new Vector3(...origin)).dot(normal),0)
  }
})

test('open and ambiguous torso loops stay unavailable, without losing a distinct arm',()=>{
  for(const options of [{open:true},{double:true}]){
    const {torso,arm_l}=wearerSections(syntheticPacket(options))
    assert.equal(torso,null)
    assert.equal(arm_l.at(100).length,48)
  }
})
