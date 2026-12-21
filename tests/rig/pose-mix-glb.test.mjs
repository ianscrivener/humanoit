import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import * as T from 'three'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {compactGlb} from '../../src/rig/sparse.js'
import {bindPoseMix} from '../../src/rig/pose-mix.js'

// Use an analytic joint solver with three independent axes. Only the
// synthetic body and transfer solver stand in for fitted character data.
const entries=['jawOpen','mouthSmileLeft','eyeBlinkLeft'].map((name,i)=>({name,channels:{['axis'+i]:1}}))
const hooks=registerHooks({load(url,ctx,next){
  let source
  if(url.endsWith('/rig/morphs.js'))source='export const poses='+JSON.stringify(entries)+',mappedPoses=()=>poses'
  if(url.endsWith('/motion/frame.js'))source='export const animateIdentity=()=>{}'
  if(url.endsWith('/rig/transfer.js'))source='export const facialTransfer=()=>{}'
  if(source)return {format:'module',shortCircuit:true,source}
  return next(url,ctx)
}})
const {exportPoseMix,reducedMixClip}=await import('../../src/rig/pose-mix-export.js')
hooks.deregister()

test('joint-only GLB plays a fitted nonlinear clip and independent calibrated channels',async t=>{
  const root=new T.Group(),bones=[new T.Bone(),new T.Bone()]
  bones[0].name='neck';bones[1].name='fitted'
  root.add(bones[0]);bones[0].add(bones[1])
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3))
  geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4))
  geometry.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4))
  const mesh=new T.SkinnedMesh(geometry,new T.MeshBasicMaterial())
  mesh.name='Skin'
  root.add(mesh)
  mesh.bind(new T.Skeleton(bones))
  const body={head:{rawControls:['axis0','axis1','axis2']}}
  const reference={jawOpen:.8,mouthSmileLeft:.65,eyeBlinkLeft:.6}
  const x=(a,b,c)=>.02*a*a+.006*b*c+.002*a*b*c
  const skinKeys=[]
  const rig={root,bones,count:1,bind:bones.map(b=>b.clone(false)),expression:([a,b,c])=>{
    bones[1].position.x=x(a,b,c)
    bones[1].rotation.z=.04*a*b
    bones[1].scale.y=1+.01*c
  },skinSampler:(raw,t,name)=>skinKeys.push([t,raw[0],name])}
  const frames=[]
  const {model,clip}=await exportPoseMix(rig,body,{},{head:{}},reference,null,{sample:(...args)=>frames.push(args)})
  assert.deepEqual(frames[8],[8,33,.5])
  assert.equal(clip.duration,2)
  assert.equal(bones[1].position.x,0)
  assert.deepEqual(skinKeys[16],[1,Math.fround(.8),'Expression mix'])
  assert.equal(JSON.stringify(model).includes('axis0'),false)
  root.userData.ultrahuman={poseMix:model}
  const reader=globalThis.FileReader
  globalThis.FileReader=class{
    async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}
  }
  t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader})
  const file=compactGlb(new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true,animations:[clip]})))
  const {scene,animations}=await new GLTFLoader().parseAsync(file.buffer,'')
  const pose=bindPoseMix(scene)
  const skin=scene.getObjectByName('Skin')
  const neck=scene.getObjectByName('neck')
  const check=(a,b,c)=>{
    scene.updateMatrixWorld(true)
    assert.ok(Math.abs(skin.getVertexPosition(0,new T.Vector3()).x-x(a,b,c))<1e-6)
  }
  assert.deepEqual(pose.missing,[])
  const mixer=new T.AnimationMixer(scene)
  mixer.clipAction(animations[0]).play()
  mixer.setTime(.5)
  check(.4,.325,.3)
  mixer.setTime(1)
  check(.8,.65,.6)
  mixer.stopAllAction()
  neck.position.y=.5
  pose(pose.reference)
  check(.8,.65,.6)
  pose({eyeBlinkLeft:.75,mouthSmileLeft:.4})
  check(0,.4,.75)
  pose({})
  check(0,0,0)
  assert.equal(neck.position.y,.5)
})

test('a reduced GLB has a playable expression track without facial joints',async t=>{
  const {sampleMixShapes,mixRaw}=await import('../../src/rig/pose-mix-fit.js')
  const head={rawControls:['axis0','axis1','axis2'],previewPose:()=>raw=>
    Float32Array.of(.02*raw[0]+.003*raw[1]*raw[2],.001*raw[1],.005*raw[2],0,0,0,0,0,0)}
  const initial=entries.map(({name})=>({name,delta:head.previewPose()(mixRaw(head,entries,{[name]:1}))}))
  const reference={jawOpen:.8,mouthSmileLeft:.65,eyeBlinkLeft:.6}
  const {shapes,model}=sampleMixShapes(head,{},entries,reference,initial)
  const source=new T.Group()
  source.userData.ultrahuman={poseMix:model}
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3))
  geometry.morphTargetsRelative=true
  geometry.morphAttributes.position=shapes.map(({name,delta})=>Object.assign(new T.BufferAttribute(delta,3),{name}))
  const mesh=new T.Mesh(geometry,new T.MeshBasicMaterial())
  mesh.name='Skin'
  source.add(mesh)
  const keys=[]
  const clip=reducedMixClip(source,model,head,(raw,t,name)=>keys.push([t,raw[0],name]))
  assert.deepEqual(keys[8],[1,Math.fround(.8),'Expression mix'])
  const reader=globalThis.FileReader
  globalThis.FileReader=class {
    async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}
  }
  t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader})
  const bytes=await new GLTFExporter().parseAsync(source,{binary:true,animations:[clip]})
  const file=compactGlb(new Uint8Array(bytes))
  const {scene,animations}=await new GLTFLoader().parseAsync(file.buffer,'')
  const pose=bindPoseMix(scene)
  const skin=scene.getObjectByName('Skin')
  const mixer=new T.AnimationMixer(scene)
  mixer.clipAction(animations[0]).play()
  const check=(a,b,c)=>assert.ok(Math.abs(skin.getVertexPosition(0,new T.Vector3()).x-(.02*a+.003*b*c))<1e-6)
  mixer.setTime(.5)
  check(.4,.325,.3)
  mixer.setTime(1)
  check(.8,.65,.6)
  mixer.stopAllAction()
  pose(pose.reference)
  check(.8,.65,.6)
  pose({jawOpen:.3})
  check(.3,0,0)
  pose({})
  check(0,0,0)
})
