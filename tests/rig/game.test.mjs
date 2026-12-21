import test from 'node:test'
import assert from 'node:assert/strict'
import {Bone,Group,BufferGeometry,Float32BufferAttribute,Uint16BufferAttribute,Mesh,SkinnedMesh,Skeleton,Vector3} from 'three'
import {gameRigProfiles,reduceGameRig} from '../../src/rig/game.js'

function fixture({twists=false}={}){
  const root=new Group(),out=new Group(),bones=[]
  out.add(root)
  out.userData.ultrahuman={shapes:51}
  const add=(parent,name)=>{
    const bone=new Bone()
    bone.name=name
    bone.position.set(.02,.04,.01)
    bone.rotation.z=.1
    parent.add(bone)
    bones.push(bone)
    return bone
  }
  const hips=add(add(root,'root'),'pelvis')
  const spine=['spine_01','spine_02','spine_03','spine_04','spine_05'].reduce(add,hips)
  const neck=add(spine,'neck_01')
  const head=add(add(neck,'neck_02'),'head')
  const jaw=add(head,'syntheticJaw')
  const teeth=add(jaw,'syntheticTeeth')
  const stud=new Mesh()
  teeth.add(stud)
  for(const s of ['l','r']){
    const clav=add(spine,'clavicle_'+s)
    const upper=add(clav,'upperarm_'+s)
    if(twists)add(upper,'upperarm_twist_01_'+s)
    const lower=add(upper,'lowerarm_'+s)
    if(twists)add(lower,'lowerarm_twist_01_'+s)
    const hand=add(lower,'hand_'+s)
    for(const digit of ['thumb','index','middle','ring','pinky'])
      [1,2,3].reduce((p,n)=>add(p,digit+'_0'+n+'_'+s),hand)
    const thigh=add(hips,'thigh_'+s)
    if(twists)add(thigh,'thigh_twist_01_'+s)
    const calf=add(thigh,'calf_'+s)
    if(twists)add(calf,'calf_twist_01_'+s)
    add(add(calf,'foot_'+s),'ball_'+s)
  }
  out.updateMatrixWorld(true)
  const skin=new BufferGeometry()
  skin.setAttribute('position',new Float32BufferAttribute([1,2,3],3))
  skin.setAttribute('skinIndex',new Uint16BufferAttribute([jaw,neck,teeth,head].map(b=>bones.indexOf(b)),4))
  skin.setAttribute('skinWeight',new Float32BufferAttribute([.2,.4,.1,.3],4))
  skin.morphAttributes.position=[new Float32BufferAttribute([0,-.03,0],3)]
  skin.morphTargetsRelative=true
  const mesh=new SkinnedMesh(skin)
  const skeleton=new Skeleton(bones)
  mesh.bind(skeleton)
  out.add(mesh)
  return {out,rig:{root,bones,skeleton},head,neck,stud,skin,mesh}
}

test('reduction preserves the bind pose, expression targets and rigid attachments',()=>{
  const {out,rig,head,neck,stud,skin,mesh}=fixture()
  const {skeleton}=rig
  const start=stud.getWorldPosition(new Vector3())
  reduceGameRig(out,rig)
  assert.equal(skeleton.bones.length,52)
  assert.equal(head.parent,neck)
  assert.equal(head.name,'mixamorigHead')
  assert.equal(stud.parent,head)
  assert.ok(stud.getWorldPosition(new Vector3()).distanceTo(start)<1e-6)
  assert.deepEqual([...skin.attributes.skinIndex.array],[skeleton.bones.indexOf(head),skeleton.bones.indexOf(neck),0,0])
  const w=skin.attributes.skinWeight.array
  assert.ok(Math.abs(w[0]-.6)<1e-6&&Math.abs(w[1]-.4)<1e-6&&w[2]===0&&w[3]===0)
  mesh.morphTargetInfluences[0]=1
  assert.ok(mesh.getVertexPosition(0,new Vector3()).distanceTo(new Vector3(1,1.97,3))<1e-6)
  head.position.y+=.1
  out.updateMatrixWorld(true)
  assert.ok(Math.abs(mesh.getVertexPosition(0,new Vector3()).distanceTo(new Vector3(1,1.97,3))-.06)<1e-6)
})
test('merging facial influences never rounds a weight above one',()=>{
  const {out,rig,skin}=fixture()
  skin.attributes.skinIndex.array[1]=skin.attributes.skinIndex.array[0]
  skin.attributes.skinWeight.array.set([.01,.2,.72,.07])
  reduceGameRig(out,rig)
  assert.deepEqual([...skin.attributes.skinWeight.array],[1,0,0,0])
})
test('missing joints or invalid influences stop game export',()=>{
  const {out,rig,skin}=fixture()
  assert.throws(()=>reduceGameRig(out,rig,{profile:'unknown'}),/Unsupported game rig profile/)
  rig.bones.at(-1).name='bad_joint'
  assert.throws(()=>reduceGameRig(out,rig),/Missing or duplicate/)
  rig.bones.at(-1).name='ball_r'
  skin.attributes.skinIndex.array[0]=999
  assert.throws(()=>reduceGameRig(out,rig),/Invalid game skin/)
})

test('godot and ue5 profiles export standard joint names and optional twist bones',()=>{
  for(const [profile,checks] of [
    ['godot',{naming:'Godot Humanoid',hips:'Hips',chest:'Chest',upperChest:'UpperChest',
      foot:'LeftFoot',toes:'LeftToes',thumb:'LeftThumbMetacarpal',pinky:'RightLittleDistal',twist:'LeftLowerArmTwist'}],
    ['ue5',{naming:'UE5 Mannequin',hips:'pelvis',chest:'spine_03',upperChest:'spine_05',
      foot:'foot_l',toes:'ball_l',thumb:'thumb_01_l',pinky:'pinky_03_r',twist:'lowerarm_twist_01_l'}]
  ]){
    const {out,rig}=fixture({twists:true})
    reduceGameRig(out,rig,{profile,preserveTwists:true})
    const names=new Set(rig.skeleton.bones.map(b=>b.name))
    assert.equal(rig.skeleton.bones.length,60)
    assert.equal(out.userData.ultrahuman.profile,profile)
    assert.equal(out.userData.ultrahuman.naming,checks.naming)
    for(const expected of [checks.hips,checks.chest,checks.upperChest,checks.foot,checks.toes,
      checks.thumb,checks.pinky,checks.twist])assert.ok(names.has(expected),profile+' missing '+expected)
  }
  assert.deepEqual(Object.keys(gameRigProfiles),['mixamo','godot','ue5'])
})
