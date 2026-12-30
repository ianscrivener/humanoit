import test from 'node:test'
import assert from 'node:assert/strict'
import {transferPlan} from '../../scripts/character-runtime/transfer.mjs'
import {orient,spatialParents} from '../../src/character/spatial.js'
import {splitLining} from '../../src/character/surface.js'
import {reliefTile} from '../../src/skin/relief-tile.js'
import {createHash} from 'node:crypto'

const square={indices:Uint32Array.of(0,1,2,0,2,3),uv:Float32Array.of(0,0,1,0,1,1,0,1)}
test('a seam split and vertical flip move all channels to the same surface point',()=>{
  const target={indices:Uint32Array.of(0,1,2,3,4,5),uv:Float32Array.of(0,1,1,1,1,0,0,1,1,0,0,0)}
  const transfer=transferPlan(square,target,2)
  const src={size:2,channels:2,data:Uint8Array.of(1,2,3,4,5,6,7,8)}
  assert.deepEqual(transfer(src).data,Uint8Array.of(5,6,7,8,1,2,3,4))
  assert.deepEqual(transferPlan(square,square,2)(src),src)
  assert.equal(transferPlan(square,square,1)(src).data[0],4)
  assert.throws(()=>transfer({...src,channels:1}),/pixels/)
})
test('gutter expansion cannot cross opposite image edges',()=>{
  const corner={indices:[0,1,2],uv:[0,1,.51,1,0,.49]}
  const out=transferPlan(corner,corner,4,1)({size:1,channels:1,data:[24]},128)
  assert.deepEqual([...out.data],[24,24,24,128,24,24,128,128,24,128,128,128,128,128,128,128])
})
test('invalid correspondence, out of bounds corners and collapsed charts fail',()=>{
  assert.throws(()=>transferPlan(square,{...square,indices:[0,1,2]},8),/dimensions/)
  assert.throws(()=>transferPlan(square,{...square,indices:[0,1,2,0,2,4]},8),/chart/)
  assert.throws(()=>transferPlan(square,{...square,uv:new Float32Array(8)},8),/Collapsed/)
})
test('the mouth material splits shared rows without moving triangle corners',()=>{
  const data={indices:square.indices.slice(),uv:square.uv.slice(),baseIndex:Uint32Array.of(0,1,2,3)}
  splitLining(data,[1])
  assert.deepEqual(data.indices.map(i=>data.baseIndex[i]),square.indices)
  assert.deepEqual([...data.indices.map(i=>data.lining[i])],[0,0,0,1,1,1])
  for(const row of data.indices)for(let k=0;k<2;k++)
    assert.equal(data.tileUV[row*2+k],square.uv[data.baseIndex[row]*2+k])
  assert.throws(()=>splitLining(data,[2]),/oral/)
})
test('inconsistent tetrahedron windings resolve to an outward shell',()=>{
  const points=[0,0,0,1,0,0,0,1,0,0,0,1]
  const loops=[
    {corners:[0,1,2],mids:[4,5,6]},{corners:[0,1,3],mids:[4,7,8]},
    {corners:[0,2,3],mids:[6,9,8]},{corners:[1,2,3],mids:[5,9,7]}
  ]
  orient(points,loops)
  assert.deepEqual(loops.map(x=>x.corners),[[0,2,1],[0,1,3],[0,3,2],[1,2,3]])
  assert.throws(()=>orient(points,loops.slice(0,3)),/Unpaired/)
  assert.throws(()=>spatialParents(points,[1,1,1,1,1,1]),/blocks/)
})
test('the nine generated relief settings are distinct, repeatable and opaque',()=>{
  const checks=new Set()
  for(let i=0;i<9;i++){
    const data=reliefTile(i)
    assert.equal(data.length,512*512*4)
    assert.ok(data.every((v,j)=>j%4!==3||v===255))
    assert.ok(data.some((v,j)=>j%4===2&&v>0))
    checks.add(createHash('sha256').update(data).digest('hex'))
  }
  assert.equal(checks.size,9)
  assert.deepEqual(reliefTile(2),reliefTile(2))
})

test('normal transfer rotates and reflects directions while preserving cavity',()=>{
  const geometry={triangles:square.indices,positions:[0,0,0,1,0,0,1,1,0,0,1,0]}
  const input={size:1,height:2,channels:4,normal:true,data:[200,150,240,41,200,150,240,41]}
  const plan=uv=>transferPlan(square,{...square,uv},1,0,null,geometry)
  const rotate=plan([1,0,1,1,0,1,0,0])
  assert.deepEqual([...rotate(input).data],[105,200,240,41])
  assert.deepEqual([...rotate({...input,directX:true}).data],[150,55,240,41])
  const mirror=plan([1,0,0,0,0,1,1,1])
  assert.deepEqual([...mirror(input).data],[55,150,240,41])
  assert.throws(()=>transferPlan(square,square,1)(input),/pixels/)
})

test('the chest feather follows source UVs even across a flipped tile',()=>{
  const target={...square,uv:[0,1,1,1,1,0,0,0]}
  const input={size:1,data:[20,40,60,255],channels:4,collar:true}
  const {data}=transferPlan(square,target,100)(input)
  assert.deepEqual([...data.slice(0,4)],[20,40,60,255])
  assert.equal(data[99*400+3],0)
  assert.ok(data[6*400+3]>100&&data[6*400+3]<150)
})
