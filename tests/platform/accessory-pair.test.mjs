import test from 'node:test'
import assert from 'node:assert/strict'
import {pairedAccessory} from '../../src/accessories/pair.js'
import {archetypes,makeKit} from '../../src/accessories/catalog.mjs'

test('the same opposite side is found from either row for compact and full IDs',()=>{
  for(const [l,r] of [['wing_l','wing_r'],['left-wing','right-wing'],['ear_left','ear_right'],['left_trim_l','left_trim_r']]){
    const pair=[{side:'left',id:l,kind:'branch'},{side:'right',id:r,kind:'branch'}]
    assert.equal(pairedAccessory(pair[0],pair),pair[1])
    assert.equal(pairedAccessory(pair[1],pair),pair[0])
    assert.equal(pairedAccessory(pair[0],[{...pair[1],kind:'chain'}]),undefined)
    assert.equal(pairedAccessory(pair[0],[{...pair[1],side:'left'}]),undefined)
    assert.equal(pairedAccessory({...pair[0],side:'center'},pair),undefined)
    assert.equal(pairedAccessory(pair[0],[]),undefined)
  }
})
test('all paired catalog items have a reciprocal peer, including claws and fins',()=>{
  for(const key of archetypes){
    const items=makeKit(key)
    for(const item of items)if(item.side!=='center'){
      const peer=pairedAccessory(item,items)
      assert.ok(peer,item.id)
      assert.equal(pairedAccessory(peer,items),item)
    }
  }
})
