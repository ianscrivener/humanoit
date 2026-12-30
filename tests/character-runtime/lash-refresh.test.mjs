import test from 'node:test'
import assert from 'node:assert/strict'
import {fitLashGuides} from '../../src/head/lash-guides.js'
import {installLashes} from '../../scripts/character-runtime/lash-refresh.mjs'
import {readArray} from '../../src/character/arrays.js'

function fixture(){
  const layout={stripCounts:[3,2],stripTop:[1,0],strips:[3,2,1,0,5,4,8,9,6,7]}
  const points=new Float32Array(30)
  let row=0
  for(const [i,n] of layout.stripCounts.entries()){
    for(let j=0;j<n;j++)for(const x of [-1,1])
      points.set([i+x*.025,150-i+j*.1,8+j*.25],3*layout.strips[row++])
  }
  return {layout,points}
}

test('the two edges share a fixed arc and retain their lateral lid coordinates',()=>{
  const {points,layout}=fixture(),before=points.slice()
  const a=fitLashGuides(layout,points)
  assert.deepEqual(a,fitLashGuides(layout,points))
  assert.deepEqual(points,before)
  for(let i=0;i<layout.strips.length;i+=2){
    const p=3*layout.strips[i],q=3*layout.strips[i+1]
    assert.equal(a[p],points[p])
    assert.equal(a[q],points[q])
    for(const k of [1,2])assert.equal(a[p+k]-points[p+k],a[q+k]-points[q+k])
    const movement=10*Math.hypot(a[p+1]-points[p+1],a[p+2]-points[p+2])
    assert.ok(movement>0&&movement<=.001)
    if(i===0||i===6)assert.equal(a[p+1],points[p+1])
    else assert.equal(a[p+1]>points[p+1],i<6)
  }
})

test('the packed bind and display surfaces are both adjusted once without replacing other edits',()=>{
  const {layout,points}=fixture()
  const assetLashes=Array.from(points,x=>x+.125)
  const face={petiteFrame:[],layerBytes:4,parameters:{attachments:['f4',4,points.length+3],fitAttachments:['f4',136,3]}}
  const data=Buffer.from(Float32Array.of(42,2,3,4,...points,7,8,9).buffer)
  const initial=Buffer.from(data)
  const assets=new Map([['face.student',data],['model.json',Buffer.from(JSON.stringify({face,portrait:{layout,assetLashes}}))]])
  const result=installLashes({assets})
  assert.equal(result.cards,2)
  assert.equal(result.points,10)
  assert.ok(result.maxMM<=.001)
  const output=assets.get('face.student'),spec=JSON.parse(assets.get('model.json'))
  assert.deepEqual(initial,data)
  assert.deepEqual(output.subarray(0,16),initial.subarray(0,16))
  assert.deepEqual(output.subarray(-12),initial.subarray(-12))
  assert.deepEqual(readArray(output,face.parameters.attachments).subarray(3),fitLashGuides(layout,points))
  assert.deepEqual(spec.portrait.assetLashes,Array.from(fitLashGuides(layout,assetLashes)))
  assert.equal(spec.portrait.layout.lashVariation,1)
  assert.throws(()=>installLashes({assets}),/already installed/)
})

test('corrupted or incomplete guides cannot cross a card boundary',()=>{
  const {layout,points}=fixture()
  for(const patch of [{stripTop:[1]},{stripCounts:[4,2]},{stripCounts:[2,2]},
    {stripTop:[4,0]},{strips:[0,...layout.strips.slice(1)]},{strips:[15,...layout.strips.slice(1)]}]){
    assert.throws(()=>fitLashGuides({...layout,...patch},points),/lash/)
  }
  assert.throws(()=>fitLashGuides(layout,points.fill(NaN)),/lash/)
})
