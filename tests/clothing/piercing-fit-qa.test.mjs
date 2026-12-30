import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3,Quaternion} from 'three'
import {piercingAxis,fitRigidPiercingPost,measurePiercingLink,piercingSlots} from '../../src/clothing/piercing-fit.js'

const front={indices:[0,1,2],weights:[.25,.25,.5]}
const back={indices:[3,4,5],weights:[.25,.25,.5]}
const rest=[-.002,-.002,0,.002,-.002,0,0,.002,0,-.002,-.002,.006,.002,-.002,.006,0,.002,.006]
const limits={minSpan:.003,maxSpan:.012,frontGap:.0004,backGap:.0004}

test('both post endpoints remain seated during arbitrary oblique head transforms',()=>{
  for(const sign of [-1,1])for(let i=-7;i<=7;i++){
    const q=new Quaternion().setFromAxisAngle(new Vector3(1,2,3).normalize(),i*.19)
    const t=new Vector3(sign*.064,1.61,.012)
    const positions=[]
    for(let j=0;j<rest.length;j+=3)new Vector3(rest[j]*sign,rest[j+1],rest[j+2]).applyQuaternion(q).add(t).toArray(positions,j)
    const axis=piercingAxis(positions,front,back,limits)
    assert.ok(axis)
    assert.ok(Math.abs(axis.thickness-.006)<1e-12)
    const f=[0,0,-.0004],b=[0,0,.0064]
    const fitted=fitRigidPiercingPost(axis,f,b,{maxEndpointError:.0001})
    assert.ok(fitted)
    for(const [source,target] of [[f,axis.front],[b,axis.back]]){
      const p=new Vector3(...source).applyQuaternion(fitted.rotation).add(fitted.position)
      assert.ok(p.distanceTo(target)<1e-10)
    }
  }
})
test('reject wrong thickness, invalid anchors, and a post that only aligns on one side',()=>{
  const a=piercingAxis(rest,front,back,limits)
  assert.equal(piercingAxis(rest,front,back,{...limits,maxSpan:.004}),null)
  assert.equal(piercingAxis(rest,{...front,indices:[0,1,999]},back,limits),null)
  assert.equal(piercingAxis(rest,{...front,weights:[1,1,1]},back,limits),null)
  assert.equal(fitRigidPiercingPost(a,[0,0,-.0004],[0,0,.009],{maxEndpointError:.0001}),null)
  const slight=fitRigidPiercingPost(a,[0,0,-.0004],[0,0,.0065],{maxEndpointError:.0001})
  assert.ok(Math.abs(slight.endpointError-.00005)<1e-12)
})
const hook=(offset)=>Array.from({length:96},(_,i)=>{
  const a=(i+.25)*Math.PI*2/96
  return [offset+.002*Math.cos(a),0,.002*Math.sin(a)]
})
const ring={center:[0,0,0],normal:[0,0,1],radius:.002,wireRadius:.0002,hookRadius:.0003,minClearance:.00005}
test('linked rings have clearance; a detached or intersecting hook fails',()=>{
  const good=measurePiercingLink({...ring,hook:hook(.002)})
  assert.equal(good.linked,true);assert.equal(good.pass,true);assert.ok(good.clearance>.001)
  const detached=measurePiercingLink({...ring,hook:hook(.006)})
  assert.equal(detached.linked,false);assert.equal(detached.pass,false)
  const clipping=measurePiercingLink({...ring,hook:hook(.0039)})
  assert.ok(clipping.clearance<0);assert.equal(clipping.pass,false)
})


test('multiple individually named piercings can be fitted on one region; overlapping posts fail',()=>{
  const positions=[...rest,...rest.map((v,i)=>i%3===0?v+.001:v)]
  const first={id:'left-lobe-1',front,back,limits,postRadius:.0002}
  const second={...first,id:'left-lobe-2',front:{indices:[6,7,8],weights:front.weights},
    back:{indices:[9,10,11],weights:back.weights}}
  const result=piercingSlots(positions,[first,second],{minPostClearance:.0001})
  assert.equal(result.pass,true)
  assert.equal(result.slots.length,2)
  assert.ok(Math.abs(result.pairs[0].clearance-.0006)<1e-12)
  assert.equal(piercingSlots(positions,[first,{...first,id:'overlap'}]).pass,false)
  assert.equal(piercingSlots(positions,[first,first]),null)
  assert.equal(piercingSlots(positions,[]).pass,true)
})
