import test from 'node:test'
import assert from 'node:assert/strict'
import {fitEdges} from '../../src/character/fit-edges.js'
import {packModel} from '../../src/conform/fit-runtime.js'
import {extendSeam} from '../../src/conform/fit-template.js'
import {normals,topology} from '../../src/math/mesh.js'

test('surface rotations retain every fitted triangle and only the sampled curve segments',()=>{
  const data={vertexCount:32,
    contours:[{anchors:[[2,0,1,.4,.5,.1]]},{}],
    keypoints:[{anchor:[4,3,5,.1,.3,.6]}],
    surface:[[[8,7,6,.2,.1],12],[6,13]],
    scanSupports:{
      customKeypoints:[{index:11,anchor:[9,10,.4,.2]}],
      customFaceLandmarks:[{index:12,anchor:[14,13,.1,.1]}],
      customFaceCurves:[{indices:[16,17,15]},{indices:[19,20,18],loop:true}]
    }}
  const edges=fitEdges(data)
  const expected=new Set()
  for(const a of [0,3,6,9,12,18]){
    expected.add(a*32+a+1)
    expected.add(a*32+a+2)
    expected.add((a+1)*32+a+2)
  }
  expected.add(16*32+17)
  expected.add(15*32+17)
  assert.deepEqual(edges,expected)
  assert.equal(fitEdges({vertexCount:4}).size,0)
})

test('scan normals and template seam interpolation use live triangles even with stale import neighbors',()=>{
  // The format validates a fixed vertex and face count. Use a single
  // synthetic quad and pad with an unrelated triangle at vertices 4–6.
  const vertexCount=54412
  const triangles=first=>{
    const t=new Uint32Array(326460)
    t.set(first)
    for(let i=6;i<t.length;i+=3){t[i]=4;t[i+1]=5;t[i+2]=6}
    return t
  }
  const source=triangles([0,1,2,0,2,3]),live=triangles([0,1,3,1,2,3])
  const b={engine:'epic',surfaceFlow:2,vertexCount,globalCount:15,shapeCount:379,
    jointNames:Array(342),rawNames:Array(429),chartSource:{triangles:source},
    triangles:live,topology:topology(vertexCount,source),base:new Float32Array(3*vertexCount)}
  b.base.set([0,0,0, 1,0,0, 1,1,.25, 0,1,0])
  for(const name of ['globalBasis','basisOffsets','basisIds','basis','offsets','jointIds','weights',
    'jointBase','jointBasis','jointRotation','parents'])b[name]=new Float32Array(1)
  const model=packModel(b)
  assert.deepEqual(model.triangles,live)
  assert.deepEqual(model.topology,topology(vertexCount,live))
  assert.notEqual(model.triangles.buffer,live.buffer)
  assert.deepEqual([...normals(model.base,model.triangles).slice(0,3)],[0,0,1])
  assert.ok(normals(b.base,source)[2]<1)
  const known=new Uint8Array(vertexCount),detail=new Float32Array(3*vertexCount)
  known[1]=1
  detail[3]=2
  assert.equal(extendSeam(b,known,detail,0,1)[9],0)
  assert.equal(extendSeam(model,known,detail,0,1)[9],2)
})
