import test from 'node:test'
import assert from 'node:assert/strict'
import {AnimationMixer,Bone,Group,LoopOnce,Matrix4,Quaternion,Vector3} from 'three'
import {segmentMotion} from '../../src/posing/segment-motion.js'
import {translatePose} from '../../src/posing/translate.js'
import {resetAssembly,setBodyPose,trackTable} from '../../src/rig/body-tracks.js'

const body={parents:Int16Array.of(-1,0,0),jointNames:['base','pivot','tip'],segmentDrivers:{2:1}}
const axis=new Vector3(0,0,1),normal=new Vector3(0,1,0)
const turn=(v,t)=>new Quaternion().setFromAxisAngle(v,t)
const helper=t=>[new Vector3(.03,.005*t,.002),turn(normal,.2*t),new Vector3(1,.9+.1*t,1)]
const pivot=(t,s)=>[new Vector3(.01,.002*t,0),turn(axis,.44*t),s<0?new Vector3().setScalar(1+s):new Vector3(1+s,1,1-s)]
const expected=(t,s)=>new Matrix4().compose(...pivot(t,s)).multiply(new Matrix4().compose(...helper(t)))
const point=new Vector3(.02,.01,-.033)
function near(actual,target,tolerance=1e-12){
  assert(point.clone().applyMatrix4(actual).distanceTo(point.clone().applyMatrix4(target))<tolerance)
}

function fixture(){
  const root=new Group(),bones=body.jointNames.map(name=>Object.assign(new Bone(),{name}))
  root.add(bones[0])
  bones[0].add(bones[1],bones[2])
  const bind=bones.map(bone=>bone.clone(false))
  const rig={root,bones,bind,count:bones.length}
  const motion=segmentMotion(body.segmentDrivers)
  function sample(t,s){
    const pose={localTRS:new Float64Array(30)}
    const channels=[[new Vector3(),new Quaternion(),new Vector3(1,1,1)],pivot(t,s),helper(t)]
    for(const [i,trs] of channels.entries()){
      const local=new Matrix4().compose(...trs)
      motion(i,local,...trs,pose)
      if(i===2)near(local,expected(t,s))
    }
    setBodyPose(rig,body,pose)
    root.updateMatrixWorld(true)
    near(bones[2].matrixWorld,expected(t,s))
  }
  return {rig,sample}
}

for(const [stretch,actionName] of [[0,'rotation'],[.22,'nonuniform scaling'],[-.15,'uniform scaling']]){
  test('segment tracks follow the control arc through '+actionName,()=>{
    const {rig,sample}=fixture(),table=trackTable(rig,3)
    const times=Float32Array.of(0,.5,1)
    for(const [i,t] of times.entries()){
      sample(t,i===1?stretch:0)
      table.record(i)
    }
    const tip=rig.bones[2]
    if(stretch){
      assert(!tip.parent.isBone)
      assert.equal(tip.parent.parent,rig.bones[0])
    }else assert.equal(tip.parent,rig.bones[0])
    const clip=table.complete('probe',times)
    resetAssembly(rig)
    near(tip.matrixWorld,new Matrix4())
    const mixer=new AnimationMixer(rig.root),action=mixer.clipAction(clip).setLoop(LoopOnce,1)
    action.clampWhenFinished=true
    action.play()
    for(const t of [0,.09,.25,.41,.5,.69,.81,.99,1]){
      mixer.setTime(t)
      rig.root.updateMatrixWorld(true)
      near(tip.matrixWorld,expected(t,stretch*(1-Math.abs(2*t-1))),.000001)
    }
  })
}

test('saved joint translations stay in the rotating control frame after reparenting',()=>{
  const pose=()=>({joints:new Float32Array(9),positions:new Float32Array(3),
    rotations:Float64Array.from([0,0,0,1,...turn(axis,1.3).toArray(),0,0,0,1]),
    skin:{offsets:Uint32Array.of(0,1),jointIds:Uint16Array.of(2),weights:Float32Array.of(1)}})
  const previous={...body,parents:Int16Array.of(-1,0,1),segmentDrivers:undefined}
  const a=pose(),b=pose(),moves={pivot:[.03,.05,0],tip:[.001,.002,.003]}
  translatePose(previous,a,moves)
  translatePose(body,b,moves)
  assert.deepEqual(b.joints,a.joints)
  assert.deepEqual(b.positions,a.positions)
})
