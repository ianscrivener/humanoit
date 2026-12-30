import test from 'node:test'
import assert from 'node:assert/strict'
import {Quaternion,Vector3} from 'three'
import {bindKneeClearance} from '../../src/extremities/knee-clearance.js'

const up=new Vector3(0,1,0),front=new Vector3(0,0,1)
const knee=new Vector3(.04,.56,-.13)
const turn=new Quaternion().setFromAxisAngle(new Vector3(1,-1,2).normalize(),1.32)
const origin=new Vector3(2,3,-1)
const pivots=()=>new Map(['thigh','calf','patella'].map(id=>[id,{q:turn.clone(),shift:origin.clone()}]))
const part=(id,points)=>({part:{id,indices:Uint16Array.of(0,1,2)},
  bind:Float64Array.from(points.flatMap(p=>new Vector3(...p).add(knee).toArray()))})

test('the plateau catches crossing edges, even with no projected vertex inside the other face',()=>{
  for(const side of [-1,1]){
    const basis={out:new Vector3(side,0,0),up,front,knee,length:.4}
    const t=part('tibia',[[0,0,-.02],[.001,0,.02],[-.001,0,.02]])
    const f=part('femur',[[-.02,0,0],[.02,0,.001],[.02,0,-.001]])
    const bones=[t,f],before=structuredClone(bones),motion=pivots()
    const correct=bindKneeClearance(bones,basis,motion)
    const thigh=motion.get('thigh'),axis=up.clone().applyQuaternion(turn)
    // Rotate the femur about the straight shin as well as moving both
    // parts together in world space. This does not change flexion.
    const twist=new Quaternion().setFromAxisAngle(up,side*.23)
    const base=knee.clone().sub(knee.clone().applyQuaternion(twist)).applyQuaternion(turn).add(origin)
    thigh.q.multiply(twist)
    for(const h of [.002,-.0015,-.003,.002,-.0015]){
      thigh.shift.copy(base).addScaledVector(axis,h)
      correct()
      assert.ok(thigh.shift.distanceTo(base.clone().addScaledVector(axis,Math.max(h,.00016)))<1e-9)
    }
    // Excessive overlap cannot send a rigid part past the travel limit.
    thigh.shift.copy(base).addScaledVector(axis,-.020)
    correct()
    assert.ok(thigh.shift.distanceTo(base.clone().addScaledVector(axis,-.020+.027*basis.length))<1e-9)
    assert.deepEqual(motion.get('calf').shift,origin)
    assert.deepEqual(thigh.q,turn.clone().multiply(twist))
    assert.deepEqual(bones,before)
  }
})

test('a rising femur moves the cap along its own anterior, in the same update',()=>{
  for(const side of [-1,1]){
    const basis={out:new Vector3(side,0,0),up,front,knee,length:.35}
    const f=part('femur',[[-.01,0,0],[.01,0,0],[0,0,-.012]])
    const t=part('tibia',[[-.02,0,-.02],[.02,0,-.02],[0,0,.025]])
    const p=part('patella',[[-.02,-.018,0],[.02,-.018,0],[0,.02,0]])
    const motion=pivots(),correct=bindKneeClearance([f,t,p],basis,motion)
    const cap=motion.get('patella'),thigh=motion.get('thigh')
    const tilt=new Quaternion().setFromAxisAngle(new Vector3(1,0,0),-.86)
    const axis=front.clone().applyQuaternion(tilt).applyQuaternion(turn)
    cap.q.multiply(tilt)
    cap.shift.add(knee.clone().sub(knee.clone().applyQuaternion(tilt)).applyQuaternion(turn))
    const start=cap.shift.clone()
    thigh.shift.addScaledVector(up.clone().applyQuaternion(turn),-.004)
    correct()
    const h=.00014
    assert.ok(thigh.shift.distanceTo(origin.clone().addScaledVector(up.clone().applyQuaternion(turn),h))<1e-9)
    assert.ok(cap.shift.distanceTo(start.addScaledVector(axis,h*(1+Math.sin(.86))))<1e-9)
    assert.deepEqual(motion.get('calf').shift,origin)
  }
})
