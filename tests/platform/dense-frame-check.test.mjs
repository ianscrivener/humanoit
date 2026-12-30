import test from 'node:test'
import assert from 'node:assert/strict'
import {Matrix4,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {checkDenseFrame} from '../../src/precision/solve/dense-frame-check.js'
import {fitDense} from '../../src/precision/solve/dense-fit.js'
import {readDenseRegistration} from '../../src/precision/solve/dense-registration.js'
import {reviewDense} from '../../src/precision/solve/dense-review.js'
import {headParts} from '../../src/precision/solve/head-parts.js'
import {targetSurface} from '../../src/precision/solve/surface.js'
import {fixture,globe,mesh,template} from '../fixtures/dense-head.mjs'

const {data,rig,pose}=fixture(),head={preset:'neutral'}
const parts=headParts(data,rig)
const base=Float64Array.from(data.anchor,(v,j)=>v*1000-[0,1602,55][j%3])
// A different tessellation and sampling phase from the editable head.
function scan(matrix,shape=v=>v){
  const axis=new Vector3(.2,.4,.7).normalize()
  const {p,t}=globe(86,117,u=>shape(template(u.applyAxisAngle(axis,.31))))
  // A perfectly well-formed frozen registration can claim zero landmark
  // error while placing the raw scan in the wrong coordinate frame.
  const frame=readDenseRegistration({matrix:matrix.toArray(),rms:0})
  return targetSurface(mesh(p,t),frame,true)
}
const translate=(x,y,z)=>new Matrix4().makeTranslation(x,y,z)

test('a 6 mm registration error cannot become an accepted skin correction',()=>{
  const bvh=scan(translate(0,6,0))
  const original=bvh.geometry.attributes.position.array.slice()
  const result=reviewDense({data,rig,pose,head,bvh})
  assert.equal(result.accepted,false)
  assert.ok(result.flags.includes('registrationMismatch'))
  assert.equal(result.head,head)
  assert.equal(result.candidate,head)
  const {report}=result
  assert.equal(report.applied,false)
  assert.equal(report.moved,0)
  assert.equal(report.before,null)
  assert.match(report.reason,/registration mismatch/)
  assert.equal(report.frameCheck.status,'mismatch')
  assert.ok(Math.abs(report.frameCheck.displacementMm-6)<.3)
  assert.ok(report.frameCheck.improvedFraction>.8)
  assert.ok(report.frameCheck.heldOut>=32)
  assert.deepEqual(bvh.geometry.attributes.position.array,original)
  // Neither painting a smaller brush nor changing ray reach can hide the
  // conflicting skin elsewhere. Refusal occurs before an offset solve.
  const j=base.findIndex((v,i)=>i%3===0&&v>25&&base[i+2]>40&&Math.abs(base[i+1]+30)<5)
  const brush={start:'empty',strokes:[{vertex:j/3,radiusMm:16}],maxDistanceMm:8}
  const small=fitDense({data,rig,pose,head,bvh,...brush})
  assert.ok(small.report.eligible>0&&small.report.eligible<report.eligible)
  assert.deepEqual(small.report.frameCheck,report.frameCheck)
  assert.equal(small.report.evidence,undefined)
  assert.equal(small.head,head)
})

test('held-out surface evidence detects independent drift, tilt, roll and uniform scale',()=>{
  const angle=6*Math.PI/180
  for(const matrix of [translate(-6,0,0),translate(0,0,6),translate(-2,4,-4),
    new Matrix4().makeRotationX(angle),new Matrix4().makeRotationY(-angle),
    new Matrix4().makeRotationZ(angle),new Matrix4().makeScale(1.06,1.06,1.06)]){
    const report=checkDenseFrame(base,parts,scan(matrix))
    assert.equal(report.status,'mismatch',JSON.stringify(report))
    assert.ok(report.beforeMm>report.afterMm)
    assert.ok(report.displacementMm>4)
  }
})

test('smaller rigid drift is rejected when it explains almost all held-out residuals',()=>{
  const bump=v=>{
    v.z+=.65*Math.exp(-.5*(((v.x-34)/15)**2+((v.y+36)/15)**2))
    return v
  }
  for(const matrix of [translate(0,2.9,0),translate(2,0,0),translate(0,0,-2),translate(0,-1.5,0)]){
    const report=checkDenseFrame(base,parts,scan(matrix,bump))
    assert.equal(report.status,'mismatch',JSON.stringify(report))
    assert.ok(report.afterMm<.2*report.beforeMm)
    assert.ok(report.improvedFraction>.8)
  }
  // An equally large uniform change in shape is not strong evidence of
  // rigid drift. Small residuals and that same local bump stay eligible.
  for(const matrix of [new Matrix4().makeScale(1.02,1.02,1.02),translate(1,0,0),translate(0,0,.5)]){
    const report=checkDenseFrame(base,parts,scan(matrix,bump))
    assert.equal(report.status,'pass',JSON.stringify(report))
  }
})

test('a measured local feature and submillimetre registration residual remain eligible',()=>{
  const bvh=scan(translate(.1,-.25,.2),v=>{
    v.z+=3.4*Math.exp(-(((v.x-27)/16)**2+((v.y+32)/14)**2))
    return v
  })
  const check=checkDenseFrame(base,parts,bvh)
  assert.equal(check.status,'pass',JSON.stringify(check))
  assert.ok(check.displacementMm<1)
  const offsetsMm=new Float32Array(base.length)
  assert.equal(fitDense({data,rig,pose,head,offsetsMm}).report.frameCheck,undefined)
})

test('a fragment without distributed facial support cannot verify the frame',()=>{
  const bvh=scan(new Matrix4())
  const t=bvh.geometry.index.array,p=bvh.geometry.attributes.position.array,patch=[]
  for(let i=0;i<t.length;i+=3){
    if(p[3*t[i]]>42&&p[3*t[i]+2]>12)patch.push(t[i],t[i+1],t[i+2])
  }
  const fragment=new MeshBVH(mesh(p,Uint32Array.from(patch)))
  const {report,head:out}=fitDense({data,rig,pose,head,bvh:fragment})
  assert.equal(report.frameCheck.status,'insufficient')
  assert.ok(report.frameCheck.samples>0)
  assert.equal(report.applied,false)
  assert.equal(out,head)
  assert.deepEqual(JSON.parse(JSON.stringify(report.frameCheck)),report.frameCheck)
})

test('a completely misplaced scan returns the registration warning with no candidate',()=>{
  const result=reviewDense({data,rig,pose,head,bvh:scan(translate(300,0,0))})
  assert.equal(result.accepted,false)
  assert.equal(result.head,head)
  assert.equal(result.report.frameCheck.samples,0)
  assert.equal(result.review.initial,undefined)
  assert.ok(result.flags.includes('registrationUncertain'))
})
