import test from 'node:test'
import assert from 'node:assert/strict'
import {EYE,LEFT,RIGHT,LIDS} from '../../src/head/archive.js'
import {readArray} from '../../src/character/arrays.js'
import {installPupilRefit} from '../../scripts/character-runtime/pupil-refit.mjs'

// Synthetic rings on two circular caps. Give the first latitude a
// different distance from each pole, but use identical control gains.
function fixture(){
  const jointNames=['L','R'].flatMap(s=>['EyeParallel','Pupil'].map(n=>'FACIAL_'+s+'_'+n))
  const native=new Float32Array((LIDS+1)*3),eyeRings=[],skinOffsets=new Uint32Array(LIDS+2)
  const ids=[0],weights=[1]
  for(const [side,start] of [LEFT,RIGHT].entries()){
    const rings=Array.from({length:EYE},(_,i)=>(17*i+19)%EYE)
    eyeRings.push(rings)
    const inverse=new Uint16Array(EYE)
    for(const [i,id] of rings.entries())inverse[id]=i
    for(let id=0;id<EYE;id++){
      const v=start+id,i=inverse[id],r=Math.ceil(i/32)
      const t=(r===1?(side?1.6:.4):r)*Math.PI/25,angle=(i-1)*Math.PI/16
      native.set([Math.cos(angle)*Math.sin(t),Math.sin(angle)*Math.sin(t),Math.cos(t)],3*v)
      const gain=[.86,.68,.47,.36,.24,.145,.043][r]??0
      skinOffsets[v]=ids.length
      ids.push(2*side)
      weights.push(1-gain)
      if(gain){
        ids.push(2*side+1)
        weights.push(gain)
      }
    }
  }
  skinOffsets[LIDS]=ids.length
  ids.push(2)
  weights.push(1)
  skinOffsets[LIDS+1]=ids.length
  const skinWeights=Float32Array.from(weights),skinIds=Uint16Array.from(ids)
  const face={petiteFrame:{},parameters:{skinWeights:['f4',4,weights.length]}}
  const bytes=Buffer.from(Float32Array.of(7,...weights,11).buffer)
  const assets=new Map([['face.student',bytes],['model.json',Buffer.from(JSON.stringify({face}))]])
  return {head:{jointNames,native,eyeRings,skinOffsets,skinIds,skinWeights},assets}
}
function result(m){
  const {face}=JSON.parse(m.assets.get('model.json'))
  return readArray(m.assets.get('face.student'),face.parameters.skinWeights)
}

test('local spacing controls the response while each ring remains uniform',()=>{
  const m=fixture(),{head}=m
  const before=head.skinWeights.slice(),source=m.assets.get('face.student')
  const summary=installPupilRefit(m)
  assert.ok(summary.every(x=>x.changed>0&&x.peak<.00001))
  const after=result(m)
  for(const [side,start] of [LEFT,RIGHT].entries()){
    const ids=head.eyeRings[side].map(i=>head.skinOffsets[start+i])
    const lead=ids[1]+1
    assert.equal(Math.sign(after[lead]-before[lead]),side?-1:1)
    for(const [k,i] of ids.entries()){
      if(k===0||k>192){
        assert.equal(after[i],before[i])
        if(!k)assert.equal(after[i+1],before[i+1])
        continue
      }
      assert.equal(after[i]+after[i+1],before[i]+before[i+1])
      assert.equal(Math.sign(after[i]-after[i+1]),Math.sign(before[i]-before[i+1]))
      assert.equal(after[i+1],after[ids[1+32*Math.floor((k-1)/32)]+1])
    }
  }
  assert.deepEqual(head.skinWeights,before)
  assert.equal(after[0],1)
  assert.equal(after.at(-1),1)
  const bytes=m.assets.get('face.student')
  assert.deepEqual(bytes.subarray(0,4),source.subarray(0,4))
  assert.deepEqual(bytes.subarray(-4),source.subarray(-4))
  const duplicate=fixture()
  assert.deepEqual(installPupilRefit(duplicate),summary)
  assert.deepEqual(result(duplicate),after)
  assert.throws(()=>installPupilRefit(m),/without a pupil refit/)
})

test('a stale binding or invalid second cap never leaves a partial first-eye edit',()=>{
  for(const damage of [
    h=>h.skinWeights[0]=.4,
    h=>h.eyeRings[1][0]=h.eyeRings[1][1],
    h=>h.native[3*(RIGHT+h.eyeRings[1][3])]=NaN,
    h=>h.skinIds[h.skinOffsets[RIGHT+h.eyeRings[1][210]]]=1,
    h=>h.skinIds[h.skinOffsets[RIGHT+h.eyeRings[1][9]]]=1
  ]){
    const m=fixture(),bytes=Buffer.from(m.assets.get('face.student')),info=Buffer.from(m.assets.get('model.json'))
    damage(m.head)
    assert.throws(()=>installPupilRefit(m),/pupil/)
    assert.deepEqual(m.assets.get('face.student'),bytes)
    assert.deepEqual(m.assets.get('model.json'),info)
  }
})
