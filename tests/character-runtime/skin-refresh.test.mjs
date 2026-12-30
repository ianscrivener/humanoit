import test from 'node:test'
import assert from 'node:assert/strict'
import {refreshWeights} from '../../scripts/character-runtime/skin-refresh.mjs'

// Two disconnected quads, each with a two-joint mix. Their surfaces can
// sit at the same coordinates without sharing any graph edges.
function fixture(){
  const positions=[0,0,0, 1,0,0, 1,1,0, 0,1,0]
  const body={originMesh:Float32Array.from([...positions,...positions]),
    quads:Uint32Array.from([0,1,2,3, 4,5,6,7])}
  const head={mask:new Float32Array(8).fill(1),
    jointNames:['head','FACIAL_A','FACIAL_B','FACIAL_C','spine','FACIAL_Neck'],
    parents:[0,0,0,1,0,4],raw:[],
    skinOffsets:Uint32Array.from({length:10},(_,i)=>2*i),
    skinIds:Uint16Array.from({length:18},(_,i)=>1+i%2),
    skinWeights:Float32Array.from([.25,.75,.75,.25,.75,.25,.75,.25,
      .125,.875,.125,.875,.125,.875,.125,.875, .875,.125])}
  return {head,body}
}

test('bounded quad smoothing conserves each exact sum, contributor order and attachment tail',()=>{
  const {head,body}=fixture(),prior=structuredClone(head)
  const {weights,summary}=refreshWeights(head,body,[])
  assert.equal(summary.changed,3)
  assert.ok(summary.peak>0&&summary.peak<=.00004)
  assert.ok(weights[0]>.25)
  assert.ok(weights[2]<.75)
  assert.deepEqual(weights.slice(8),head.skinWeights.slice(8))
  assert.deepEqual(head,prior)
  assert.deepEqual(refreshWeights(head,body,[]).weights,weights)
  for(let i=0;i<weights.length;i+=2){
    assert.equal(weights[i]+weights[i+1],1)
    assert.equal(Math.sign(weights[i]-weights[i+1]),Math.sign(head.skinWeights[i]-head.skinWeights[i+1]))
  }
})

test('only graph distance affects smoothing and nearby disconnected tissue stays untouched',()=>{
  const {head,body}=fixture()
  head.skinWeights.set([.27,.73],2)
  head.skinWeights.set([.25,.75],6)
  const a=refreshWeights(head,body,[]).weights
  body.originMesh[3]=3
  const b=refreshWeights(head,body,[]).weights
  assert.ok(b[0]>.25&&b[0]<a[0])
  assert.deepEqual(b.slice(8),a.slice(8))
})

test('a seam or contact pins the curve and its surrounding ring',()=>{
  const {head,body}=fixture()
  assert.deepEqual(refreshWeights(head,body,[0]).weights,head.skinWeights)
  // Bridge from point 0 onto a separate non-facial strip.
  body.quads=Uint32Array.from([...body.quads,0,3,8,9])
  body.originMesh=Float32Array.from([...body.originMesh,-1,1,0,-1,0,0])
  assert.deepEqual(refreshWeights(head,body,[]).weights,head.skinWeights)
})

test('rigid, collar, resting brow, shared body and unrelated branch weights are fixed',()=>{
  const {head,body}=fixture()
  head.mask[0]=.75
  assert.deepEqual(refreshWeights(head,body,[]).weights,head.skinWeights)
  head.mask[0]=1
  for(const id of [0,5]){
    head.skinIds[0]=id
    assert.deepEqual(refreshWeights(head,body,[]).weights.slice(0,2),head.skinWeights.slice(0,2))
  }
  head.skinIds[0]=1
  head.skinIds[2]=3
  head.raw=['browDownR']
  head.jointControlOffsets=[0,1]
  head.jointChannels=[9]
  assert.deepEqual(refreshWeights(head,body,[]).weights,head.skinWeights)
  head.raw=[]
  head.skinOffsets=Uint32Array.from([0,1,3,5,7,9,11,13,15,17])
  head.skinWeights=Float32Array.from([1,...head.skinWeights.slice(2)])
  head.skinIds=head.skinIds.slice(1)
  assert.equal(refreshWeights(head,body,[]).weights[0],1)
})

test('a nearly tied export cutoff never swaps even under opposing adjacent weights',()=>{
  const {head,body}=fixture()
  head.skinWeights.set([.499999,.500001])
  assert.deepEqual(refreshWeights(head,body,[]).weights.slice(0,2),head.skinWeights.slice(0,2))
})

test('reject invalid geometry and weights before replacing any buffer',()=>{
  const {head,body}=fixture()
  body.quads[0]=100
  assert.throws(()=>refreshWeights(head,body,[]),/skin edge/)
  body.quads[0]=0
  head.skinWeights[1]=.5
  assert.throws(()=>refreshWeights(head,body,[]),/total/)
  head.skinWeights[1]=NaN
  assert.throws(()=>refreshWeights(head,body,[]),/contributor/)
})
