import {registerHooks} from 'node:module'
import test from 'node:test'
import assert from 'node:assert/strict'
import {gzipSync} from 'fflate'
import {HEAD,JOINTS,LEFT,RIGHT,LIDS,LASH} from '../../src/head/archive.js'
import {expressionMap} from '../../src/head/rig.js'
import {compareRigPoses} from '../../src/rig/pose-review.js'

// Only a synthetic face is animated. Supply an empty body solver and two
// local review shapes so no character pack is loaded by the test runner.
const entries=[{name:'smile',channels:{mouthCornerPullL:1}},{name:'jaw',channels:{jawOpen:1}}]
const tables={'rig/mapping.json':entries,'posing/solver-data.js':{
  drivers:[],twists:[],count:0,packed:Buffer.from(gzipSync(new Uint8Array())).toString('base64')
}}
const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default '+JSON.stringify(tables)}
  return next(url,ctx)
}})
const {poseFromFit}=await import('../../src/head/index.js')
const {animateIdentity}=await import('../../src/motion/frame.js')
const {fittedShapes,decodeShapes,loadRigShapes}=await import('../../src/rig/morphs.js')
hooks.deregister()

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' vs '+b)
function figure(){
  const n=LIDS+LASH
  const anchor=new Float32Array(HEAD*3)
  anchor.set([.024,1.53,.116],3*6135)
  anchor.set([.015,1.56,.119],3*11424)
  anchor.set([.032,1.58,.107],3*5111)
  anchor.set([.032,1.55,.112],3)
  const raw=['mouthCornerPullL','jawOpen','eyeBlinkL','eyeLookLeftL','browRaiseInL']
  const offsets=new Uint16Array(809).fill(5)
  offsets.set([0,1,2,3,4,5]);offsets.fill(6,264)
  const db={raw,mask:new Float32Array(HEAD).fill(1),mirror:new Uint16Array(HEAD),
    fit:[1,0,0,0,0,1,0,0,0,0,1,0],native:new Float32Array(n*3),
    skinIds:new Uint16Array(n),skinWeights:new Float32Array(n).fill(1),
    skinOffsets:Uint32Array.from({length:n+1},(_,i)=>i),
    parents:new Uint16Array(JOINTS),bindOrigin:new Float32Array(JOINTS*3),
    bindLocal:new Float32Array(JOINTS*9),bindRot:Float32Array.from({length:JOINTS*9},(_,i)=>+(i%9%4===0)),
    jointControlOffsets:offsets,jointChannels:[10,19,28,36,46,11],jointValues:[.5,-1,-.6,.35,.4,.2],
    psdRows:[263,263],psdCols:[0,1],psdValues:[1,1]}
  db.skinIds[6135]=1
  db.skinIds[HEAD]=2
  db.skinIds[2]=3
  db.skinIds[LEFT]=4
  db.skinIds[3]=5
  const base=new Float32Array(JOINTS*3)
  const fit={rest:db.native,base,lids:{open:base}}
  const previewPose=s=>poseFromFit(db,anchor,s,fit)
  const head={rawControls:raw,mappedExpressions:entries,previewPose,previewJoints:()=>previewPose({})}
  return {db,anchor,head,fit,inputs:expressionMap(db)}
}

test('fitted joint motion, surface compression and a worker clone agree across half poses and neutral return',()=>{
  const {db,anchor,fit,head,inputs}=figure()
  const settings={faceFidelity:true}
  const live=head.previewPose(settings),joints=head.previewJoints()
  const worker=poseFromFit(structuredClone(db),anchor.slice(),settings,structuredClone(fit))
  const neutral=live(inputs({})),dst=neutral.slice()
  for(const t of [.5,1,.27,0]){
    const raw=inputs({...settings,expression:{smileL:t,jawOpen:t,blinkL:t,lookX:-t,browLiftL:t}})
    const p=live(raw)
    assert.deepEqual(worker(raw,dst),p)
    near(p[3*6135+1]-neutral[3*6135+1],.005*t)
    near(p[3*6135+2]-neutral[3*6135+2],.002*t*t)
    near(p[3*HEAD+1],-.01*t)
    near(p[7],-.006*t)
    near(p[3*LEFT],.0035*t)
    near(p[10],.004*t)
    if(t)assert.ok(p[4]>joints(raw)[4])
    else assert.deepEqual(p,neutral)
  }
})

test('round-tripped fitted shapes agree at full strength and expose nonlinear combination deltas',async()=>{
  const {head}=figure()
  const settings={faceFidelity:true}
  const saved=decodeShapes(await fittedShapes(head,settings))
  for(const entry of entries){
    const [,full]=compareRigPoses(head,settings,[entry],saved)
    assert.ok(full.shapes.peakMm<.001)
  }
  const [half,full]=compareRigPoses(head,settings,entries,saved)
  near(half.shapes.peakMm/1000,.0005)
  near(full.shapes.peakMm/1000,.002)
})

test('retaining an untracked frame keeps the authored controls. A tracked neutral frame clears the pose',()=>{
  const {anchor,head,inputs}=figure()
  const state={look:{faceFidelity:true},head:{expression:{smileL:.5,seal:.25},rawExpression:{jawOpen:.5}}}
  const before=structuredClone(state)
  const raw=inputs({...state.head,faceFidelity:true})
  const p=head.previewPose({faceFidelity:true})(raw)
  const parts={raw,anchor:p.slice(0,HEAD*3),teeth:p.slice(HEAD*3,LEFT*3),eyeLeft:p.slice(LEFT*3,RIGHT*3),
    eyeRight:p.slice(RIGHT*3,LIDS*3),lashes:p.slice(LIDS*3)}
  const model={head:parts,positions:parts.anchor,headProjection:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}
  const body={anchor,head,triangles:[],jointNames:[]}
  const actor=animateIdentity(body,model,state,{sampler:()=>t=>t?{raw:new Float32Array(263)}:{}})
  assert.equal(actor.pose(0),model)
  actor.apply(state)
  assert.deepEqual(state,before)
  const neutral=actor.pose(1)
  near(neutral.positions[3*6135+1],anchor[3*6135+1])
  near(neutral.positions[4],anchor[4])
  actor.apply(state)
  assert.deepEqual(state.head,{expression:{},rawExpression:{}})
})

test('GLB review clip and standalone adapter drive the same half and combined targets after decoding',async t=>{
  const T=await import('three')
  const {GLTFExporter}=await import('three/addons/exporters/GLTFExporter.js')
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js')
  const {compactGlb}=await import('../../src/rig/sparse.js')
  const {shapeReel}=await import('../../src/rig/animation.js')
  const {buildPoseGrid}=await import('../../src/rig/pose-review.js')
  const {bindPoseGrid}=await import('../../src/rig/pose-grid.js')
  const {facialHairExport,writeFiberMorphs}=await import('../../src/studio/fiber-export.js')
  const {head,db}=figure()
  db.skinIds[LEFT]=1
  const settings={faceFidelity:true}
  const saved=decodeShapes(await fittedShapes(head,settings))
  const {grid,shapes}=buildPoseGrid(head,settings,entries,saved)
  const scene=new T.Group()
  scene.userData.ultrahuman={poseGrid:grid}
  function part(name,vertex){
    const geometry=new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3))
    geometry.morphTargetsRelative=true
    geometry.morphAttributes.position=shapes.map(({name,delta})=>{
      const attr=new T.Float32BufferAttribute(new Float32Array(9),3)
      attr.array.set(delta.subarray(3*vertex,3*vertex+3))
      attr.name=name
      return attr
    })
    const mesh=new T.Mesh(geometry,new T.MeshBasicMaterial())
    mesh.name=name
    scene.add(mesh)
    return geometry
  }
  const skin=part('Sampled',6135).clone()
  part('Eye',LEFT)
  part('Teeth',HEAD)
  // A synthetic ribbon rooted at vertex zero. The sparse hair exporter
  // computes its targets from the skin rather than reusing the input data.
  const bone=new T.Bone()
  scene.add(bone)
  skin.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(12),4))
  skin.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4))
  const body={baseIndex:[0,1,2],indices:[0,1,2],uv:[0,0,1,0,0,1]}
  const hair=facialHairExport(settings,body,skin,new T.Skeleton([bone]),'neutral')
  const ribbon=new T.Mesh(new T.PlaneGeometry(.002,.02),new T.MeshStandardMaterial())
  ribbon.name='Fiber'
  ribbon.geometry.translate(0,-.01,0)
  ribbon.geometry.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(12),3))
  ribbon.userData.faceFibers={layer:'brows',roots:[{j:0,k:3,l:6,u:0,v:0}],segments:1,verticesPerStrand:4}
  scene.add(hair.collect(ribbon,new T.Matrix4()))
  const clip=shapeReel(scene,grid)
  assert.equal(clip.tracks.length,4)
  const existing=globalThis.FileReader
  globalThis.FileReader=class{
    async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}
  }
  t.after(()=>{if(existing)globalThis.FileReader=existing;else delete globalThis.FileReader})
  const writer=new GLTFExporter()
  writer.register(w=>({writeMesh(obj,def){writeFiberMorphs(w,obj,def)}}))
  const exported=await writer.parseAsync(scene,{binary:true,animations:[clip]})
  const file=compactGlb(new Uint8Array(exported))
  const gltf=await new GLTFLoader().parseAsync(file.buffer,'')
  const mixer=new T.AnimationMixer(gltf.scene)
  mixer.clipAction(gltf.animations[0]).play()
  function verify(smile,jaw){
    gltf.scene.updateMatrixWorld(true)
    const position=(name,i=0)=>gltf.scene.getObjectByName(name).getVertexPosition(i,new T.Vector3())
    const p=position('Sampled')
    near(p.y,.005*smile)
    near(p.z,.002*smile*jaw)
    near(position('Eye').distanceTo(p),0)
    near(position('Teeth').y,-.01*jaw)
    near(position('Fiber').lerp(position('Fiber',1),.5).distanceTo(p),0)
  }
  mixer.setTime(1.575)
  verify(.5,.5)
  mixer.setTime(1.75)
  verify(1,1)
  const sample=bindPoseGrid(gltf.scene)
  for(const [x,y] of [[.5,.5],[1,1],[.25,.75],[0,0]]){
    sample(x,y)
    verify(x,y)
  }
})

test('changing fidelity refits only mismatched shapes and ignores the authored expression',async()=>{
  const {head}=figure()
  const legacy=await fittedShapes(head,{})
  const calibrated=await fittedShapes(head,{faceFidelity:true})
  assert.notDeepEqual(legacy,calibrated)
  for(const [flag,data] of [[undefined,legacy],[false,legacy],[true,calibrated]])for(const active of [true,false]){
    const attachment={id:'fixture',...(flag==null?{}:{faceFidelity:flag})}
    const project={look:{faceFidelity:active},head:{expression:{seal:1},rawExpression:{jawOpen:1}},attachments:{rigShapes:attachment}}
    const before=structuredClone(project)
    let count=0
    const shapes=await loadRigShapes(head,project,async id=>{assert.equal(id,'fixture');return data},()=>count++)
    assert.equal(count>0,!!flag!==active)
    assert.deepEqual(shapes,decodeShapes(active?calibrated:legacy))
    assert.deepEqual(project,before)
  }
  assert.equal(await loadRigShapes(head,{attachments:{}},()=>assert.fail()),null)
})

test('the original review reel keeps every mapping, timestamp and weight without samples',async()=>{
  const {shapeReel}=await import('../../src/rig/animation.js')
  const group={traverse:fn=>fn({uuid:'original',morphTargetInfluences:[0,0]})}
  const clip=shapeReel(group)
  const [track]=clip.tracks
  assert.equal(track.name,'original.morphTargetInfluences')
  assert.deepEqual(track.times,Float32Array.of(0,.35,.7,1.05,1.4))
  assert.equal(clip.duration,track.times.at(-1))
  assert.deepEqual(track.values,Float32Array.of(0,0,1,0,0,0,0,1,0,0))
})
