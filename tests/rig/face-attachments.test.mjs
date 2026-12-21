import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {facialHairExport,writeFiberMorphs} from '../../src/studio/fiber-export.js'
import {attachFaceHair} from '../../src/rig/face-attachments.js'
import {portableFiberFit} from '../../src/rig/fiber-fit.js'
import {compactGlb} from '../../src/rig/sparse.js'
import {shapeReel} from '../../src/rig/animation.js'
import {poses} from '../../src/rig/morphs.js'

const row={indices:[0,1,2],weights:[.25,.25,.5]}
const bindings={layers:[{layer:'brows',pointsPerCurve:2,bindings:[row]}]}
function fixture({shapes=true}={}){
  const root=new T.Group(),bones=Array.from({length:8},(_,i)=>Object.assign(new T.Bone(),{name:'bone_'+i}))
  root.add(...bones)
  const skeleton=new T.Skeleton(bones)
  const fit=portableFiberFit({root,bones,skeleton})
  const skin=new T.BufferGeometry()
  skin.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3))
  skin.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,1,2,3,4,5,6,7,0,1,2,3],4))
  skin.setAttribute('skinWeight',new T.Float32BufferAttribute(new Float32Array(12).fill(.25),4))
  skin.morphTargetsRelative=true
  if(shapes)skin.morphAttributes.position=[
    Object.assign(new T.Float32BufferAttribute([0,.01,0,0,.03,0,0,.02,0],3),{name:'Brow'})
  ]
  const host=new T.SkinnedMesh(skin,new T.MeshStandardMaterial())
  host.name='Fitted body'
  host.bind(skeleton,new T.Matrix4())
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute([.25,.49,0,.25,.51,0,.25,.495,.01,.25,.505,.01],3))
  geometry.setAttribute('normal',new T.Float32BufferAttribute([1,0,0,1,0,0,1,0,0,1,0,0],3))
  geometry.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(16).fill(.7),4))
  geometry.setAttribute('uv',new T.Float32BufferAttribute([0,0,1,0,0,1,1,1],2))
  geometry.setIndex([0,1,2,2,1,3])
  const source=new T.Mesh(geometry,new T.MeshStandardMaterial())
  source.name='Brows'
  source.userData.faceFibers={layer:'brows',segments:1,verticesPerStrand:4,
    roots:[{j:0,k:3,l:6,u:.25,v:.5,id:50}]}
  const body={baseIndex:[0,1,2],indices:[0,1,2],uv:[0,0,1,0,0,1]}
  const mesh=facialHairExport({faceFidelity:true},body,skin,skeleton,'neutral',fit).collect(source,new T.Matrix4())
  root.add(host,mesh)
  return {root,host,mesh,bones,fit}
}

function gap(host,mesh,ring=2){
  const delta=new T.Vector3()
  for(const [i,w] of row.weights.entries())delta.addScaledVector(host.getVertexPosition(i,new T.Vector3()),w)
  for(let i=0;i<ring;i++)delta.addScaledVector(mesh.getVertexPosition(i,new T.Vector3()),-1/ring)
  return delta.length()*1000
}

test('runtime reattachment on a hybrid volume brow preserves stand-off and restores geometry',()=>{
  const {root,host,mesh,bones}=fixture()
  const data=mesh.geometry.attributes.position
  data.array.set([.25,.49,.001,.25,.51,.001,.24,.50,.001,.26,.50,.001])
  Object.assign(mesh.userData.faceHair,{count:2,ribbons:1,stride:4,ringSize:4,curveIndices:[1]})
  const manifest={layers:[{layer:'brows',bindings:[{...row,weights:[1,0,0]},row]}]}
  assert.throws(()=>attachFaceHair(root,bindings),/counts disagree/)
  const hair=attachFaceHair(root,manifest)
  assert.equal(hair.roots,1)
  assert.throws(()=>attachFaceHair(root,manifest),/already attached/)
  host.morphTargetInfluences[0]=.5
  for(let i=0;i<12;i++){
    bones[4].position.x=i*.01
    bones[0].rotation.z=i*.035
    hair.update()
    assert.ok(Math.abs(gap(host,mesh,4)-1)<.0001)
    const before=mesh.geometry.attributes.position.array.slice()
    hair.update()
    assert.deepEqual(mesh.geometry.attributes.position.array,before)
  }
  hair.dispose()
  assert.equal(mesh.geometry.attributes.position,data)
  assert.ok(gap(host,mesh,4)>1.1)
})

test('card columns retain their shape while following their individual lid anchors',()=>{
  const {root,host,mesh,bones}=fixture()
  mesh.userData.faceHair={layer:'lashes',representation:'cards',columns:[
    {...row,vertices:[2,0]},{...row,vertices:[1,3]}]}
  const hair=attachFaceHair(root,{layers:[]})
  assert.equal(hair.roots,2)
  bones[4].position.x=.04
  hair.update()
  assert.ok(gap(host,mesh)<.0001)
  const p=mesh.geometry.attributes.position
  assert.ok(Math.abs(p.getX(0)-p.getX(2))<1e-6)
  hair.dispose()
})

test('baked skin carries the lash root lookup inside the mesh',()=>{
  const {root,host,mesh,bones}=fixture()
  Object.assign(mesh.userData.faceHair,{layer:'lashes',bindings:[row]})
  bones[5].position.z=.04
  const hair=attachFaceHair(root)
  hair.update()
  assert.ok(gap(host,mesh)<.0001)
  hair.dispose()
})

test('expression review animates the original shape order and zeroes the correction suffix',()=>{
  const {root,mesh}=fixture()
  mesh.userData.faceHair.corrections={start:poses.length,channels:2}
  mesh.morphTargetInfluences=new Array(poses.length+2).fill(0)
  const track=shapeReel(root).tracks.find(t=>t.name.startsWith(mesh.uuid))
  assert.equal(track.getValueSize(),poses.length+2)
  for(let i=0;i<track.times.length;i++){
    const start=i*track.getValueSize()
    for(let k=0;k<track.getValueSize();k++)
      assert.equal(track.values[start+k],+(i===2*k+1))
  }
})

for(const shapes of [true,false])test('portable motion correction survives GLB round trip with expression shapes '+shapes,async t=>{
  const {root,mesh,bones,fit}=fixture({shapes})
  const times=Float32Array.from({length:10},(_,i)=>i)
  const tracks=bones.map((bone,i)=>{
    const values=new Float32Array(times.length*3)
    values[(i+1)*3+i%3]=.02
    return new T.VectorKeyframeTrack(bone.uuid+'.position',times,values)
  })
  const spin=shapes?null:new T.QuaternionKeyframeTrack(bones[4].uuid+'.quaternion',times,
    Array.from(times,t=>new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),Math.sin(t)*.15).toArray()).flat())
  if(spin)tracks.push(spin)
  const clip=new T.AnimationClip('Stress',9,tracks)
  for(let f=0;f<times.length;f++){
    bones.forEach((b,i)=>b.position.fromArray(tracks[i].values,f*3))
    if(spin)bones[4].quaternion.fromArray(spin.values,f*4)
    fit.sample(f,times.length,times[f])
  }
  const report=await fit.finish(null,clip,root)
  bones[4].quaternion.identity()
  assert.ok(report.peakAfterMm>1)
  assert.ok(report.correctionChannels>0)
  assert.equal(mesh.userData.faceHair.corrections.start,shapes?1:0)
  const exporter=new GLTFExporter()
  exporter.register(writer=>({writeMesh(obj,definition){writeFiberMorphs(writer,obj,definition)}}))
  const reader=globalThis.FileReader
  globalThis.FileReader=class {
    async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}
  }
  t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader})
  const glb=compactGlb(new Uint8Array(await exporter.parseAsync(root,{binary:true,animations:[clip]})))
  const {scene,animations}=await new GLTFLoader().parseAsync(glb.buffer,'')
  const out=scene.getObjectByName('Brows'),host=scene.getObjectByName('Fitted_body')
  const mixer=new T.AnimationMixer(scene)
  mixer.clipAction(animations[0]).play()
  assert.equal(out.morphTargetDictionary.FaceRoot_1,shapes?1:0)
  for(let f=0;f<=18;f+=spin?2:1){
    mixer.setTime(f/2)
    scene.updateMatrixWorld(true)
    assert.ok(gap(host,out)<.06,'Reconstructed gap '+gap(host,out))
  }
  const hair=attachFaceHair(scene,bindings)
  for(let f=0;f<9;f++){
    mixer.setTime(f)
    if(shapes)host.morphTargetInfluences[0]=.8
    hair.update()
    assert.ok(gap(host,out)<.0001)
  }
  hair.dispose()
})
