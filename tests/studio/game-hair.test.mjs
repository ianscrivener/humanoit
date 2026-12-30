import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {gameHair} from '../../src/studio/game-hair.js'
import {classicShell} from '../../src/hair-studio/locks/game-shell.js'
import {N,stride,settings} from '../../src/hair-studio/curves.js'
import {lids} from '../../src/portrait/cornea.js'

function closed(g){
  const edges=new Set(),indices=g.index.array,n=g.attributes.position.count
  assert(n>0&&g.attributes.position.array.every(Number.isFinite))
  for(let i=0;i<indices.length;i++){
    const a=indices[i],b=indices[i%3===2?i-2:i+1]
    assert(a!==b&&a<n&&b<n)
    const key=n*a+b
    assert(!edges.has(key),'repeated half edge')
    edges.add(key)
  }
  for(const key of edges)assert(edges.has(key%n*n+Math.floor(key/n)),'open boundary')
}

function fixture(options){
  const count=32,out=new Float32Array(count*stride),ids=new Uint16Array(count)
  for(let i=0;i<count;i++)for(let j=0;j<N;j++)out.set([i*.001,1.7-.004*j,.03+.001*j],i*stride+3*j)
  const group=new T.Group(),root=new T.Group(),scene=new T.Scene()
  group.add(root)
  root.add(new T.Mesh(new T.BoxGeometry()))
  const skin=new T.BufferGeometry(),baseIndex=lids.flat(2)
  skin.setAttribute('position',new T.BufferAttribute(new Float32Array(baseIndex.length*3),3))
  const target=skin.attributes.position.clone()
  target.name='Blink'
  for(let i=0;i<baseIndex.length;i++)target.setY(i,-.003)
  skin.morphAttributes.position=[target]
  for(const brow of [true,false]){
    const obj=new T.Mesh(),xyz=[],roots=[]
    obj.name=brow?'Individual brow hairs':'Articulated lashes'
    for(const side of [-1,1])for(const top of [true,false])for(let i=0;i<30;i++){
      roots.push({top})
      for(let j=0;j<=6;j++)for(const edge of [-1,1]){
        xyz.push(side*(.01+.001*i)+edge*.00001,1.5+(top?.008:0)+j*.0001,.08+j*.0006)
      }
    }
    obj.geometry.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
    if(!brow)obj.userData.faceFibers={layer:'lashes',segments:6,roots}
    group.add(obj)
  }
  const hips=new T.Bone(),head=new T.Bone()
  hips.name='hips';head.name='head';hips.add(head);scene.add(hips)
  const skeleton=new T.Skeleton([hips,head])
  const figure={portrait:{face:group},studio:{root,view:{fibers:{ids,out}}},body:{baseIndex}}
  const look={groom:settings('bob'),hairColor:'#332211',browColor:'#112233'}
  const collect=gameHair(options,figure,look,skin,skeleton,new T.Matrix4(),mesh=>scene.add(mesh))
  group.traverseVisible(obj=>{
    const consumed=collect(obj)
    if(obj.isMesh)assert(consumed)
  })
  const garment=new T.Mesh()
  garment.name='Individual brow hairs'
  assert.equal(collect(garment),false)
  return scene
}

test('closed game hair and solid brows and lashes survive binary glTF roundtrip',async t=>{
  const reader=globalThis.FileReader
  globalThis.FileReader=class {async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}}
  t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader})
  const scene=fixture({hair:'shell',cards:'solid'})
  const bytes=await new GLTFExporter().parseAsync(scene,{binary:true})
  const loaded=await new GLTFLoader().parseAsync(bytes,'')
  const meshes=loaded.scene.children.filter(obj=>obj.isMesh)
  assert.deepEqual(meshes.map(m=>m.name),['Hair_shell','Solid_brows','Solid_lashes'])
  for(const mesh of meshes){
    const g=mesh.geometry
    closed(g)
    assert(!mesh.material.transparent&&!mesh.material.map)
    assert.equal(mesh.skeleton.bones[1].name,'head')
    for(const key of ['skinIndex','skinWeight'])assert(g.attributes[key].array.every((v,i)=>v===+(i%4===0)))
    if(mesh.name==='Hair_shell')continue
    assert.equal(mesh.morphTargetDictionary.Blink,0)
    assert(g.morphAttributes.position[0].array.every((v,i)=>Math.abs(v+(i%3===1?.003:0))<1e-7))
  }
})

test('omission consumes the entire preview subtree and explicit strands use the fitted knots',()=>{
  const empty=fixture({hair:'none',cards:'omit'})
  assert.equal(empty.children.length,1)
  const strands=fixture({hair:'strands',cards:'omit'}).getObjectByName('Hair strands')
  assert.equal(strands.geometry.attributes.position.count,2*32*N)
  assert(strands.geometry.attributes.position.array.every(Number.isFinite))
  assert.equal(strands.material.side,T.DoubleSide)
})

test('classic surfaces gain thickness and transparent hairlines are skipped',()=>{
  const group=new T.Group(),plane=new T.Mesh(new T.PlaneGeometry(.02,.02))
  group.add(plane)
  closed(classicShell(group))
  plane.material.transparent=true
  assert.equal(classicShell(group),undefined)
})
