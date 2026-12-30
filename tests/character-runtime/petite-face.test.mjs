import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bindPetiteFace} from '../../src/character/petite-face.js'
import {readArray} from '../../src/character/arrays.js'
import {rebaseFace} from '../../scripts/character-runtime/petite-face.mjs'

// Synthetic tetrahedron, two collar points and two detached vertices.
// Deliberately unrelated fitting coordinates reveal accidental retention.
function fixture(){
  const mesh=Float32Array.of(0,1.6,0, .1,1.6,0, 0,1.7,0, 0,1.6,.1, 0,1.3,0, .02,1.3,0)
  const gains=[1,1,1,1,.5,.3]
  const native=Float32Array.from(mesh,(x,i)=>100*x+[1,2,3][i%3])
  native[12]+=1
  native[15]+=.9
  const blocks=[Buffer.from('ABCD')],parameters={}
  function add(key,values){
    parameters[key]=[values instanceof Float32Array?'f4':'u4',Buffer.concat(blocks).length,values.length]
    blocks.push(Buffer.from(values.buffer))
  }
  add('native',Float32Array.of(...native,11,12,13,14,15,16))
  add('skinOffsets',new Uint32Array(9))
  for(const key of ['skinIds','skinWeights','bindLocal','jointControlOffsets','jointChannels',
    'jointValues','parents','psdRows','psdCols','psdValues'])add(key,Uint32Array.of(37))
  add('mean',Float32Array.of(1,2,3,...native.map((_,i)=>700+i),41,42,43))
  blocks.push(Buffer.from('do not retain'))
  const source=Buffer.concat(blocks)
  const input={parameters,layerBytes:4,jointNames:['root']}
  const {face,bytes}=rebaseFace(input,source,mesh,6,gains)
  function fresh(){
    const head={jointNames:face.jointNames}
    for(const [name,ref] of Object.entries(face.parameters))head[name]=readArray(bytes,ref)
    return head
  }
  return {mesh,gains,source,input,face,bytes,fresh,native}
}

test('the converted face contains no second head or unused tail',()=>{
  const {source,input,face,bytes,mesh,gains}=fixture()
  const {native,mean}=input.parameters
  assert.equal(face.parameters.native,undefined)
  assert.equal(face.parameters.mean,undefined)
  assert.ok(!bytes.includes(source.subarray(native[1],native[1]+72)))
  assert.ok(!bytes.includes(source.subarray(mean[1]+12,mean[1]+84)))
  assert.ok(!bytes.includes('do not retain'))
  assert.equal(bytes.length,source.length-144-'do not retain'.length)
  assert.equal(bytes.subarray(0,4).toString(),'ABCD')
  assert.throws(()=>rebaseFace(face,bytes,mesh,6,gains),/pre-Petite/)
})

test('rig, fitting and regional edits use the same living Petite origin',()=>{
  const {mesh,gains,face,fresh,native}=fixture()
  const head=fresh()
  bindPetiteFace(head,{originMesh:mesh},6,face,gains)
  assert.deepEqual(head.native.slice(0,18),head.mean.slice(3,21))
  assert.deepEqual([...head.native.slice(18)],[11,12,13,14,15,16])
  assert.deepEqual([...head.mean.slice(0,3)],[1,2,3])
  assert.deepEqual([...head.mean.slice(21)],[41,42,43])
  assert.ok(face.collar.length>0)
  assert.ok(native.every((x,i)=>Math.abs(head.native[i]-x)<.011))
  mesh[0]+=.01
  const changed=fresh()
  bindPetiteFace(changed,{originMesh:mesh},6,face,gains)
  assert.ok(Math.abs(changed.native[0]-head.native[0]-1)<1e-5)
  assert.equal(changed.native[0],changed.mean[3])
  assert.deepEqual(changed.native.slice(3),head.native.slice(3))
})

test('conflicting geometry, malformed frames and out-of-range collar handles fail closed',()=>{
  const {mesh,gains,face,fresh,input,source}=fixture()
  const bind=(h=fresh(),options=face)=>bindPetiteFace(h,{originMesh:mesh},6,options,gains)
  for(const key of ['native','mean'])assert.throws(()=>bind({...fresh(),[key]:new Float32Array()}),/calibration/)
  assert.throws(()=>bind({...fresh(),fitJoints:new Float32Array()}),/calibration/)
  assert.throws(()=>bind(fresh(),{...face,petiteFrame:new Array(12).fill(NaN)}),/calibration/)
  for(const row of [[6,1,2,3],[0,1,2,3],[4,NaN,2,3]])assert.throws(()=>bind(fresh(),{...face,collar:[row]}),/ollar/)
  assert.throws(()=>rebaseFace(input,source,mesh,6,gains.map(()=>0)),/landmarks/)
})
