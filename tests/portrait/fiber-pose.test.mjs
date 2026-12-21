import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Group,Mesh,MeshStandardMaterial,Scene,OrthographicCamera} from 'three'
import {createBeard} from '../../src/portrait/beard.js'
import {fiberState} from '../../src/portrait/fiber-light.js'
import {fiberShadows} from '../../src/portrait/fiber-shadow.js'

test('GPU playback updates skin only and regenerates CPU ribbons on export or software shadow fallback',t=>{
  const anchor=new Float32Array([.041,1.524,.096,.055,1.524,.096,.041,1.536,.096])
  const positions=anchor.slice(),face=new Group(),scene=new Scene()
  const draw=createBeard({anchor,triangles:[0,1,2]},face)
  const look={faceFidelity:true,beardDensity:100,beardCheeks:100,beardLengthMm:5}
  const update=()=>draw({anchor},look,positions)
  const previous=globalThis.WebGL2RenderingContext
  globalThis.WebGL2RenderingContext=class{}
  t.after(()=>{
    if(previous)globalThis.WebGL2RenderingContext=previous
    else delete globalThis.WebGL2RenderingContext
  })
  update()
  const mesh=face.getObjectByName('Beard'),{pose}=fiberState(mesh)
  const position=mesh.geometry.attributes.position
  const {groomPath,groomSkin}=pose.uniforms
  const path=groomPath.value,version=groomSkin.value.version
  update()
  assert.equal(groomSkin.value.version,version)
  positions[5]+=.001
  update()
  assert.equal(groomSkin.value.version,version+1)
  assert.equal(groomPath.value,path)
  assert.equal(position.version,0)
  const before=mesh.userData.faceFibers.points.slice()
  assert.equal(position.version,1)
  pose.sync()
  assert.equal(position.version,1)
  positions[5]+=.003
  update()
  assert.equal(position.version,1)
  const head=new Mesh(undefined,new MeshStandardMaterial()),camera=new OrthographicCamera(-1,1,2,0,.01,5)
  camera.position.z=1
  camera.updateMatrixWorld()
  fiberShadows(head,{group:face,face})
  const renderer={info:{render:{frame:1}},getCurrentViewport:v=>v.set(0,0,800,800)}
  head.onBeforeRender(renderer,scene,camera,head.geometry,head.material)
  assert.equal(position.version,2)
  assert.notDeepEqual(mesh.userData.faceFibers.points,before)
  head.material.dispose()
})
