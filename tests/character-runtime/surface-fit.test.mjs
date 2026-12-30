import test from 'node:test'
import assert from 'node:assert/strict'
import {installSurfaceFit,preserveSurfaceConstraints,surfaceInset} from '../../scripts/character-runtime/surface-fit.mjs'
import {readArray} from '../../src/character/arrays.js'
import {bindStudent,predictSurface} from '../../src/character/student.js'
import {morph} from '../../src/character/morph.js'
import {chooseDiagonals} from '../../services/character-body/geometry.mjs'

function fixture(){
  const body={vertexCount:4,globalCount:1,shapeCount:0,jointNames:['root','joint'],
    rawNames:['first','second'],parents:Int16Array.of(-1,0),originRaw:Float32Array.of(.1,.2),
    originMesh:Float32Array.of(0,0,0, .5,0,0, .5,.5,.25, 0,.5,.25),
    originJoints:Float32Array.of(0,0,0,.25,.25,0),quads:Uint32Array.of(0,1,2,3),
    unfitMesh:new Float64Array(12),unfitJoints:new Float64Array(6)}
  const student=[],params=[]
  function add(group,input,output,fields={}){
    student.push({group,offset:4*params.length,cols:input.length,rows:output.length,
      rank:1,float:true,wide:false,...fields})
    params.push(...input,...output)
  }
  add('surface0',[1],[1,2,3,2,3,4],{vertices:[0,1],channels:[0]})
  add('surface1',[1],[3,1,2,4,2,3],{vertices:[2,3],channels:[1]})
  add('joints',[1,.25],[0,0,0,1,2,3])
  add('globals',[1],[.5,.5])
  const layerBytes=params.length*4
  const bytes=Buffer.from(Float32Array.from([...params,.25,.75]).buffer)
  const spec={body:{student,layerBytes,unfitMesh:['f8',0,12],unfitJoints:['f8',96,6],
    vertexCount:4,parameters:{weights:['f4',layerBytes,2]}}}
  const assets=new Map([['calibration.bin',Buffer.alloc(144)],['body.student',bytes],
    ['model.json',Buffer.from(JSON.stringify(spec))]])
  bindStudent('body',body,bytes.subarray(0,layerBytes),student,readArray)
  return {body,assets}
}

test('surface calibration keeps the authored bind and global controls while extending local support',()=>{
  const {body,assets}=fixture(),origin=body.originMesh.slice(),joints=body.originJoints.slice()
  const oldBytes=assets.get('body.student'),oldBin=assets.get('calibration.bin')
  assert.deepEqual(installSurfaceFit({body,assets}),{extended:1,rows:2})
  const {body:spec}=JSON.parse(assets.get('model.json')),bin=assets.get('calibration.bin')
  const bytes=assets.get('body.student')
  assert.equal(spec.surfaceFit,1)
  assert.equal(spec.layerBytes,oldBytes.length-4)
  assert.deepEqual([...readArray(bytes,spec.parameters.weights)],[.25,.75])
  assert.deepEqual(oldBin,Buffer.alloc(144))
  assert.deepEqual(body.originMesh,origin)
  assert.deepEqual(body.originJoints,joints)
  const fitted={vertexCount:4,globalCount:1,shapeCount:0,jointNames:body.jointNames,rawNames:body.rawNames,
    originRaw:body.originRaw,originMesh:origin,originJoints:joints,unfitMesh:readArray(bin,spec.unfitMesh),
    unfitJoints:readArray(bin,spec.unfitJoints)}
  bindStudent('body',fitted,bytes.subarray(0,spec.layerBytes),spec.student,readArray)
  assert.deepEqual(fitted.globalBasis,body.globalBasis)
  assert.deepEqual([...fitted.basisIds],[0,1,0,1,1,1])
  assert.ok(fitted.basis[3]>0)
  assert.ok(fitted.unfitMesh.every((x,i)=>i%3===1?x===0:Math.abs(x)<.00001))
  for(const raw of [body.originRaw,[0,0],[1,-1],[-2,3]]){
    const a=predictSurface(fitted,raw,new Float32Array(12))
    const b=predictSurface(body,raw,new Float32Array(12))
    const c=morph(fitted.base,fitted.basisOffsets,fitted.basisIds,fitted.basis,raw)
    assert.ok(a.every((x,i)=>Math.abs(x-b[i])<.00005&&Math.abs(x-c[i])<.00002))
  }
  assert.throws(()=>installSurfaceFit({body,assets}),/centered/)
})

test('fitting rejects stale data and protects the chart corner order',()=>{
  const a=fixture()
  a.body.unfitMesh[0]=.1
  assert.throws(()=>installSurfaceFit(a),/Stale/)
  assert.throws(()=>surfaceInset([0,0,0],[new Set([1])],new Float64Array(3)),/edge/)
  assert.throws(()=>preserveSurfaceConstraints({quads:[0,1,3,2]},a),/patch/)
  a.body.diagonal=[1]
  assert.deepEqual(preserveSurfaceConstraints(a.body,a),{cells:0,sides:0})
})

test('surface projection keeps a centerline sculpt on its original side',()=>{
  const {body,assets}=fixture()
  body.baseIndex=Uint32Array.of(0,1,2,3)
  const prior={quads:body.quads,base:body.base.slice()}
  prior.base[0]=-(2**-22)
  body.base[0]=2**-21
  prior.diagonal=body.diagonal=chooseDiagonals(prior.base,prior.quads,body.baseIndex)
  const before=predictSurface(body,[0,0],new Float64Array(12))
  assert.deepEqual(preserveSurfaceConstraints(prior,{body,assets}),{cells:0,sides:1})
  const correction=readArray(assets.get('calibration.bin'),['f8',0,12])
  assert.equal(before[0]+correction[0],-body.base[0])
  assert.ok(correction.subarray(1).every(x=>x===0))
  assert.deepEqual(body.unfitMesh,new Float64Array(12))
})

test('the floor, fixed root and lateral position of digit hinges stay fixed',()=>{
  const names=['root','thumb_03_l','middle_01_r','lowerarm_l']
  const points=Float32Array.of(0,0,0,1,1,-1,1,1,-1,1,1,-1)
  const links=names.map((_,i)=>new Set([i?0:1]))
  const offsets=new Float64Array(points.length)
  surfaceInset(points,links,offsets,names)
  assert.deepEqual([...offsets.subarray(0,3)],[0,0,0])
  for(const k of [3,6]){
    assert.equal(offsets[k],0)
    assert.equal(offsets[k+1],0)
    assert.ok(offsets[k+2]>0&&offsets[k+2]<offsets[11]/700)
  }
  assert.ok(offsets[9]<0)
  assert.equal(offsets[10],0)
})
