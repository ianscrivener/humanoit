import {bindGroom} from '../../src/portrait/fiber-recipe.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {facialHairExport,writeFiberMorphs,fiberBindings} from '../../src/studio/fiber-export.js'
import {faceCurveFiles} from '../../src/studio/face-curves.js'
import {faceCapabilities} from '../../src/studio/face-capabilities.js'
import {chunks,compactGlb} from '../../src/rig/sparse.js'
import {exportPerformance} from '../../src/rig/local.js'
import {portableFiberFit} from '../../src/rig/fiber-fit.js'
import {optimizeGameScene} from '../../src/rig/optimize.js'

function fixture(mode='strands'){
  const body={baseIndex:[0,1,2],indices:[0,1,2],uv:[0,0,1,0,0,1]}
  const skin=new T.BufferGeometry()
  skin.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3))
  skin.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0,1,0,0,0,2,0,0,0],4))
  skin.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4))
  skin.morphAttributes.position=[
    Object.assign(new T.Float32BufferAttribute([0,1,0,-1,2,0,-1,0,0],3),{name:'Turn'}),
    Object.assign(new T.Float32BufferAttribute(new Float32Array(9),3),{name:'Still'})
  ]
  const group=new T.Group(),bones=[0,1,2].map(i=>Object.assign(new T.Bone(),{name:'face'+i}))
  group.add(...bones)
  const skeleton=new T.Skeleton(bones),geometry=new T.BufferGeometry()
  const attr=(name,data,size)=>geometry.setAttribute(name,new T.Float32BufferAttribute(data,size))
  attr('position',[.25,.49,0,.25,.51,0,.75,.495,0,.75,.505,0],3)
  attr('normal',[0,0,1,0,0,1,0,0,1,0,0,1],3)
  attr('fiberTangent',new Float32Array(12),3)
  attr('color',[.125,.25,.5,.75,.125,.25,.5,.75,.9,.6,.3,1,.9,.6,.3,1],4)
  attr('uv',[0,0,1,0,0,1,1,1],2)
  geometry.setIndex([0,1,2,2,1,3])
  const source=new T.Mesh(geometry,new T.MeshStandardMaterial({roughness:.45}))
  source.userData.faceFibers={layer:'brows',segments:1,verticesPerStrand:4,
    roots:[{j:0,k:3,l:6,u:.25,v:.5,id:'L-77',guide:true}],
    points:new Float32Array([.25,.5,0,.75,.5,0]),widths:new Float32Array([.02,.01])}
  source.name='Brows'
  const look={faceFidelity:true,fiberOutput:mode}
  const plan=facialHairExport(look,body,skin,skeleton,'neutral')
  group.userData.faceHair=plan.manifest
  const exportMesh=()=>plan.collect(source,new T.Matrix4())
  return {body,skin,look,source,group,bones,plan,exportMesh}
}

function close(point,expected){
  assert.ok(point.distanceTo(new T.Vector3(...expected))<1e-5,point.toArray()+' vs '+expected)
}
const center=(mesh,i=0)=>mesh.getVertexPosition(i,new T.Vector3()).lerp(mesh.getVertexPosition(i+1,new T.Vector3()),.5)

test('joint tracks and sparse facial expressions survive a binary glTF round trip',async t=>{
  const {source,group,exportMesh,bones}=fixture()
  const mesh=exportMesh()
  group.add(mesh)
  assert.equal(mesh.material.roughness,.45)
  assert.equal(mesh.geometry.attributes.fiberTangent,undefined)
  assert.ok(source.geometry.attributes.fiberTangent)
  assert.equal(source.geometry.attributes.skinWeight,undefined)
  const clip=new T.AnimationClip('Motion',1,[new T.VectorKeyframeTrack(bones[1].uuid+'.position',[0,1],[0,0,0,0,0,1])])
  const reel=new T.AnimationClip('Reel',1,[new T.NumberKeyframeTrack(mesh.uuid+'.morphTargetInfluences',[0,1],[0,0,1,0])])
  const exporter=new GLTFExporter()
  exporter.register(writer=>({writeMesh(obj,definition){writeFiberMorphs(writer,obj,definition)}}))
  // The Three.js GLB writer reads two in-memory blobs through FileReader.
  const reader=globalThis.FileReader
  globalThis.FileReader=class {
    async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}
  }
  t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader})
  const glb=compactGlb(new Uint8Array(await exporter.parseAsync(group,{binary:true,animations:[clip,reel]})))
  const {json}=chunks(glb)
  const primitive=json.meshes[0].primitives[0]
  assert.equal(primitive.targets.length,2)
  const {count,indices}=json.accessors[primitive.targets[1].POSITION].sparse
  assert.equal(count,1)
  // Godot reports an error for the shape when this view is padded to four bytes.
  assert.equal(json.bufferViews[indices.bufferView].byteLength,2)
  assert.equal(json.accessors[primitive.attributes.COLOR_0].type,'VEC4')
  assert.ok(json.nodes.some(node=>node.extras?.faceHair?.layers?.[0]?.representation==='ribbons'))
  const {scene,animations}=await new GLTFLoader().parseAsync(glb.buffer,'')
  const out=scene.getObjectByName('Brows')
  assert.deepEqual(out.morphTargetDictionary,{Turn:0,Still:1})
  assert.equal(out.isSkinnedMesh,true)
  close(center(out),[.25,.5,0])
  const mixer=new T.AnimationMixer(scene)
  mixer.clipAction(animations[0]).play()
  mixer.update(.5);scene.updateMatrixWorld(true)
  close(center(out),[.25,.5,.125])
  close(center(out,2),[.75,.5,.125])
  mixer.stopAllAction()
  mixer.clipAction(animations[1]).play()
  mixer.update(.5);scene.updateMatrixWorld(true)
  close(center(out),[-.125,.875,0])
  close(center(out,2),[.125,1.125,0])
})

test('alternate outputs are exclusive and preserve lashes in bake mode',()=>{
  assert.equal(facialHairExport({}),undefined)
  for(const mode of ['none','bake','strands','both']){
    const {source,plan,exportMesh}=fixture(mode)
    assert.equal(!!exportMesh(),mode==='strands'||mode==='both')
    source.userData.faceFibers.layer='lashes'
    assert.equal(!!exportMesh(),mode!=='none')
    assert.deepEqual(plan.manifest.layers.map(l=>l.representation),
      mode==='none'?[]:mode==='bake'?['atlas','ribbons']:['ribbons','ribbons'])
  }
  const {source,plan,exportMesh}=fixture()
  source.userData.faceFibers.shaved=true
  assert.equal(exportMesh(),undefined)
  assert.equal(plan.manifest.layers[0].shaved,1)
})

test('export support distinguishes file capabilities and excludes private settings',()=>{
  const look={faceFidelity:true,fiberOutput:'bake',faceGroom:[{name:'private guide'}]}
  assert.match(faceCapabilities(look,'game').motion,/blendshapes/)
  assert.match(faceCapabilities(look,'glb').hair,/lash/)
  assert.match(faceCapabilities(look,'faceMaps').hair,/composite/)
  assert.match(faceCapabilities(look,'faceCurves').hair,/Alembic/)
  assert.equal(faceCapabilities(look,'obj').motion,'Static')
  assert.ok(!JSON.stringify(faceCapabilities(look)).includes('private guide'))
  look.fiberOutput='none'
  assert.equal(faceCapabilities(look).hair,'Omitted')
})

test('multi-weight rows keep the original secondary budget and game LOD retains ordered ribbons',async()=>{
  const {skin,group,exportMesh}=fixture()
  skin.attributes.skinWeight.array.fill(0)
  for(let i=0;i<3;i++)skin.attributes.skinWeight.setXYZW(i,.5,0,0,0)
  skin.setAttribute('joints_1',new T.Uint16BufferAttribute([3,4,0,0,3,4,0,0,3,4,0,0],4))
  skin.setAttribute('weights_1',new T.Float32BufferAttribute([.25,.25,0,0,.25,.25,0,0,.25,.25,0,0],4))
  const mesh=exportMesh()
  group.add(mesh)
  const {skinWeight,weights_1}=mesh.geometry.attributes
  assert.equal(skinWeight.array.slice(0,4).reduce((a,b)=>a+b)+weights_1.getX(0),1)
  assert.equal(weights_1.getX(0),.125)
  const before=mesh.geometry.index
  await optimizeGameScene(group,{ratio:.1})
  assert.equal(mesh.geometry.index,before)
})

test('Alembic matches the exported local pose, with color, diameter, stable IDs and UV-split binding',async()=>{
  const {source,look,body}=fixture()
  const group=new T.Group(),portrait=new T.Group()
  group.add(portrait);portrait.add(source)
  group.position.x=10;portrait.position.set(1,2,3);portrait.scale.setScalar(.5)
  body.baseIndex.push(0);body.indices[0]=3;body.uv.push(.5,.25)
  const stage={look,figure:{group,body}}
  const read=async()=>{
    const files=await faceCurveFiles(stage)
    return {files,manifest:JSON.parse(new TextDecoder().decode(files['bindings.json']))}
  }
  const {files,manifest}=await read()
  const first=manifest.layers[0].bindings[0]
  assert.equal(manifest.layers[0].group,3)
  assert.equal(first.id,'L-77')
  assert.equal(first.guide,true)
  assert.deepEqual(first.indices,[3,1,2])
  assert.deepEqual(first.weights,[.25,.25,.5])
  assert.deepEqual(first.uv,[.375,.5625])
  const abc=Buffer.from(files['groom.abc'])
  assert.equal(abc.subarray(0,5).toString(),'Ogawa')
  const field=values=>Buffer.from(new Float32Array(values).buffer)
  assert.ok(abc.includes(field([1.125,2.25,3,1.375,2.25,3])))
  assert.ok(abc.includes(field([.01,.005])))
  assert.ok(abc.includes(Buffer.from(new Int32Array([first.groomId]).buffer)))
  assert.ok(abc.includes(field(first.uv)))
  assert.ok(abc.includes('groom_color'))
  assert.deepEqual([...new Float32Array(files['rgba.f32'].buffer).slice(0,4)],[.125,.25,.5,.75])
  // The GLB and Alembic roots scale together. Local strand data still
  // matches bindings on the original Fitted body accessor.
  const scaled=await faceCurveFiles(stage,'neutral',{globalScale:2})
  const groom=Buffer.from(scaled['groom.abc'])
  const transform=new T.Matrix4().makeScale(2,2,2)
  assert.ok(groom.includes(Buffer.from(new Float64Array(transform.elements).buffer)))
  assert.ok(groom.includes(field([1.125,2.25,3,1.375,2.25,3])))
  assert.ok(groom.includes(field([.01,.005])))
  portrait.position.x=-1
  assert.equal((await read()).manifest.layers[0].bindings[0].groomId,first.groomId)
  source.userData.faceFibers.shaved=true
  const shaved=await read()
  assert.equal(shaved.manifest.layers[0].shaved.length,1)
  assert.equal(shaved.files['groom.abc'],undefined)
  assert.equal(shaved.manifest.fiberRecipe,undefined)
  body.triangles=[0,1,2]
  bindGroom(look,body)
  look.fiberSeed=4623
  assert.deepEqual((await read()).manifest.fiberRecipe,{...look.fiberRecipe,seed:4623})
  body.triangles=[0,2,1]
  const mismatch=(await read()).manifest
  assert.equal(mismatch.fiberRecipe,undefined)
  assert.match(mismatch.faceFidelity.limitations.at(-1),/different face mesh/)
  assert.equal(source.parent,portrait)
  look.fiberOutput='none'
  await assert.rejects(read,/Enable facial hair/)
})

test('missing UVs preserve a valid skin attachment and invalid roots stop export',()=>{
  const {body,source}=fixture()
  body.uv.fill(3)
  const bind=fiberBindings(body),root=source.userData.faceFibers.roots[0]
  assert.equal(bind(root).uv,null)
  assert.throws(()=>bind({...root,l:99}),/attachment/)
  assert.throws(()=>bind({...root,v:NaN}),/attachment/)
})

test('a failed motion export restores the posed view and leaves the project intact',async()=>{
  const state={pose:'sitting',look:{faceFidelity:true},head:{expression:{smileL:.85}},attachments:{}}
  const before=structuredClone(state),calls=[]
  const ctx={snapshot:()=>state,dom:{busy:{}},fitIdentity(_,s){
    assert.equal(s.pose,'a');assert.deepEqual(s.head.expression,{})
    throw Error('synthetic failure')
  },draw:()=>calls.push('draw'),repaint:()=>calls.push('repaint')}
  await assert.rejects(exportPerformance(ctx,'Test',{fps:30}),/synthetic failure/)
  assert.deepEqual(state,before)
  assert.deepEqual(calls,['draw','repaint'])
})

function movingFace(basis){
  const {skin,body,look,group,source,bones}=fixture()
  for(let i=3;i<8;i++){
    const bone=new T.Bone()
    bones.push(bone);group.add(bone)
  }
  skin.attributes.skinIndex.array.set([0,1,2,3,4,5,6,7,0,1,2,3])
  skin.attributes.skinWeight.array.fill(.25)
  if(basis)bones[4].add(bones[7])
  const skeleton=new T.Skeleton(bones),host=new T.SkinnedMesh(skin,new T.MeshStandardMaterial())
  host.bind(skeleton,new T.Matrix4())
  const fit=portableFiberFit({root:group,bones,skeleton,count:basis?7:8},basis)
  const plan=facialHairExport(look,body,skin,skeleton,'neutral',fit)
  const mesh=plan.collect(source,new T.Matrix4())
  group.add(mesh,host)
  function pose(frame){
    bones[4].position.y=.01*Math.cos(frame*.1)
    bones[5].position.x=.007*Math.sin(frame*.15)
    bones[6].position.z=.003*Math.cos(frame*.4)
    group.updateMatrixWorld(true)
  }
  function gap(){
    const anchor=new T.Vector3()
    for(const [v,w] of [.25,.25,.5].entries())
      anchor.addScaledVector(host.getVertexPosition(v,new T.Vector3()),w)
    return 1000*center(mesh).distanceTo(anchor)
  }
  return {fit,mesh,skin,bones,group,pose,gap}
}

test('portable motion fit recovers small but mobile joints without changing the body',async()=>{
  const {fit,mesh,skin,pose,gap}=movingFace()
  const before=skin.attributes.skinWeight.array.slice(),ids=skin.attributes.skinIndex.array.slice()
  const reference=new Float32Array(8*12)
  reference[4*12+7]=10
  fit.reference={data:reference,count:1}
  let peak=0
  for(let i=0;i<31;i++){
    pose(i)
    fit.sample(i,31)
    peak=Math.max(peak,gap())
  }
  const report=await fit.finish()
  assert.equal(report.basis,'clip')
  assert.equal(report.samples,31)
  assert.equal(report.changed,1)
  assert.ok(peak>.6&&Math.abs(peak-report.peakBeforeMm)<1e-4)
  for(let i=0;i<=60;i++){
    pose(i/2)
    assert.ok(gap()<.01,'Unexpected root drift of '+gap()+' mm')
  }
  assert.deepEqual(before,skin.attributes.skinWeight.array)
  assert.deepEqual(ids,skin.attributes.skinIndex.array)
  const a=mesh.geometry.attributes
  assert.equal(a.skinWeight.itemSize,4)
  assert.equal(a.weights_1,undefined)
  for(let i=0;i<a.position.count;i++){
    const row=a.skinWeight.array.slice(i*4,i*4+4)
    assert.ok(row.every(x=>x>=0&&x<=1))
    assert.ok(Math.abs(row.reduce((a,b)=>a+b)-1)<1e-6)
  }
})

test('a neutral rig uses existing expression poses and follows the same joint on a new axis',async()=>{
  const {fit,bones,group,gap}=movingFace()
  const data=new Float32Array(8*12)
  data[4*12+7]=10 // canonical Y movement
  fit.reference={data,count:1}
  bones[4].position.set(.004,0,.01)
  group.updateMatrixWorld(true)
  assert.ok(gap()>.6)
  const report=await fit.finish()
  assert.equal(report.basis,'expressions')
  assert.equal(report.changed,1)
  assert.ok(gap()<.01)
})

test('the neutral fit accounts for body motion inherited by a face joint',async()=>{
  const bodyPose=Float32Array.from({length:7*12},(_,i)=>+(i%12%5===0))
  bodyPose[4*12+3]=.012
  const {fit,bones,group,gap}=movingFace([bodyPose])
  fit.reference={data:new Float32Array(8*12),count:1}
  bones[4].position.y=.006
  group.updateMatrixWorld(true)
  assert.ok(gap()>.7)
  const report=await fit.finish()
  assert.equal(report.basis,'poses')
  assert.equal(report.changed,1)
  assert.ok(gap()<.01)
})

test('long clips use a bounded number of samples including both endpoints',async()=>{
  const {skin,body,look,group,source,bones}=fixture()
  const skeleton=new T.Skeleton(bones),fit=portableFiberFit({root:group,bones,skeleton})
  const mesh=facialHairExport(look,body,skin,skeleton,'neutral',fit).collect(source,new T.Matrix4())
  const weights=mesh.geometry.attributes.skinWeight.array.slice()
  const captured=[],update=group.updateMatrixWorld.bind(group)
  group.updateMatrixWorld=force=>{captured.push(bones[1].position.x);update(force)}
  for(let i=0;i<501;i++){
    bones[1].position.x=i/1000
    fit.sample(i,501)
  }
  const report=await fit.finish()
  assert.equal(report.samples,256)
  assert.equal(captured.length,256)
  assert.equal(captured[0],0)
  assert.equal(captured.at(-1),.5)
  assert.equal(report.changed,0)
  assert.equal(report.peakBeforeMm,0)
  assert.deepEqual(mesh.geometry.attributes.skinWeight.array,weights)
})
