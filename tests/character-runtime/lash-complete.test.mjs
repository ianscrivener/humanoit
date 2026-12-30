import test from 'node:test'
import assert from 'node:assert/strict'
import {installLashCompletion} from '../../scripts/character-runtime/lash-complete.mjs'
import {attachPortrait} from '../../src/character/portrait.js'
import {readArray} from '../../src/character/arrays.js'
import {poseFromFit} from '../../src/head/index.js'
import {HEAD,JOINTS,LIDS} from '../../src/head/archive.js'

function fixture(){
  const layout={strips:[0,1,2,3,4,5],stripTop:[1],stripCounts:[3],lashVariation:1,eyeLeft:[],eyeRight:[],teeth:[],toothUV:[],
    cardvertex:[0,1,2,3,4,5],cardfaces:[3,4,5,2,4,3,0,3,1,0,2,3],
    carduv:[0,1,1,1,0,.37,1,.37,0,0,1,0]}
  const head={assetLashes:Float32Array.of(-1,0,0, 1,0,0, -1,1,0, 1,1,0, -1,2,0, 1,2,0),
    mask:[1,1],native:[0,0,0, 0,2,0],skinOffsets:[0,1,2,4,6,8,10,12,14],
    skinWeights:Float32Array.of(1,1,.8,.2,.65,.35,.66,.34,.7,.3,.9,.1,.85,.15),
    skinIds:[0,1,0,1,0,1,0,1,0,1,0,1,0,1]}
  const face={petiteFrame:[],parameters:{skinWeights:['f4',4,14]}}
  const portrait={layout,roots:[0,1],rootOffsets:[0,2],assetLashes:Array.from(head.assetLashes)}
  const assets=new Map([['face.student',Buffer.from(Float32Array.of(42,...head.skinWeights,37).buffer)],
    ['model.json',Buffer.from(JSON.stringify({face,portrait}))]])
  return {assets,head}
}
const model=m=>JSON.parse(m.assets.get('model.json'))
function change(m,fn){
  const spec=model(m)
  fn(spec.portrait)
  m.assets.set('model.json',Buffer.from(JSON.stringify(spec)))
}

test('refining a ribbon conserves skin sums, chart bounds, winding and source buffers',()=>{
  const m=fixture(),original=m.assets.get('face.student')
  const result=installLashCompletion(m)
  assert.deepEqual(result,installLashCompletion(fixture()))
  assert.equal(result.changed,6)
  assert.ok(result.peak<=.00001&&result.peakUV>0&&result.peakUV<=2e-6)
  const {face,portrait:{layout,rootWeights}}=model(m)
  assert.deepEqual(layout.cardfaces,[0,2,3,0,3,1,2,4,3,3,4,5])
  assert.deepEqual(layout.carduv.slice(0,4),[0,1,1,1])
  assert.deepEqual(layout.carduv.slice(-4),[0,0,1,0])
  assert.ok(rootWeights[0]>.5&&rootWeights[0]<.50004)
  assert.ok(Math.abs(rootWeights[0]+rootWeights[1]-1)<1e-12)
  const output=m.assets.get('face.student'),w=readArray(output,face.parameters.skinWeights)
  assert.deepEqual(output.subarray(0,12),original.subarray(0,12))
  assert.deepEqual(output.subarray(-4),original.subarray(-4))
  assert.deepEqual(readArray(original,face.parameters.skinWeights),m.head.skinWeights)
  for(let j=2;j<w.length;j+=2){
    const before=m.head.skinWeights
    assert.equal(w[j]+w[j+1],before[j]+before[j+1])
    assert.ok(w[j]>w[j+1]&&w[j+1]>0)
  }
  assert.throws(()=>installLashCompletion(m),/already installed/)
})

test('a tucked row keeps both coincident UVs and its original oriented faces',()=>{
  const m=fixture()
  change(m,({layout})=>{
    layout.carduv.splice(4,4,0,1,1,1)
    layout.cardfaces=[0,1,3,0,3,2,4,5,1,4,1,0]
  })
  installLashCompletion(m)
  const {cardfaces,carduv}=model(m).portrait.layout
  assert.deepEqual(cardfaces,[2,0,3,3,0,1,0,4,1,1,4,5])
  assert.deepEqual(carduv.slice(0,4),carduv.slice(4,8))
})

test('invalid seams and weights are rejected before use',()=>{
  const m=fixture(),before=m.assets.get('face.student')
  change(m,({layout})=>{layout.cardfaces.fill(0)})
  assert.throws(()=>installLashCompletion(m),/lash seam/)
  assert.strictEqual(m.assets.get('face.student'),before)
  const card={...model(m).portrait,fit:{gains:[1,1]}}
  for(const rootWeights of [[1],[1,0],[.3,.3],[NaN,.5]])
    assert.throws(()=>attachPortrait({},{...card,rootWeights}),/lash driver/)
})

test('worker pose uses weighted roots before imported corrections and accepts earlier unweighted profiles',()=>{
  const m=fixture()
  installLashCompletion(m)
  const {portrait}=model(m)
  const db={patches:[]}
  attachPortrait(db,{...portrait,fit:{transform:[1,0,0,0,0,1,0,0,0,0,1,0],gains:[1,1]},
    gauges:['innerEyes','outerEyes','mouthWidth','lipHeight'].map(id=>({id,a:0,b:1})),markers:[],mirror:[0,1]})
  db.native=new Float32Array((LIDS+6)*3)
  db.mask=new Float32Array(HEAD).fill(1)
  const base=new Float32Array((JOINTS+LIDS)*3),movement=base.slice()
  movement[JOINTS*3]=2
  const entry={lashCorrection:Float32Array.of(.5,0,0)}
  const evaluate=()=>poseFromFit(db,new Float32Array(3*HEAD),{},
    {rest:db.native,base,lids:{},entry},p=>p,()=>movement,p=>p)([])[3*LIDS]
  const fitted=evaluate()
  assert.ok(Math.abs(fitted-.01*(-1+2*db.rootWeights[0]+.5))<1e-8)
  delete db.rootWeights
  assert.equal(evaluate(),Math.fround(.005))
  assert.ok(fitted>evaluate())
})
