import test from 'node:test'
import {writeFaceState,faceCounts} from '../../src/state/binary.js'
import assert from 'node:assert/strict'
import {projectedAreas,sweep,readIdentity} from '../../scripts/precision/expression-sweep.mjs'
import {folded} from '../../src/precision/solve/step.js'

const tri=[0,1,2]
const plane=(height=1)=>[0,0,0,1,0,0,0,height,0]

test('area warnings follow the solver guard, excluding body seams and degenerate controls',()=>{
  for(const h of [1,.07,.069,0,-.1]){
    const report=projectedAreas([...tri,0,0,1,0,1,3],plane(),plane(h))
    assert.equal(report.measured,1)
    assert.equal(report.degenerate,1)
    assert.equal(report.low>0,folded(tri,plane(),plane(h),3))
    assert.equal(report.reversed,h<0?1:0)
    assert.equal(report.min,h)
    assert.deepEqual(report.vertices,tri)
  }
  assert.throws(()=>projectedAreas(tri,plane(0),plane()),/No usable/)
  assert.throws(()=>projectedAreas(tri,plane(),plane(NaN)),/Invalid/)
})

test('a one-step inversion between clean endpoints is localized against the same posed control',()=>{
  const buffer=new Float64Array(9)
  function evaluate({candidate,expression,rawExpression}){
    assert.deepEqual(rawExpression,{})
    const blink=expression.blink??0
    const height=blink===.82?.02:1
    buffer.set(plane(candidate&&blink===.83?-.5:height))
    return buffer
  }
  const head={candidate:true,rawExpression:{eyeBlinkL:1}}
  const result=sweep(tri,evaluate,{},head)
  assert.equal(result.steps,101)
  assert.equal(result.flaggedSteps,1)
  assert.equal(result.flags.length,1)
  assert.deepEqual(result.worst.expression,{blink:.83})
  assert.equal(result.worst.reversed,1)
  assert.equal(head.rawExpression.eyeBlinkL,1)
  assert.equal(sweep(tri,evaluate,{},head,'lookX').steps,201)
  assert.throws(()=>sweep(tri,evaluate,{},head,'typo'),/Unknown/)
})


test('recognize binary Creator states by header and preserve editable face JSON',async()=>{
  const archive=writeFaceState({
    version:3,patches:faceCounts.map(([modes])=>({
      scale:1,center:[0,0,0],quaternion:[0,0,0,1],weights:new Float32Array(modes),offsets:[]
    })),
    points:new Float32Array(30705*3),markers:[],factor:.5,symmetry:false,evaluateBody:true,
    orientation:0,normals:[],lods:[]
  })
  let registered
  const rig={
    openFaceState(id){registered=id},
    hasIdentity:id=>id==='neutral',
    neutral(){}
  }
  const head=await readIdentity(rig,archive)
  assert.match(registered,/^dna:[0-9a-f]{64}$/)
  assert.equal(head.preset,registered)
  assert.equal(head.detailScale,.5)
  assert.equal(head.symmetry,false)
  await assert.rejects(readIdentity(rig,archive.slice(0,-1)),/truncated/)
  const json=Buffer.from(JSON.stringify({version:1,head:{preset:'neutral',values:{eyeSize:20}}}))
  assert.equal((await readIdentity(rig,json)).values.eyeSize,20)
})

test('a sliver may turn over but may not open into visible reversed skin',()=>{
  // Millimetres. An ordinary triangle and one of 0.0005 mm² beside it.
  const pair=(w,h)=>[0,0,0, 1,0,0, 0,1,0, 2,0,0, 2+w,0,0, 2,h,0].map(v=>v/1000)
  const read=(w,h)=>projectedAreas([0,1,2,3,4,5],pair(.1,.01),pair(w,h))
  const small=read(.1,-.1)
  assert.deepEqual([small.measured,small.degenerate,small.low],[1,1,0])
  const open=read(.4,-.4)
  assert.deepEqual([open.measured,open.degenerate,open.reversed],[2,0,1])
  assert.deepEqual(open.vertices,[3,4,5])
  // Opening the right way round is no fold.
  assert.equal(read(.4,.4).low,0)
})
