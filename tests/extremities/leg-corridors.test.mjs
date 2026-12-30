import test from 'node:test'
import assert from 'node:assert/strict'
import {Quaternion,Vector3} from 'three'
import {seatFootTendons,seatCompartments} from '../../src/extremities/leg-corridors.js'

test('paired tendon faces follow distinct dorsal and plantar channels without flattening',()=>{
  const space={ankle:new Vector3(),out:new Vector3(1,0,0),up:new Vector3(0,1,0),front:new Vector3(0,0,1),length:.38}
  const plate=(lo,hi)=>Float32Array.from([lo,hi].flatMap(y=>[-.04,y,.06,.04,y,.06,.04,y,.16,-.04,y,.16]))
  const faces=Uint16Array.of(0,1,2,0,2,3,4,5,6,4,6,7)
  const bone={bone:'foot',bind:plate(-.048,-.032),part:{indices:faces}}
  const sheet=(id,y)=>{
    const bind=Float32Array.of(.001,y,.11,.001,y+.0009,.11,.002,y,.112)
    return {bind,local:bind.slice(),part:{id}}
  }
  const upper=sheet('extensorDigitorum',-.036),lower=sheet('flexorDigitorum',-.044)
  const old=bone.bind.slice()
  seatFootTendons([lower,bone,upper],space,[0,1,2,3,4,5,6,7],faces,plate(-.058,-.020))
  assert.ok(upper.bind[1]>-.032&&upper.bind[4]<-.021)
  assert.ok(lower.bind[4]<-.048&&lower.bind[1]>-.057)
  for(const {bind,local} of [upper,lower]){
    assert.ok(bind[4]-bind[1]>.0006)
    assert.equal(bind[0],local[0])
    assert.equal(bind[2],local[2])
  }
  assert.deepEqual(bone.bind,old)
})

test('shank registration stays on the chosen side of a solid as the tibia turns',()=>{
  const space={ankle:new Vector3(),out:new Vector3(1,0,0),up:new Vector3(0,1,0),front:new Vector3(0,0,1),length:.38}
  const sheets=z=>Float32Array.from([-z,z].flatMap(v=>[-.03,.01,v,.03,.01,v,.03,.36,v,-.03,.36,v]))
  const faces=Uint16Array.of(0,1,2,0,2,3,4,5,6,4,6,7)
  const bone={bone:'calf',part:{id:'tibia',positions:sheets(.012),indices:faces}}
  const local=Float32Array.of(0,.15,.009,.002,.15,.010,0,.155,.009)
  const positions=local.slice()
  const sheet={local,bind:local.slice(),part:{id:'anterior',positions,indices:Uint16Array.of(0,1,2)}}
  const pose=seatCompartments([sheet,bone],space,[0,1,2,3,4,5,6,7],faces,sheets(.035))
  const settled=positions.slice()
  assert.ok(settled[2]>.012&&settled[2]<.016)
  const turn=new Quaternion().setFromAxisAngle(space.up,Math.PI/2),v=new Vector3()
  for(let i=0;i<positions.length;i+=3)v.fromArray(local,i).applyQuaternion(turn).toArray(positions,i)
  pose({...space,front:space.front.clone().applyQuaternion(turn),out:space.out.clone().applyQuaternion(turn)})
  assert.ok(Math.abs(positions[0]-settled[2])<1e-7)
  positions.set(local)
  pose(space)
  assert.deepEqual(positions,settled)
  assert.deepEqual(sheet.bind,local)
})
