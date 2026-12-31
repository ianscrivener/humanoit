import * as T from 'three'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {importAccessory} from '../../src/accessories/import.mjs'
import {encodeSet, decodeSet} from '../../src/accessories/contract.mjs'
import {mountAccessory} from '../../src/accessories/runtime.mjs'

const opts = {anchor: 'head', name: 'shape.glb'}
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const near = (a,b) => assert.ok(a.length === b.length && a.every((v,k) => Math.abs(v-b[k]) < 1e-5),
  JSON.stringify(a) + ' differs from ' + JSON.stringify(b))

// Tiny, asset-free, parent-last palette. A shared transform offsets the mesh
// bind by +1m. The source node's own transform must not be applied twice.
function fixture({rigid = false, image = false, branch = false, change = () => {}} = {}) {
  const d = {asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}], nodes:[
    {name:'mount',translation:[1,0,0],children:rigid ? [1] : [1,2]},
    {name:'mesh',mesh:0}
  ], accessors:[],bufferViews:[],buffers:[],materials:[{name:'polished',doubleSided:true,
    pbrMetallicRoughness:{baseColorFactor:[0,1,0,1],metallicFactor:.4,roughnessFactor:.2}}]}
  const chunks = []
  let size = 0
  function view(buffer) {
    const data = Buffer.from(buffer.buffer,buffer.byteOffset,buffer.byteLength)
    const i = d.bufferViews.push({buffer:0,byteOffset:size,byteLength:data.length})-1
    const pad = (4-data.length%4)%4
    chunks.push(data,Buffer.alloc(pad))
    size += data.length+pad
    return i
  }
  function acc(type,values,componentType=5126,normalized=false) {
    const ArrayType = {5126:Float32Array,5123:Uint16Array,5121:Uint8Array}[componentType]
    return d.accessors.push({type,count:values.length/({SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}[type]),
      componentType, normalized,bufferView:view(new ArrayType(values))})-1
  }
  const attr = {POSITION:acc('VEC3',[0,0,0, 0,.25,0, 1,.25,0]),
    NORMAL:acc('VEC3',[0,0,1, 0,0,1, 0,0,1]),TEXCOORD_0:acc('VEC2',[0,0, 1,0, 1,1])}
  d.accessors[attr.POSITION].min=[0,0,0]
  d.accessors[attr.POSITION].max=[1,.25,0]
  d.meshes=[{name:'triangle',primitives:[{attributes:attr,indices:acc('SCALAR',[0,1,2],5123),material:0}]}]
  if (image) {
    d.images=[{bufferView:view(Buffer.from(pixel,'base64')),mimeType:'image/png'}]
    d.textures=[{source:0}]
    d.materials[0].pbrMetallicRoughness.baseColorTexture={index:0}
    d.materials[0].normalTexture={index:0}
    d.materials[0].alphaMode='MASK'
  }
  if (!rigid) {
    d.nodes[1].skin=0
    d.nodes.push({name:'stem',children:branch ? [3,4] : [3]}, {name:'blade',translation:[0,.25,0]})
    if (branch) d.nodes.push({name:'sibling',translation:[.25,0,0]})
    const bind = (x,y) => [1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,0,1]
    const matrices = [...bind(0,-.25),...bind(0,0),...(branch?bind(-.25,0):[])]
    d.skins=[{skeleton:2,joints:branch ? [3,2,4] : [3,2], inverseBindMatrices:acc('MAT4',matrices)}]
    attr.JOINTS_0=acc('VEC4',[1,0,0,0, 0,1,0,0, 0,0,0,0],5121)
    attr.WEIGHTS_0=acc('VEC4',[255,0,0,0, 85,170,0,0, 255,0,0,0],5121,true)
    const input=acc('SCALAR',[0,1])
    d.accessors[input].min=[0]; d.accessors[input].max=[1]
    const output=acc('VEC4',[0,0,0,1, 0,0,Math.SQRT1_2,Math.SQRT1_2])
    d.animations=[{name:'swing',samplers:[{input,output}],channels:[{sampler:0,target:{node:3,path:'rotation'}}]}]
  }
  change(d,attr,acc)
  d.buffers=[{byteLength:size}]
  const json = Buffer.from(JSON.stringify(d))
  const padded = Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)])
  const uint = (...v) => Buffer.from(new Uint32Array(v).buffer)
  return Buffer.concat([uint(0x46546c67,2,28+padded.length+size,padded.length,0x4e4f534a),
    padded,uint(size,0x004e4942),...chunks])
}

test('rejects non-GLB payloads and external sources before touching Three', async () => {
  await assert.rejects(importAccessory(null,new Uint8Array(10),opts),/complete binary GLB/)
  await assert.rejects(importAccessory(null,fixture({change:d=>{d.images=[{uri:'image.png'}]}}),opts),/embedded/)
})

test('rigid source preserves transforms, texture bytes, colour, labels and original digest', async () => {
  const bytes=fixture({rigid:true,image:true,change:d=>{d.nodes[1].translation=[0,.5,0]}})
  const src=await importAccessory(T,bytes,{...opts,name:'folder/shape.glb',origin:[1,0,0],offset:[0,.1,0]})
  assert.equal(src.kind,'rigid')
  assert.equal(src.source.name,'shape.glb')
  assert.equal(src.source.sha256,createHash('sha256').update(bytes).digest('hex'))
  assert.equal(src.label,'triangle')
  assert.deepEqual(src.parts[0].positions,[0,.5,0, 0,.75,0, 1,.75,0])
  const m=src.parts[0].material
  assert.equal(m.map,'data:image/png;base64,'+pixel)
  assert.equal(m.normalMap,m.map)
  assert.equal(m.color,'#00ff00')
  assert.equal(m.name,'polished')
  assert.equal(m.alphaTest,.5)
  assert.deepEqual(decodeSet(encodeSet([src])),[src])
})

test('reorders by parent, preserves the nonzero palette and reproduces a posed vertex', async () => {
  const buf=fixture()
  const bytes=buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength)
  const item=await importAccessory(T,bytes,opts)
  assert.equal(item.kind,'chain')
  assert.deepEqual(item.joints.map(j=>[j.name,j.parent]),[['stem',-1],['blade',0]])
  assert.deepEqual(item.parts[0].joints.slice(4,6),[1,0])
  assert.deepEqual(item.parts[0].weights.slice(4,6),[85/255,170/255])
  assert.equal(item.tracks[0].joint,1)
  const frame={names:['head'],joints:[0,1,0],rotations:[0,0,0,1]}
  const scene=new T.Group()
  const mounted=mountAccessory(T,item,scene,frame)
  await mounted.ready
  function vertex(t) {
    mounted.update(frame,t)
    const mesh=mounted.meshes[0]
    return mesh.getVertexPosition(2,new T.Vector3()).applyMatrix4(mesh.matrixWorld).toArray()
  }
  near(vertex(0),[2,1.25,0])
  near(vertex(1),[1,2.25,0])
  mounted.dispose()
  assert.equal(scene.children.length,0)
})

test('recognizes a branch and handles static ancestors and explicit clip selection', async () => {
  const bytes=fixture({branch:true,change:d=>{
    d.nodes[0].rotation=[0,0,Math.SQRT1_2,Math.SQRT1_2]
    d.animations.push(structuredClone(d.animations[0]))
  }})
  await assert.rejects(importAccessory(T,bytes,opts),/clip index/)
  const item=await importAccessory(T,bytes,{...opts,clip:1,side:'left'})
  assert.equal(item.kind,'branch')
  assert.equal(item.joints.filter(j=>j.role==='rib').length,2)
  near(item.parts[0].positions.slice(6,9),[.75,1,0])
  near(item.joints[0].quaternion,[0,0,Math.SQRT1_2,Math.SQRT1_2])
})

test('rejects bad bindings, graph corruption, unsupported channels and unreadable accessors',async()=>{
  for(const [mutate,reason] of [
    [d=>{d.nodes[3].translation=[0,.5,0]},/inverse binds/],
    [d=>{d.nodes[2].children=[0]},/Cycle/],
    [d=>{d.nodes[2].children=[];d.nodes[0].children.push(3)},/connected/],
    [d=>{d.nodes[3].name='stem'},/duplicate joint/],
    [d=>{d.nodes[1].skin=1},/one skin/],
    [d=>{d.skins[0].skeleton=3},/skeleton root/],
    [(d,a)=>{delete a.WEIGHTS_0},/Missing skin/],
    [(d,a)=>{a.JOINTS_1=a.JOINTS_0},/four joint/],
    [(d,a,acc)=>{a.WEIGHTS_0=acc('VEC4',Array(12).fill(.5))},/weight sum/],
    [(d,a,acc)=>{a.JOINTS_0=acc('VEC4',Array(12).fill(22),5121)},/palette/],
    [d=>{d.animations[0].samplers[0].interpolation='CUBICSPLINE'},/linear/],
    [d=>{d.animations[0].channels.push(d.animations[0].channels[0])},/Duplicate animation/],
    [d=>{d.animations[0].channels[0].target.path='weights'},/rotation tracks/],
    [(d,a)=>{d.accessors[a.NORMAL].count=2},/attribute count/],
    [d=>{d.bufferViews[0].byteLength=4},/accessor range/],
    [d=>{d.accessors[0].sparse={}},/sparse/],
    [d=>{d.materials[0].occlusionTexture={index:0}},/material layers/]
  ]) await assert.rejects(importAccessory(T,fixture({change:mutate}),opts),reason)
})

test('reads a native Three.js export with skin and linear rotation keys',async t=>{
  if (!globalThis.FileReader) {
    globalThis.FileReader = class {
      async readAsArrayBuffer(blob) {
        this.result = await blob.arrayBuffer()
        this.onloadend()
      }
    }
    t.after(()=>{delete globalThis.FileReader})
  }
  const {GLTFExporter}=await import('three/examples/jsm/exporters/GLTFExporter.js')
  const out=new T.Group(),base=new T.Bone(),tip=new T.Bone()
  base.name='hinge';tip.name='blade';tip.position.y=.25
  out.add(base);base.add(tip);out.updateMatrixWorld(true)
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute([0,0,0, 0,.25,0, 1,.25,0],3))
  g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0, 0,1,0,0, 1,0,0,0],4))
  g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0, .25,.75,0,0, 1,0,0,0],4))
  const mesh=new T.SkinnedMesh(g,new T.MeshStandardMaterial())
  mesh.name='fin';mesh.bind(new T.Skeleton([base,tip]))
  out.add(mesh)
  const track=new T.QuaternionKeyframeTrack('blade.quaternion',[0,1],[0,0,0,1, 0,0,Math.SQRT1_2,Math.SQRT1_2])
  const clip=new T.AnimationClip('flutter',1,[track])
  const bytes=await new GLTFExporter().parseAsync(out,{binary:true,trs:true,animations:[clip]})
  const item=await importAccessory(T,bytes,opts)
  assert.equal(item.kind,'chain')
  assert.equal(item.parts[0].name,'fin')
  assert.deepEqual(item.parts[0].weights,Array.from(g.attributes.skinWeight.array))
  near(item.tracks[0].values,Array.from(track.values))
})
