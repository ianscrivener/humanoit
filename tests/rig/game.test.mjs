import test from 'node:test'
import assert from 'node:assert/strict'
import {Bone,Group,BufferGeometry,Float32BufferAttribute,Uint16BufferAttribute,Mesh,SkinnedMesh,Skeleton,Vector3} from 'three'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {gameRigProfiles,reduceGameRig} from '../../src/rig/game.js'
import {prepareVrm,vrmAngles} from '../../src/rig/vrm.js'
import {chunks,compactGlb} from '../../src/rig/sparse.js'
import {expressionNames} from '../../src/character/expressions.js'
import {boneNameIds,boneNames} from '../../src/rig/bone-names.js'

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
  assert.deepEqual(Object.keys(gameRigProfiles),['mixamo','mixamoColon','godot','ue5'])
})

test('every bone naming choice writes unique names into the exported GLB',async t=>{
  const reader=globalThis.FileReader
  globalThis.FileReader=class {async readAsDataURL(blob){this.result='data:application/octet-stream;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');this.onloadend()}}
  t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader})
  const expected={plain:'mixamorigHips',mixamo:'mixamorig:Hips',godot:'Hips',ue5:'pelvis'}
  assert.deepEqual(boneNameIds,Object.keys(expected))
  for(const [id,hips] of Object.entries(expected)){
    const {out,rig}=fixture()
    reduceGameRig(out,rig,{profile:boneNames[id].profile})
    const json=await new GLTFExporter().parseAsync(out,{binary:false})
    const names=json.skins[0].joints.map(i=>json.nodes[i].name)
    assert.equal(names[0],hips)
    assert.equal(new Set(names).size,52)
    // The prefix is the only difference between the two Mixamo choices.
    if(id==='mixamo')assert.ok(names.every(name=>/^mixamorig:[A-Z]/.test(name)))
  }
})

test('a reduced skeleton keeps twist weights from segment-local skin responses',()=>{
  const {out,rig,skin}=fixture({twists:true})
  const segment=rig.bones.find(b=>b.name==='upperarm_l')
  const driver=rig.bones.find(b=>b.name==='upperarm_twist_01_l')
  const leaf=new Bone()
  segment.add(leaf)
  const id=rig.bones.push(leaf)-1
  rig.segmentDrivers={[id]:rig.bones.indexOf(driver)}
  skin.attributes.skinIndex.array.fill(id)
  reduceGameRig(out,rig,{profile:'ue5',preserveTwists:true})
  assert.equal(rig.skeleton.bones[skin.attributes.skinIndex.array[0]],driver)
  assert.deepEqual([...skin.attributes.skinWeight.array],[1,0,0,0])
})

test('VRM offsets straighten each fitted limb, flatten nails and turn feet forward',()=>{
  const {out,rig:{bones}}=fixture()
  const jointNames=bones.map(b=>b.name)
  const bone=id=>bones[jointNames.indexOf(id)]
  // Give each side a different reach and a different local frame.
  bone('hand_r').position.multiplyScalar(1.4)
  bone('upperarm_r').rotation.y=.25
  for(const b of bones)b.rotation.order='ZYX'
  out.updateMatrixWorld(true)
  const point=b=>b.getWorldPosition(new Vector3())
  const model={
    joints:bones.flatMap(b=>point(b).toArray()),
    rotations:bones.flatMap(b=>b.getWorldQuaternion(b.quaternion.clone()).toArray()),
    poseEuler:bones.flatMap(b=>b.rotation.toArray().slice(0,3))
  }
  const before=structuredClone(model)
  const angles=vrmAngles({jointNames},model)
  assert.deepEqual(model,before)
  for(const [id,xyz] of Object.entries(angles)){
    const b=bone(id)
    for(const [k,axis] of ['x','y','z'].entries())b.rotation[axis]+=xyz[k]*Math.PI/180
  }
  out.updateMatrixWorld(true)
  for(const side of ['_l','_r']){
    const sign=side==='_l'?1:-1
    const delta=(a,b)=>point(bone(b+side)).sub(point(bone(a+side)))
    const foot=delta('foot','ball')
    assert.ok(Math.abs(foot.x)<1e-6&&foot.z>0)
    function straight(a,b,axis){
      const expected=axis.clone().setLength(bone(b+side).position.length())
      assert.ok(delta(a,b).distanceTo(expected)<1e-6,a+side)
    }
    const horizontal=new Vector3(sign,0,0)
    straight('upperarm','lowerarm',horizontal)
    straight('lowerarm','hand',horizontal)
    for(const digit of ['thumb','index','middle','ring','pinky']){
      const axis=digit==='thumb'?new Vector3(sign,0,1).normalize():horizontal
      const normal=digit==='thumb'?new Vector3(-sign,0,1).normalize():new Vector3(0,1,0)
      straight(digit+'_01',digit+'_02',axis)
      straight(digit+'_02',digit+'_03',axis)
      const tip=bone(digit+'_03'+side)
      const world=tip.getWorldQuaternion(tip.quaternion.clone())
      assert.ok(horizontal.clone().applyQuaternion(world).distanceTo(axis)<1e-6)
      assert.ok(new Vector3(0,-sign,0).applyQuaternion(world).distanceTo(normal)<1e-6)
    }
  }
})

function checkExpressions(json,groups,fullWeight){
  const used=new Set()
  assert.equal(groups.length,51+17)
  for(const [name,binds] of groups){
    assert.equal(binds.length,2,name)
    for(const {node,mesh,index,weight} of binds){
      const id=mesh??json.nodes[node].mesh
      const key=id+'/'+index
      assert.ok(!used.has(key),name+' shares '+key)
      used.add(key)
      assert.equal(json.meshes[id].extras.targetNames[index],name)
      assert.equal(weight,fullWeight)
    }
  }
  for(const name of expressionNames)assert.ok(groups.some(([key])=>key===name),name)
}

async function avatar(t,version,scale){
  const reader=globalThis.FileReader
  globalThis.FileReader=class {async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}}
  t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader})
  const {out,rig,mesh,skin,head,stud}=fixture()
  skin.setAttribute('position',new Float32BufferAttribute([1,2,3,0,0,0,0,1,1],3))
  skin.setAttribute('normal',new Float32BufferAttribute([0,0,1,0,0,1,0,0,1],3))
  skin.setAttribute('tangent',new Float32BufferAttribute([1,0,0,1,1,0,0,1,1,0,0,1],4))
  if(version==='1.0')skin.morphAttributes.tangent=[new Float32BufferAttribute(new Float32Array(9),3)]
  for(const key of ['skinIndex','skinWeight']){
    const attribute=skin.attributes[key]
    skin.setAttribute(key,new attribute.constructor(Array(3).fill([...attribute.array]).flat(),4))
  }
  const shapes={
    mouthStretchLeft:[0,0,0,1,0,0,0,0,0],
    mouthStretchRight:[0,0,0,0,0,0,-1,0,0],
    mouthPucker:[0,0,1,0,1,0,0,0,1],
    mouthFunnel:[0,0,0,0,0,0,0,1,0]
  }
  skin.morphAttributes.position=expressionNames.map(name=>Object.assign(
    new Float32BufferAttribute(shapes[name]??[.25,.125,.5,0,0,0,0,0,0],3),{name}))
  skin.morphAttributes.normal=skin.morphAttributes.position.map(a=>a.clone())
  mesh.updateMorphTargets()
  const eye=mesh.clone()
  eye.geometry=skin.clone()
  eye.geometry.morphAttributes.position.reverse()
  eye.geometry.morphAttributes.normal.reverse()
  eye.updateMorphTargets()
  out.add(eye)
  out.attach(stud)
  stud.position.set(0,0,0)
  stud.quaternion.identity()
  stud.geometry.setAttribute('position',skin.attributes.position.clone())
  head.attach(stud)
  reduceGameRig(out,rig,{profile:'godot'})
  const initial=head.getWorldPosition(new Vector3()),sign=version==='0.0'?-1:1
  const finish=prepareVrm(out,rig,{name:'Synthetic',author:' Test ',version,scale})
  assert.equal(skin.morphAttributes.tangent,undefined)
  assert.ok(head.getWorldPosition(new Vector3()).distanceTo(initial.multiply(new Vector3(sign,1,sign)).multiplyScalar(scale))<1e-6)
  assert.ok(stud.getWorldPosition(new Vector3()).length()<1e-6)
  const bytes=new Uint8Array(await new GLTFExporter().parseAsync(out,{binary:true,trs:true}))
  const {json,bin}=chunks(finish(compactGlb(bytes)))
  assert.equal(json.animations,undefined)
  assert.equal(json.buffers[0].byteLength,bin.byteLength)
  assert.equal(json.nodes.find(node=>node.extras?.ultrahuman).extras.ultrahuman.bind,'T')
  const {joints,inverseBindMatrices}=json.skins[0]
  assert.equal(joints.length,52)
  for(const i of joints){
    assert.equal(json.nodes[i].rotation,undefined)
    assert.equal(json.nodes[i].scale,undefined)
  }
  const data=id=>{
    const a=json.accessors[id],view=json.bufferViews[(a.sparse?.values??a).bufferView]
    return new Float32Array(bin.buffer,bin.byteOffset+view.byteOffset,view.byteLength/4)
  }
  const inverse=data(inverseBindMatrices),index=joints.findIndex(i=>json.nodes[i].name==='Head')
  assert.ok(new Vector3().fromArray(inverse,index*16+12).add(initial).length()<1e-6)
  for(const mesh of json.meshes){
    const p=mesh.primitives[0],x=scale*sign
    assert.deepEqual([...data(p.attributes.POSITION).slice(0,3)],[x,2*scale,3*x])
    if(!p.targets)continue
    assert.equal('TANGENT' in p.attributes,version==='0.0')
    assert.ok(p.targets.every(target=>!('TANGENT' in target)))
    assert.equal(data(p.attributes.NORMAL)[2],sign)
    const names=mesh.extras.targetNames
    assert.equal(p.targets.length,names.length)
    assert.equal(mesh.weights.length,names.length)
    assert.ok(mesh.weights.every(w=>w===0))
    const target=name=>p.targets[names.indexOf(name)]
    const id=target('jawOpen').POSITION
    assert.equal(json.accessors[id].sparse.count,1)
    assert.deepEqual([...data(id)],[x/4,scale/8,x/2])
    assert.equal(Math.abs(json.accessors[id][sign<0?'min':'max'][0]),scale/4)
    // The stretched vowels combine three sparse inputs into a dense target.
    // The two meshes have opposite capture channel order.
    for(const [name,jaw,left,right] of [
      ['aa',.85,[0,0,0],[0,0,0]],['ih',.15,[.55,0,0],[-.55,0,0]],
      ['ee',.32,[.75,0,0],[-.75,0,0]],['ou',.12,[0,.9,0],[0,0,.9]],
      ['oh',.45,[0,0,0],[0,.85,0]]
    ])for(const attr of ['POSITION','NORMAL']){
      const index=target(name)[attr],a=json.accessors[index],s=a.sparse
      const actual=new Float32Array(9)
      if(s){
        const ids=json.bufferViews[s.indices.bufferView]
        const rows=new Uint16Array(bin.buffer,bin.byteOffset+ids.byteOffset,s.count)
        rows.forEach((r,i)=>actual.set(data(index).subarray(3*i,3*i+3),3*r))
      }else actual.set(data(index))
      const expected=[jaw/4,jaw/8,jaw/2+(name==='ou'?.9:0),...left,...right]
      expected.forEach((v,i)=>{
        const factor=(attr==='POSITION'?scale:1)*(i%3===1?1:sign)
        assert.ok(Math.abs(v*factor-actual[i])<1e-6,name+' '+attr+' '+i)
      })
    }
  }
  return json
}

test('VRM 1.0 maps the normalized game rig and per-node capture channels',async t=>{
  const json=await avatar(t,'1.0',1.5)
  const {meta,humanoid,expressions,lookAt}=json.extensions.VRMC_vrm
  assert.deepEqual(meta.authors,['Test'])
  assert.equal(meta.licenseUrl,'https://vrm.dev/licenses/1.0/')
  assert.equal(meta.avatarPermission,'onlyAuthor')
  assert.equal(Object.keys(humanoid.humanBones).length,52)
  assert.equal(json.nodes[humanoid.humanBones.leftThumbMetacarpal.node].name,'LeftThumbMetacarpal')
  assert.equal(lookAt.type,'expression')
  assert.equal(Object.keys(expressions.custom).length,51)
  checkExpressions(json,Object.entries({...expressions.preset,...expressions.custom})
    .map(([name,e])=>[name,e.morphTargetBinds]),1)
})

test('VRM 0.0 rotates base and sparse targets, remaps thumbs and uses per-mesh weights',async t=>{
  const json=await avatar(t,'0.0',2)
  const {meta,humanoid,blendShapeMaster,materialProperties}=json.extensions.VRM
  assert.equal(meta.author,'Test')
  assert.equal(meta.licenseName,'Redistribution_Prohibited')
  assert.equal(humanoid.humanBones.length,52)
  assert.equal(json.nodes[humanoid.humanBones.find(x=>x.bone==='rightThumbIntermediate').node].name,'RightThumbProximal')
  checkExpressions(json,blendShapeMaster.blendShapeGroups.map(g=>[g.name,g.binds]),100)
  for(const [name,preset] of Object.entries({aa:'a',ih:'i',ou:'u',ee:'e',oh:'o'})){
    assert.equal(blendShapeMaster.blendShapeGroups.find(g=>g.name===name).presetName,preset)
  }
  assert.equal(materialProperties.length,json.materials.length)
  assert.ok(materialProperties.every(m=>m.shader==='VRM_USE_GLTFSHADER'))
})

test('VRM rejects a missing author and unknown format',()=>{
  const {out,rig}=fixture()
  assert.throws(()=>prepareVrm(out,rig,{author:'  '}),/author/)
  assert.throws(()=>prepareVrm(out,rig,{version:'2.0',author:'Test'}),/version/)
})
