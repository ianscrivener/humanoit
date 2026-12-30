import test from 'node:test'
import assert from 'node:assert/strict'
import {normals,topology} from '../../src/math/mesh.js'
import {digitNormals,digitSmoothing,flexorSprings} from '../../src/extremities/smoothing.js'
import {createFolds} from '../../src/extremities/folds.js'
import {fingers,toes} from '../../src/extremities/controls.js'

// Two adjoining non-planar quads. Vertices 1 and 4 each lose a diagonal
// and gain another. An isolated point has no smoothing force.
const original=Uint32Array.of(0,1,4,0,4,3,1,2,5,1,5,4)
const fitted=Uint32Array.of(0,1,3,1,4,3,1,2,4,2,5,4)
const rotations=Uint32Array.of(0,4,1,3,1,5,2,4)
const points=Float32Array.of(0,0,1, 3,0,-1, 7,1,0, 0,5,0, 4,6,2, 8,5,1, 10,10,10)

test('calibrated rings preserve pose and displacement without mutating the fitted graph',()=>{
  const source=topology(7,original),live=topology(7,fitted)
  const input=structuredClone({topology:live,edgeRotations:rotations})
  const smooth=digitSmoothing(input.topology,input.edgeRotations)
  const p=points.map((v,k)=>v+Math.sin(k))
  for(let i=0;i<6;i++){
    const links=source.neighbors.slice(source.offsets[i],source.offsets[i+1])
    const springs=flexorSprings(input,i)
    assert.deepEqual([...springs].sort(),[...links].sort())
    for(const rest of [undefined,points]){
      const {x,y,z,count}=smooth(i,p,rest)
      assert.equal(count,links.length)
      const sum=k=>links.reduce((s,j)=>s+p[3*j+k]-(rest?.[3*j+k]??0),0)
      assert.deepEqual([x,y,z],[sum(0),sum(1),sum(2)])
    }
  }
  const isolated=smooth(6,p,points)
  assert.equal(isolated.x/isolated.count,p[18]-points[18])
  assert.deepEqual(input,{topology:live,edgeRotations:rotations})
  assert.notDeepEqual(smooth(0,p),digitSmoothing(live)(0,p))
})

test('non-planar pad and crease normals retain their material orientation',()=>{
  const data={anchor:points,triangles:fitted,edgeRotations:rotations}
  const expected=normals(points,original),active=normals(points,fitted)
  const actual=digitNormals(data)
  assert.ok(actual.every((v,k)=>Math.abs(v-expected[k])<1e-6))
  assert.ok(actual.some((v,k)=>Math.abs(v-active[k])>.1))
  assert.equal(digitNormals(data),actual)
  assert.deepEqual(digitNormals({anchor:points,triangles:fitted}),active)
})

function hinge(hand,triangles,edgeRotations){
  const ids=['foot','ball','hand',...fingers.flatMap(id=>[1,2,3].map(i=>id+'_0'+i)),...toes.flatMap(id=>[id+'_01',id+'_02'])]
  const jointNames=['l','r'].flatMap(s=>ids.map(id=>id+'_'+s))
  const pivot=jointNames.indexOf(hand?'index_02_l':'indextoe_02_l')
  const jointBase=new Float32Array(3*jointNames.length)
  const origin=hand?[.45,1.1,.04]:[.15,.03,.14]
  jointBase.set(origin.map(x=>x*100),3*pivot)
  const jointRotation=Float32Array.from(jointNames.flatMap(()=>[0,0,0,1]))
  const anchor=points.slice(0,18).map((v,k)=>origin[k%3]+.001*(v+[-3,hand?6:-13,-1][k%3]))
  const body={anchor,triangles,edgeRotations,topology:topology(6,triangles),jointBase,jointNames,jointRotation,
    jointIds:new Uint16Array(6).fill(pivot),offsets:Uint32Array.of(0,1,2,3,4,5,6),weights:new Float32Array(6).fill(1)}
  const finish=createFolds(body)
  return amount=>{
    const digits=hand?{indexPip:amount}:{indextoeIp:amount}
    return finish({positions:anchor.slice(),rotations:jointRotation},{left:digits},{ground:false}).positions
  }
}

for(const hand of [true,false])test((hand?'finger':'toe')+' fold preserves the bend after changing both diagonals',()=>{
  const source=hinge(hand,original),active=hinge(hand,fitted,rotations)
  const bent=active(37)
  assert.notDeepEqual(bent,active(0))
  assert.notDeepEqual(bent,hinge(hand,fitted)(37))
  for(const angle of [0,12,28,35,42,37])assert.deepEqual(active(angle),source(angle))
  assert.deepEqual(active(37),bent)
})
