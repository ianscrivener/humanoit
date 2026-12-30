import test from 'node:test'
import assert from 'node:assert/strict'
import {fitOverlaps,installSculptRefit} from '../../scripts/character-runtime/sculpt-refit.mjs'
import {sculptPatches} from '../../src/character/sculpt-blend.js'
import {readArray} from '../../src/character/arrays.js'

function fixture(){
  const mean=Float32Array.of(0,0,0, 1,0,0, 1,2,0, 2,3,0, 3,2,0)
  const make=(id,ids,w)=>({id,ids:Uint32Array.from(ids),weights:Float32Array.from(w)})
  const patches=[make('tip',[0,1,2,3,4],[1,.75,.5,.375,.75]),
    make('side',[1,2,3,4],[.25,.5,.375,.25]),make('base',[3],[.25])]
  const blocks=[]
  let cursor=0
  function append(a,type='u4'){
    const desc=[type,cursor,a.length],align=(8-a.byteLength%8)%8
    blocks.push(Buffer.from(a.buffer),Buffer.alloc(align))
    cursor+=a.byteLength+align
    return desc
  }
  const anchor=append(mean,'f4')
  const face={petiteFrame:[],expressionRefit:{version:1},patches:patches.map(p=>({
    id:p.id,modes:2,points:append(p.ids.map(v=>3*v)),gain:append(p.weights,'f4')
  }))}
  const tail=()=>append(Uint32Array.of(cursor,123))
  const spec={anchor,face,pose:{starts:tail(),inputs:tail()},skinning:{starts:tail(),inputs:tail()},
    athletic:{raw:tail(),v:tail(),j:tail()},definition:tail()}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify(spec))],['calibration.bin',Buffer.concat(blocks)]])
  return {head:{patches,mean},assets}
}
function decode({assets}){
  const spec=JSON.parse(assets.get('model.json')),bytes=assets.get('calibration.bin'),read=span=>readArray(bytes,span)
  return {spec,read,result:sculptPatches(spec.face,read,5)}
}

test('rebuild unit rows and tied leads and refit mixed weights using the current surface',()=>{
  const m=fixture(),before=decode(m),source=m.assets.get('calibration.bin'),original=Buffer.from(source)
  const stats=installSculptRefit(m),after=decode(m)
  assert.equal(stats.single,1)
  assert.equal(stats.uniform,1)
  assert.equal(stats.storedShares,3)
  assert.equal(stats.changed,7)
  assert.deepEqual(source,original)
  const [a,b,c]=after.result
  assert.equal(a.weights[0],1)
  assert.equal(a.weights[2],.5)
  assert.equal(b.weights[1],.5)
  assert.equal(a.weights[3],b.weights[2])
  assert.ok(c.weights[0]<.25&&Math.abs(a.weights[3]+b.weights[2]+c.weights[0]-1)<1e-7)
  assert.notEqual(b.weights[0],b.weights[3])
  assert.ok(stats.peak>0&&stats.peak<1e-6)
  for(const [i,p] of after.result.entries()){
    assert.deepEqual(p.ids,before.result[i].ids)
    assert.deepEqual(Object.keys(after.spec.face.patches[i]),['id','modes'])
  }
  for(const k of ['pose','skinning','athletic'])for(const name of Object.keys(before.spec[k]))
    assert.deepEqual(after.read(after.spec[k][name]),before.read(before.spec[k][name]))
  for(const k of ['anchor','definition'])assert.deepEqual(after.read(after.spec[k]),before.read(before.spec[k]))
  assert.throws(()=>installSculptRefit(m),/sculpt partition/)
})

test('refit refuses stale, reordered and incomplete rows without touching the original',()=>{
  const m=fixture(),original=m.assets.get('model.json')
  m.head.patches[0].weights[0]=.8
  assert.throws(()=>fitOverlaps(m.head),/weight sum/)
  assert.throws(()=>installSculptRefit(m),/region block/)
  assert.strictEqual(m.assets.get('model.json'),original)
  m.head.patches[0].ids[1]=0
  assert.throws(()=>fitOverlaps(m.head),/sculpt influence/)
})

test('compact partitions reject missing, colliding and out-of-range memberships and invalid shares',()=>{
  for(const [key,value] of [['leads',0],['leads',8],['others',1],['shares',NaN],['shares',.75]]){
    const m=fixture()
    installSculptRefit(m)
    const {spec,read}=decode(m)
    read(spec.face.sculptBlend[key])[0]=value
    assert.throws(()=>decode(m),/sculpt/)
  }
  const m=fixture()
  installSculptRefit(m)
  const {spec,read}=decode(m)
  spec.face.sculptBlend.shares[2]--
  assert.throws(()=>sculptPatches(spec.face,read,5),/sculpt share/)
  spec.face.patches[0].gain=[]
  assert.throws(()=>sculptPatches(spec.face,read,5),/Conflicting/)
})
