import test from 'node:test'
import assert from 'node:assert/strict'
import {Quaternion,Vector3} from 'three'
import {readArray} from '../../src/character/arrays.js'
import {fitBodyFrames,installBodyFrames} from '../../scripts/character-runtime/body-frames.mjs'

function fixture(){
  const body={
    jointNames:['base','bar','tip','pivot'],parents:Int16Array.of(-1,0,1,1),
    originJoints:Float32Array.of(0,0,0, .1,.8,.1, .2,1,.4, .1,.8,.1),
    originMesh:Float32Array.of(.24,.08,.01, .1,.79,.4, .11,1.1,.33, .14,.77,.3),
    offsets:Uint32Array.of(0,1,3,4,5),jointIds:Uint16Array.of(0,1,2,2,3),weights:Float32Array.of(1,.8,.2,1,1),
    jointRotation:Float32Array.of(0,0,0,1, .5,-.5,.5,.5, 0,.6,0,-.8, 0,0,0,1)
  }
  const bytes=Buffer.concat([Buffer.alloc(9,48),Buffer.from(body.jointRotation.buffer),Buffer.alloc(13,23)])
  const parameters={jointRotation:['f4',9,body.jointRotation.length],tail:['u1',bytes.length-13,13]}
  const spec={body:{helperFit:{version:1},layerBytes:9,parameters}}
  const assets=new Map([['body.student',bytes],['model.json',Buffer.from(JSON.stringify(spec))]])
  return {body,assets}
}

test('body bind fitting rotates every actual frame including a coincident helper',()=>{
  const model=fixture(),{body,assets}=model,source=structuredClone(body)
  const bytes=assets.get('body.student')
  const summary=installBodyFrames(model)
  assert.deepEqual(body,source)
  assert.equal(summary.changed,body.jointNames.length)
  assert.ok(summary.peakReachMM>0&&summary.peakReachMM<.001)
  const packed=assets.get('body.student'),spec=JSON.parse(assets.get('model.json'))
  assert.deepEqual(packed.subarray(0,9),bytes.subarray(0,9))
  assert.deepEqual(packed.subarray(-13),bytes.subarray(-13))
  assert.deepEqual([...readArray(packed,spec.body.parameters.tail)],[...bytes.subarray(-13)])
  const current=readArray(packed,spec.body.parameters.jointRotation)
  assert.deepEqual(fitBodyFrames(body).fitted,current)
  assert.ok(current instanceof Float64Array)
  const palette=Float32Array.from(current)
  for(let i=0;i<current.length;i+=4){
    const prior=new Quaternion().fromArray(body.jointRotation,i).normalize()
    for(const values of [current,palette]){
      const q=new Quaternion().fromArray(values,i)
      assert.ok(prior.dot(q)>0&&Math.abs(q.length()-1)<(values===current?1e-14:1e-7))
      const delta=q.normalize().premultiply(prior.clone().conjugate())
      const angle=2*Math.atan2(Math.hypot(delta.x,delta.y,delta.z),delta.w)
      assert.ok(angle>0&&angle<6e-7)
    }
  }
  assert.throws(()=>installBodyFrames(model),/fitted helper rig/)
})

test('a leaf follows the direction of its own skin centroid without moving its parent',()=>{
  const {body}=fixture(),a=fitBodyFrames(body).fitted
  body.originMesh[9]=.06
  const b=fitBodyFrames(body).fitted
  assert.deepEqual(a.subarray(0,12),b.subarray(0,12))
  const tip=q=>new Vector3(0,0,1).applyQuaternion(new Quaternion().fromArray(q,12))
  assert.ok(tip(a).x>0&&tip(b).x<0)
})

test('corrupt or stale bind inputs do not update any private bytes',()=>{
  for(const mutate of [
    b=>b.parents[2]=2,b=>b.jointRotation.fill(0),b=>b.originMesh[3]=NaN,
    b=>b.weights[0]=0,b=>b.offsets[1]=0,b=>b.jointIds[0]=17,
    b=>{b.originMesh.fill(0);b.originJoints.fill(0)}
  ]){
    const model=fixture(),before=new Map(model.assets)
    mutate(model.body)
    assert.throws(()=>installBodyFrames(model),/frame|influence|bind/)
    for(const [name,bytes] of before)assert.strictEqual(model.assets.get(name),bytes)
  }
})
