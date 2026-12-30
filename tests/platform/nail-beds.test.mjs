import test from 'node:test'
import assert from 'node:assert/strict'
import {Mesh} from 'three'
import {digitControls} from '../../src/extremities/controls.js'
import {createNailMask,nailControlAvailable,nailSupport} from '../../src/extremities/nails.js'
import {syncFingerNails,fingerNailGroup,disposeFingerNails} from '../../src/extremities/finger-nails.js'
import {syncToePlates,disposeToePlates} from '../../src/extremities/toe-plates.js'
import {createToeRefinement} from '../../src/extremities/toe-refinement.js'
import {normals} from '../../src/math/mesh.js'

// Two dorsal strips on the same side, with the hand across the midline.
// Only the joint table changes order. The vertex order stays fixed.
function character(scale=1,reverse=false){
  const jointNames=['tip','toe']
  if(reverse)jointNames.reverse()
  const jointBase=[],offsets=[],jointIds=[],anchor=[],triangles=[]
  const nailBeds={fingers:[],toes:[]}
  for(const [kind,id,jointName,y] of [['fingers','index','tip',80],['toes','bigtoe','toe',2]]){
    const joint=jointNames.indexOf(jointName)
    jointBase[joint]=[-20,y,0]
    const bed=[8,22,1,6,4,4].map(v=>v*scale)
    nailBeds[kind].push({side:'left',id,jointName,bed})
    for(let j=-2;j<=10;j++)for(let i=-6;i<=6;i++){
      const k=jointIds.length,t=j/10,u=i/4
      const h=scale*(4-1.5*u*u)*(kind==='toes'?1:-1)
      anchor.push(-.2+.001*scale*(8+14*t),y*.01+.001*h,.001*scale*(1+(kind==='toes'?6:-6)*u))
      jointIds.push(joint)
      offsets.push(k)
      if(i>-6&&j>-2)triangles.push(k-14,k-13,k,k-14,k,k-1)
    }
  }
  offsets.push(jointIds.length)
  const jointRotation=jointNames.flatMap(()=>[0,0,0,1])
  return {anchor:Float32Array.from(anchor),triangles,jointNames,jointBase:jointBase.flat(),jointRotation,
    offsets,jointIds,nailBeds}
}

function render(body){
  const mesh=new Mesh()
  const m={digits:{fingerPlates:100,toePlates:100},restPositions:body.anchor,positions:body.anchor}
  const args={body,mesh,m,look:{}}
  syncFingerNails(args)
  const fingers=fingerNailGroup(mesh),toes=syncToePlates(args)
  const plates=[fingers,toes].map(group=>{
    if(!group)return
    assert.equal(group.children.length,1)
    const [plate]=group.children
    const vertices=plate.geometry.attributes.position.array.slice()
    assert.ok(vertices.length&&vertices.every(Number.isFinite))
    assert.ok(plate.matrix.elements.every(Number.isFinite))
    return {vertices,matrix:plate.matrix.elements.slice(),joint:plate.userData.fingerJoint??plate.userData.toeJoint}
  })
  disposeFingerNails(mesh)
  disposeToePlates(mesh)
  return plates
}

test('nail plates use the supplied dimensions and follow named joints in either order',()=>{
  const small=character(),large=character(1.6,true)
  const [finger,toe]=render(large)
  assert.equal(finger.joint,'tip')
  assert.equal(toe.joint,'toe')
  assert.deepEqual([finger,toe],render(character(1.6)))
  assert.deepEqual(createNailMask(large),createNailMask(character(1.6)))
  const [a,b]=render(small)
  assert.notDeepEqual(finger.vertices,a.vertices)
  assert.notDeepEqual(toe.vertices,b.vertices)
  assert.ok(Math.abs(finger.matrix[12]+.2-.0128)<1e-6)
  assert.ok(Math.abs(toe.matrix[12]+.2-.024)<1e-6)
})

test('a seated plate uses the same bed when the character has no cached mask',()=>{
  const body=character(),mesh=new Mesh()
  const m={digits:{toePlates:100,bigtoeNailSeat:100},restPositions:body.anchor,
    positions:body.anchor,normals:normals(body.anchor,body.triangles)}
  const plates=syncToePlates({body,mesh,m,look:{}})
  const tips=createToeRefinement(body)
  const patch=tips.update(m,{},plates)
  assert.ok(patch.seated.positions.every(Number.isFinite))
  assert.notDeepEqual(patch.seated.positions,body.anchor)
  tips.dispose()
  disposeToePlates(mesh)
})

test('missing beds disable only the corresponding nail controls and plates',()=>{
  const body=structuredClone(character(1.6,true))
  const [,toe]=render(body)
  const enabled=id=>nailControlAvailable(body,'left',digitControls.find(c=>c.id===id))
  assert.ok(enabled('indexNailLength'))
  assert.ok(!enabled('middleNailWidth'))
  delete body.nailBeds.fingers
  assert.ok(!enabled('indexNailLength'))
  assert.ok(!enabled('fingerPlates'))
  assert.ok(enabled('indexLength'))
  assert.ok(enabled('bigtoeNailWidth'))
  assert.equal(nailSupport(body,'fingers').status,'unsupported')
  assert.equal(nailSupport(body,'toes','right').status,'unsupported')
  assert.equal(nailSupport(body,'toes','left').status,'available')
  assert.deepEqual(render(body),[undefined,toe])
  delete body.nailBeds
  assert.deepEqual(render(body),[undefined,undefined])
  assert.ok(!createNailMask(body).some(Boolean))
})
