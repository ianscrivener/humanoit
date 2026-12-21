import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {projector} from '../../src/portrait/attachment.js'
import {browStyle} from '../../src/portrait/brows.js'
import {fittedBrows} from '../../src/portrait/brow-fibers.js'
import {fiberState} from '../../src/portrait/fiber-light.js'
import {fiberShadows} from '../../src/portrait/fiber-shadow.js'
import {facialHairExport} from '../../src/studio/fiber-export.js'

function forehead(){
  const xyz=[],triangles=[]
  for(let y=0;y<=9;y++)for(let x=-10;x<=10;x++){
    const i=xyz.length/3
    xyz.push(x*.006,1.6+y*.006,.11-x*x*.00026)
    if(x>-10&&y)triangles.push(i-22,i-21,i,i-22,i,i-1)
  }
  return {anchor:Float32Array.from(xyz),triangles}
}
const style=options=>browStyle({faceFidelity:true,browDensity:62,browLengthMm:17,...options},.5,{})

function setup(t){
  const data=forehead(),probe=projector(data,false,true).sample
  const face=new T.Group(),positions=data.anchor.slice(),head={anchor:data.anchor,scale:.95}
  const make=parent=>fittedBrows(data,parent,new T.Matrix4(),probe)
  const control=new T.Group(),cpu=make(control),brows=make(face)
  cpu.update(style(),head,positions)
  const previous=globalThis.WebGL2RenderingContext
  globalThis.WebGL2RenderingContext=class{}
  t.after(()=>{
    if(previous)globalThis.WebGL2RenderingContext=previous
    else delete globalThis.WebGL2RenderingContext
    cpu.dispose();brows.dispose()
  })
  const update=options=>brows.update(style(options),head,positions)
  update()
  const mesh=face.getObjectByName('Fitted brow fibers'),dots=face.getObjectByName('Brow follicles')
  function raise(amount){
    for(let i=0;i<positions.length;i+=3){
      const lift=positions[i]>0?amount:0
      positions[i+1]=data.anchor[i+1]+lift
      positions[i+2]=data.anchor[i+2]+lift*positions[i]*4
    }
    cpu.pose(head,positions)
    brows.pose(head,positions)
  }
  return {face,mesh,dots,update,raise,reference:control.getObjectByName(mesh.name)}
}

test('brow playback uploads only the welded patch; export and picking sync exact CPU geometry once',t=>{
  const {mesh,dots,raise,update,reference}=setup(t)
  const state=fiberState(mesh),{pose}=state
  const {position}=mesh.geometry.attributes,marks=dots.geometry.attributes.position
  const {groomSkin,groomPath}=pose.uniforms,version=groomSkin.value.version
  const path=groomPath.value
  assert.ok(pose.count>100)
  assert.equal(pose.count,position.count/2)
  assert.equal(dots.material.uniforms.groomSkin,groomSkin)
  assert.ok(path.image.data.some((v,i)=>i%12===6&&v!==0),'includes tips beyond the patch')
  raise(0)
  update({browGray:60})
  assert.equal(groomSkin.value.version,version)
  update()
  for(const lift of [.002,.006,.004])raise(lift)
  assert.equal(groomSkin.value.version,version+3)
  assert.equal(groomPath.value,path)
  assert.equal(position.version,0)
  assert.equal(marks.version,0)
  const output=obj=>facialHairExport({faceFidelity:true}).collect(obj,new T.Matrix4())
  const actual=output(mesh),expected=output(reference)
  for(const key of ['position','normal','uv','color'])
    assert.deepEqual(actual.geometry.attributes[key].array,expected.geometry.attributes[key].array)
  for(const key of ['points','widths'])
    assert.deepEqual(mesh.userData.faceFibers[key],reference.userData.faceFibers[key])
  assert.equal(position.version,1)
  const ray=new T.Raycaster()
  mesh.raycast(ray,[])
  assert.equal(position.version,1)
  raise(0)
  mesh.raycast(ray,[])
  assert.equal(position.version,2)
  assert.deepEqual(position.array,reference.geometry.attributes.position.array)
  for(let i=0;i<position.count;i++)
    assert.ok(state.bounds.containsPoint(new T.Vector3().fromBufferAttribute(position,i)))
})

test('shaving and regrowing rebind the shared GPU uniforms and dispose the replaced textures',t=>{
  const {mesh,dots,raise,update}=setup(t)
  const state=fiberState(mesh),{uniforms}=state.pose,skin=uniforms.groomSkin.value
  let disposed=0
  for(const {value} of Object.values(uniforms))if(value?.isTexture)
    value.addEventListener('dispose',()=>disposed++)
  update({browLengthMm:0})
  assert.ok(dots.visible&&mesh.userData.faceFibers.shaved)
  assert.equal(disposed,3)
  assert.equal(state.pose.uniforms,uniforms)
  assert.notEqual(uniforms.groomSkin.value,skin)
  const quad=dots.geometry.attributes.position
  raise(.005)
  assert.equal(quad.version,0)
  dots.raycast(new T.Raycaster(),[])
  assert.equal(quad.version,1)
  assert.ok(quad.array.some(v=>v>1.6))
  update({browDensity:0})
  assert.equal(state.pose,undefined)
  assert.equal(uniforms.groomSkin.value,null)
  assert.equal(mesh.visible||dots.visible,false)
  update()
  assert.equal(state.pose.uniforms,uniforms)
  assert.ok(mesh.visible&&mesh.material.defines.FIBER_POSE)
  const body=new T.Mesh(undefined,new T.MeshStandardMaterial()),face=mesh.parent
  fiberShadows(body,{face,group:face})
  const camera=new T.OrthographicCamera(-1,1,2,0,.01,5)
  const renderer={info:{render:{frame:1}},getCurrentViewport:v=>v.set(0,0,800,800)}
  body.onBeforeRender(renderer,new T.Scene(),camera,body.geometry,body.material)
  assert.equal(mesh.geometry.attributes.position.version,1)
  assert.ok(state.fiberField.value.image.data.some(x=>x>0))
  body.material.dispose()
})

test('GPU station tables carry moving skin normals, tapered width and the local frame of free tips',t=>{
  const {mesh,raise,reference}=setup(t)
  const {groomSkin,groomPath,groomScale}=fiberState(mesh).pose.uniforms
  const data=groomPath.value.image.data,skin=groomSkin.value.image.data
  const sample=i=>new T.Vector3().fromArray(skin,4*i)
  const {points,widths}=reference.userData.faceFibers
  for(const lift of [.007,0]){
    raise(lift)
    for(let i=0;i<widths.length;i++){
      const j=12*i,[a,b,c]=data.subarray(j,j+3),u=data[j+4],v=data[j+5]
      const blend=k=>sample(a+k).multiplyScalar(1-u-v).addScaledVector(sample(b+k),u).addScaledVector(sample(c+k),v)
      const n=blend(1).normalize(),edge=sample(b).sub(sample(a)).projectOnPlane(n).normalize()
      const scale=groomScale.value
      const p=blend(0).addScaledVector(n,data[j+11]*scale)
        .addScaledVector(edge,data[j+6]*scale).addScaledVector(n.cross(edge),data[j+7]*scale)
      assert.ok(p.distanceTo(new T.Vector3().fromArray(points,i*3))<3e-7)
      assert.ok(Math.abs(data[j+3]*scale-widths[i])<1e-10)
    }
    assert.equal(mesh.geometry.attributes.position.version,0)
  }
})
