import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {glb,obj} from '../../src/studio/rig-export.js'
import {chunks} from '../../src/rig/sparse.js'
import {garmentBinder,importBinder,refineExportSurface,compactGarment,garmentMaterials,garmentCoverage} from '../../src/clothing/export.js'
import {createGarmentMaterial,garmentUniforms} from '../../src/clothing/shader.js'
import {createPatch} from '../../src/dynamics/refine.js'

function mesh(){
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3))
  g.setAttribute('uv',new T.Float32BufferAttribute([0,0,1,0,0,1],2))
  g.setIndex([0,1,2])
  g.computeVertexNormals()
  return g
}
function skin(g){
  g.setAttribute('skinIndex',new T.Uint16BufferAttribute([7,0,0,0,8,0,0,0,9,0,0,0],4))
  g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4))
  return g
}

test('posed garment transfer samples the body in world metres and leaves source geometry intact',()=>{
  const body=skin(mesh()),garment=mesh()
  garment.attributes.position.setXYZ(0,.25,.5,.1)
  const before=garment.attributes.position.array.slice()
  garmentBinder(body)(garment)
  assert.deepEqual(garment.attributes.position.array,before)
  const {skinIndex:id,skinWeight:w}=garment.attributes
  assert.deepEqual([...id.array],[9,7,8,0,8,0,0,0,9,0,0,0])
  assert.deepEqual([...w.array],[.5,.25,.25,0,1,0,0,0,1,0,0,0])
  assert.deepEqual([...body.index.array],[0,1,2])
})

test('posed body export retains deformed cuff vertices, normals, UVs and normalized weights',()=>{
  const g=skin(mesh()),points=g.attributes.position.array
  const tri=g.index.array
  const patch=createPatch({anchor:points,triangles:tri,indices:tri,baseIndex:Uint32Array.of(0,1,2)})(Uint8Array.of(1,1,1))
  patch.positions.set(points)
  for(let i=0;i<patch.count;i++)patch.normals[i*3+2]=1
  patch.positions[3*3+2]=-.0015
  refineExportSurface(g,patch)
  assert.deepEqual(g.index.array,patch.triangles)
  assert.deepEqual(g.attributes.position.array,patch.positions)
  assert.deepEqual(g.attributes.normal.array,patch.normals)
  assert.equal(g.attributes.uv.getX(3),.5)
  for(let i=0;i<patch.count;i++){
    const weights=new T.Vector4().fromBufferAttribute(g.attributes.skinWeight,i)
    assert.equal(weights.toArray().reduce((s,n)=>s+n,0),1)
  }
})

test('tears remove repeated-index faces without losing the panel material slots',()=>{
  const g=mesh()
  g.setIndex([1,1,2,0,1,2,0,0,0,1,0,2])
  g.addGroup(0,6,0);g.addGroup(6,3,1);g.addGroup(9,3,2)
  assert.ok(compactGarment(g))
  assert.deepEqual([...g.index.array],[0,1,2,1,0,2])
  assert.deepEqual(g.groups,[{start:0,count:3,materialIndex:0},{start:3,count:3,materialIndex:2}])
  g.setIndex([0,0,0]);g.clearGroups();assert.equal(compactGarment(g),false)
})

test('standard GLB fallback ignores inspection colors and restores material transparency',()=>{
  const live=createGarmentMaterial({shader:'hosiery',opacity:.67,color:'#669966'},{diagnostic:'strain'})
  const materials=garmentMaterials()
  const [m,same]=materials.portable([live,live])
  assert.equal(m,same)
  assert.notEqual(m,live)
  assert.equal(m.transparent,true)
  assert.equal(m.opacity,.67)
  assert.equal(m.color.getHexString(),'669966')
  assert.equal(live.transparent,false)
  materials.dispose()
  live.dispose()
})

const trim={shader:'woven',color:'#33333c',stripedHem:true,stripeColor:'#aea7a4',stripeGap:4,stripeOffset:5,stripeWidth:8}
function sampleHem(map,mm,x=0){
  const {data,width,height}=map.image
  const offset=(x+Math.floor(mm*.001*height)*width)*4
  return [...data.subarray(offset,offset+4)]
}
test('woven GLB trim uses metre UVs and bakes only a single column without maps',()=>{
  const live=createGarmentMaterial(trim)
  const materials=garmentMaterials()
  const m=materials.portable(live,mesh())
  assert.equal(m.map.isDataTexture,true)
  assert.equal(m.map.image.width,1)
  assert.equal(m.map.colorSpace,T.SRGBColorSpace)
  assert.equal(m.map.flipY,false)
  assert.equal(m.map.wrapT,T.ClampToEdgeWrapping)
  assert.equal(m.color.getHexString(),'ffffff')
  for(const mm of [3,15,27,999])assert.deepEqual(sampleHem(m.map,mm),[51,51,60,255])
  for(const mm of [9,21])assert.deepEqual(sampleHem(m.map,mm),[174,167,164,255])
  assert.equal(live.color.getHexString(),'33333c')
  assert.equal(live.map,null)
  materials.dispose();live.dispose()
})
test('hem trim combines with a tiled print, opacity mask and independently tiled normals',()=>{
  const live=createGarmentMaterial({...trim,opacity:.68,mapScale:2})
  const u=garmentUniforms(live),materials=garmentMaterials()
  const print=new T.DataTexture(Uint8Array.of(255,255,255,255,0,0,0,255),2,1)
  const mask=new T.DataTexture(Uint8Array.of(96,0,0,255,180,0,0,255),2,1)
  const normal=new T.DataTexture(Uint8Array.of(128,128,255,255),1,1)
  for(const [key,texture] of Object.entries({colorMap:print,opacityMap:mask,normalMap:normal})){
    u['g_'+key].value=texture
    u['g_'+key+'Set'].value=true
  }
  const m=materials.portable(live,mesh())
  assert.equal(m.map.image.width,4)
  for(const mm of [9,21]){
    for(const x of [0,2])assert.deepEqual(sampleHem(m.map,mm,x),[174,167,164,96])
    for(const x of [1,3])assert.deepEqual(sampleHem(m.map,mm,x),[0,0,0,180])
  }
  assert.equal(m.transparent,true)
  assert.equal(m.opacity,.68)
  assert.notEqual(m.normalMap,normal)
  assert.equal(m.normalMap.image,normal.image)
  assert.equal(m.normalMap.repeat.x,2)
  assert.equal(normal.repeat.x,1)
  materials.dispose();live.dispose();normal.dispose();mask.dispose();print.dispose()
})

test('knit coverage follows the local strain and openings in a GLB snapshot',()=>{
  const live=createGarmentMaterial({shader:'hosiery',opacity:1,frostBodyCoverage:.8})
  const g=mesh()
  g.setAttribute('strain',new T.Float32BufferAttribute([0,.5,0],1))
  g.setAttribute('damage',new T.Float32BufferAttribute([0,0,1],1))
  garmentCoverage(g,live)
  const rgba=g.attributes.color
  assert.equal(rgba.getW(0),.8)
  assert.ok(Math.abs(rgba.getW(1)-.8/1.8)<1/255)
  assert.equal(rgba.getW(2),0)
  live.dispose()
})

test('OBJ emits only visible garment triangles in character space and excludes comparison offsets',async()=>{
  const geometry=mesh(),group=new T.Group(),bodyMesh=new T.Mesh(geometry)
  group.position.x=4
  group.add(bodyMesh)
  for(const visible of [true,false]){
    const g=new T.Group()
    g.visible=visible
    g.userData.ultrahumanGarment={name:visible?'Dress':'Hidden'}
    g.position.y=.25
    const piece=new T.Mesh(mesh())
    piece.name='Front'
    piece.geometry.setIndex([0,0,0,0,1,2])
    g.add(piece);group.add(g)
  }
  const figure={group,mesh:bodyMesh,geometry,body:{indices:geometry.index.array,baseIndex:Uint32Array.of(0,1,2),uv:geometry.attributes.uv.array,jointNames:['head'],parents:[-1]},exportNormals:()=>geometry.attributes.normal}
  const stage={figure,model:{joints:[0,0,0],rotations:[0,0,0,1]}}
  const text=await obj(stage,'Avatar')
  assert.match(text,/o Dress · Front\nv 0 0\.25 0/)
  assert.doesNotMatch(text,/Hidden/)
  assert.equal(text.match(/^f /gm).length,2)
  assert.equal(group.children[1].children[0].geometry.index.count,6)
})


test('a GLB without textures keeps the skinned mesh and leaves out images and image cards',async t=>{
  const reader=globalThis.FileReader
  globalThis.FileReader=class {async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}}
  t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader})
  const geometry=mesh(),group=new T.Group(),bodyMesh=new T.Mesh(geometry),dress=new T.Group()
  const image=()=>new T.DataTexture(Uint8Array.of(180,120,90,255),1,1)
  function add(name,material,parent=group){
    const part=new T.Mesh(mesh(),material)
    part.name=name
    part.geometry.setAttribute('color',new T.Float32BufferAttribute(Array(9).fill(.4),3))
    parent.add(part)
    return part
  }
  dress.userData.ultrahumanGarment={id:'dress',type:'outer',name:'Dress'}
  group.add(bodyMesh,dress)
  const eye=add('Left eye',new T.MeshStandardMaterial({name:'Iris',map:image(),normalMap:image()}))
  add('Eyelash cards',new T.MeshPhysicalMaterial({map:image(),transparent:true,alphaTest:.015}))
  add('Baked hair cards',new T.MeshPhysicalMaterial({map:image(),transparent:true}))
  add('Front',new T.MeshStandardMaterial({name:'Lace',color:'#669966',map:image(),transparent:true}),dress)
  const skinIndices=new Uint16Array(12),skinWeights=Float32Array.of(1,0,0,0,1,0,0,0,1,0,0,0)
  // This stage has no renderer, so a skin bake would throw.
  const figure={group,mesh:bodyMesh,geometry,surface:{library:{ready:async()=>{}}},exportNormals:()=>geometry.attributes.normal,
    body:{indices:geometry.index.array,baseIndex:Uint32Array.of(0,1,2),uv:geometry.attributes.uv.array,jointNames:['head'],parents:[-1],skinIndices,skinWeights}}
  const stage={figure,look:{},model:{joints:[0,0,0],rotations:[0,0,0,1]}}
  const {json}=chunks(await glb(stage,'Avatar',2048,null,{state:{},textures:false}))
  assert.equal(json.images,undefined)
  assert.doesNotMatch(JSON.stringify(json.materials),/Texture/)
  const parts=json.nodes.filter(node=>node.mesh!==undefined)
  assert.deepEqual(parts.map(node=>node.name).sort(),['Dress · Front','Fitted body','Left eye'])
  assert.equal(json.skins[0].joints.length,1)
  for(const part of parts)for(const {attributes} of json.meshes[part.mesh].primitives){
    assert.ok('NORMAL' in attributes&&'TEXCOORD_0' in attributes)
    assert.ok(!('COLOR_0' in attributes||'TANGENT' in attributes))
  }
  const lace=json.materials.find(m=>m.name==='Lace')
  assert.equal(lace.alphaMode,undefined)
  assert.deepEqual(lace.pbrMetallicRoughness.baseColorFactor.slice(0,3),new T.Color('#669966').toArray())
  // The live scene keeps its own materials and pigments.
  assert.ok(eye.material.map&&eye.material.normalMap&&eye.geometry.attributes.color)
})

test('imported panels use their fitted supports and final body weights, even near other surfaces',()=>{
  const binder=importBinder({anchor:new Float32Array(9),baseIndex:[2,1,0]},skin(mesh()))
  const g=mesh()
  const samples=[
    {ids:[0,1,2],coeff:[.5,0,.5]},
    {ids:[0,1,2],coeff:[0,.25,.75]},
    {ids:[0,1,2],coeff:[1,0,0]}
  ]
  binder(g,samples)
  assert.deepEqual([...g.attributes.skinIndex.array],[9,7,0,0,7,8,0,0,9,0,0,0])
  assert.deepEqual([...g.attributes.skinWeight.array],[.5,.5,0,0,.75,.25,0,0,1,0,0,0])
  assert.throws(()=>binder(g,[]),/does not match/)
  samples[0].ids[1]=9
  assert.throws(()=>binder(g,samples),/Missing body vertex/)
})

test('portable materials carry tiled weave and normal textures without changing live materials',()=>{
  const materials=garmentMaterials()
  for(const [shader,type] of [['wool','sweater'],['jersey','sandTop'],['satin','dress']]){
    const live=createGarmentMaterial({shader,weaveTiling:11,rotation:30},{type})
    const m=materials.portable(live,mesh())
    assert.equal(m.map.colorSpace,T.SRGBColorSpace)
    assert.equal(m.normalMap.colorSpace,T.NoColorSpace)
    assert.equal(m.map.wrapS,T.RepeatWrapping)
    assert.ok(m.map.image.data.some(x=>x!==255))
    assert.ok(Math.abs(m.map.rotation+Math.PI/6)<1e-6)
    assert.equal(m.normalMap.repeat.x,m.map.repeat.x)
    assert.equal(live.map,null)
    assert.equal(live.normalMap,null)
    live.dispose()
  }
  materials.dispose()
})
