import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {imageCard,removeTextures} from '../../src/studio/plain-materials.js'
import {faceCapabilities} from '../../src/studio/face-capabilities.js'

const image=()=>new T.DataTexture(Uint8Array.of(180,120,90,255),1,1)

test('plain materials drop image factors and vertex alpha but keep a clear lens',()=>{
  const cloth=new T.MeshStandardMaterial({metalness:1,metalnessMap:image(),roughnessMap:image(),emissive:'#ffffff',emissiveMap:image()})
  const strand=new T.MeshStandardMaterial({color:'#332211',vertexColors:true,transparent:true,opacity:.8})
  const lens=new T.MeshPhysicalMaterial({transmission:1,ior:1.53,anisotropy:.4})
  const film=new T.MeshStandardMaterial({transparent:true,opacity:.3})
  const root=new T.Group(),geometry=new T.BufferGeometry()
  for(const key of ['position','normal','uv','color','tangent','skinIndex','skinWeight'])
    geometry.setAttribute(key,new T.Float32BufferAttribute(12,4))
  const mesh=new T.Mesh(geometry,[cloth,strand,lens,film,cloth])
  root.add(mesh)
  const materials=removeTextures(root),[a,b,c,d,e]=mesh.material
  assert.deepEqual(Object.keys(geometry.attributes),['position','normal','uv','skinIndex','skinWeight'])
  assert.equal(materials.length,4)
  assert.equal(a,e)
  assert.equal(a.metalness,0)
  assert.equal(a.emissive.getHex(),0)
  assert.ok(!a.metalnessMap&&!a.roughnessMap&&!a.emissiveMap)
  assert.deepEqual([b.transparent,b.opacity,b.vertexColors,b.color.getHexString()],[false,1,false,'332211'])
  assert.deepEqual([c.transmission,c.ior,c.anisotropy],[1,1.53,0])
  assert.deepEqual([d.transparent,d.opacity],[true,.3])
  assert.deepEqual([cloth.metalness,strand.opacity],[1,.8])
})

test('only a see-through image marks a card',()=>{
  const card=new T.MeshStandardMaterial({map:image(),alphaTest:.3})
  assert.equal(imageCard(card),true)
  assert.equal(imageCard(new T.MeshStandardMaterial({map:image()})),false)
  assert.equal(imageCard(new T.MeshStandardMaterial({transparent:true,vertexColors:true})),false)
  assert.equal(imageCard([card,new T.MeshStandardMaterial()]),false)
})

test('the face report of a GLB without textures claims no maps or projected hair',()=>{
  const report=faceCapabilities({faceFidelity:true,fiberOutput:'bake'},'game',{textures:false})
  assert.match(report.motion,/blendshapes/)
  assert.match(report.hair,/ribbons/)
  assert.doesNotMatch(JSON.stringify(report),/roughness|projection|Projection/)
})
