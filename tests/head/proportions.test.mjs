import test from 'node:test'
import assert from 'node:assert/strict'
import {head} from '../../scripts/precision/measure.mjs'
import {anatomy} from '../../src/head/anatomy.js'
import {faceDocument,parseFace} from '../../src/precision/document.js'
import {sliders} from '../../src/precision/solve/parameters.js'

const both=values=>({anatomy:{left:values,right:{...values}}})
const base=head.neutral({})
const peak=(a,b)=>a.reduce((m,x,i)=>Math.max(m,Math.abs(x-b[i])),0)
const point=(a,i)=>Array.from(a.slice(3*i,3*i+3))
const ids=anatomy['Head shape'].map(c=>c.id)

test('head shape controls leave the head alone at zero',()=>{
  const zero=head.neutral(both(Object.fromEntries(ids.map(id=>[id,0]))))
  for(const part of ['head','teeth','eyeLeft','eyeRight','eyelashes','joints'])assert.deepEqual(zero[part],base[part],part)
})
test('each head shape control stays in its region',()=>{
  // Native units are centimetres. Vertices: crown, chin, ear rim, outer eye.
  const crown=16642,chin=16958,rim=8020,eye=3891
  for(const id of ids)for(const value of [-100,100]){
    const d=head.neutral(both({[id]:value}))
    assert.ok(peak(d.head,base.head)>.3&&peak(d.head,base.head)<3.5,id)
    assert.deepEqual(d.eyeLeft,base.eyeLeft,id)
    assert.deepEqual(d.eyeRight,base.eyeRight,id)
    assert.deepEqual(point(d.head,eye),point(base.head,eye),id)
    const lower=id==='lowerFaceLength'
    // The arches travel with the lips only when the lower face changes length.
    if(lower)assert.ok(peak(d.teeth,base.teeth)>.2,id)
    else assert.deepEqual(d.teeth,base.teeth,id)
    assert.equal(peak(point(d.head,chin),point(base.head,chin))>.5,lower,id)
    assert.equal(peak(point(d.head,crown),point(base.head,crown))>.5,id==='crownHeight',id)
    assert.equal(peak(point(d.head,rim),point(base.head,rim))>.1,id.startsWith('ear'),id)
  }
})
test('a taller crown rises and a longer lower face drops',()=>{
  const y=(d,i)=>point(d.head,i)[1]
  assert.ok(y(head.neutral(both({crownHeight:100})),16642)-y(base,16642)>1.2)
  assert.ok(y(head.neutral(both({lowerFaceLength:100})),16958)-y(base,16958)< -.7)
  // Ear protrusion swings the rim away from the head on both sides.
  const out=head.neutral(both({earFlare:100})),mirror=head.mirrorVertex(8020)
  assert.ok(Math.abs(point(out.head,8020)[0])-Math.abs(point(base.head,8020)[0])>.4)
  assert.ok(Math.abs(point(out.head,mirror)[0])-Math.abs(point(base.head,mirror)[0])>.4)
})
test('head shape values save with the face and stay out of the reference solver',()=>{
  const input=faceDocument(both({crownHeight:40,earFlare:-25,lowerFaceLength:-60}))
  assert.deepEqual(parseFace(JSON.parse(JSON.stringify(input)),head).head,input.head)
  assert.throws(()=>parseFace(faceDocument(both({crownHeight:120})),head))
  const solved=new Set(sliders(head,{}).map(p=>p.id))
  for(const id of ids)assert.ok(!solved.has(id),id)
})
