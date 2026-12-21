import test from 'node:test'
import assert from 'node:assert/strict'
import {Group,Matrix4,Vector3} from 'three'
import {crownSamples,transferCrowns} from '../../src/head/crown-transfer.js'
import {buildDentition} from '../../src/head/dentition.js'
import {restDentition} from '../../src/head/dental-envelope.js'
import {dentition} from '../../src/portrait/dentition.js'

function synthetic(){
  const p=new Float64Array(33),uv=new Float32Array(22).fill(.4)
  const jaws=[1.55,1.526].map((y,j)=>{
    p.set([-.024,y,.079,.024,y,.079,0,y,.111],9*j)
    uv.fill(j?.7:.92,6*j,6*j+6)
    return {ids:[3*j,3*j+1,3*j+2],width:.048,depth:.032,inverse:new Matrix4().makeTranslation(0,-y,-.111).elements}
  })
  p.set([.004,1.54,.114,.003,1.531,.11,0,1.54,.1,.001,1.54,.1,0,1.541,.1],18)
  uv[13]=.9;uv[15]=.7
  return {layout:{jaws,teethBase:p,toothUV:uv,teeth:Uint16Array.of(8,9,10)},teeth:p.slice(),dentition:{},anchor:new Float32Array(12105*3)}
}
function samples(head){
  const {jaws,toothUV,teethBase}=head.layout
  return crownSamples(jaws,toothUV,teethBase,head.teeth)
}

test('jaw placement and native tongue edits are never applied to the local crown sculpt',()=>{
  const head=synthetic(),q=head.teeth
  for(let i=0;i<q.length;i+=3){
    const lower=head.layout.toothUV[2*i/3+1]<.8
    const move=new Matrix4().makeRotationX(lower?.12:.03).setPosition(.001,.002,-.003)
    new Vector3().fromArray(q,i).multiplyScalar(lower?.98:1.02).applyMatrix4(move).toArray(q,i)
  }
  q[24]+=.002
  assert.equal(samples(head),undefined)
  q.fill(0,0,9)
  assert.throws(()=>samples(head),/alignment/)
})

test('localized incisor edits affect the visible crown, survive a worker clone and revert exactly',()=>{
  const head=synthetic(),group=new Group(),view=dentition(group,head)
  const draw=()=>{
    view.update(head,{faceFidelity:true})
    return group.children[0].geometry.attributes.position.array.slice()
  }
  const initial=draw()
  head.teeth[20]+=.00045
  const templateCrown=samples(head)
  assert.equal(templateCrown[1],null)
  head.dentition={templateCrown}
  const posed=draw(),shape=restDentition(head)
  assert.equal(shape,restDentition(head))
  assert.deepEqual(shape.positions,buildDentition(structuredClone(head.dentition)).positions)
  const {gums,wall,end}=shape.arches[0]
  let max=0
  for(let j=0;j<gums*3;j+=3){
    const dz=posed[j+2]-initial[j+2]
    max=Math.max(max,dz)
    if(Math.hypot(initial[j]-.004,initial[j+1]-1.54,initial[j+2]-.114)>.0051)assert.equal(dz,0)
  }
  assert.ok(max>.0004&&max<.000451)
  assert.deepEqual(posed.slice(wall*3,end*3),initial.slice(wall*3,end*3))
  head.teeth=head.layout.teethBase.slice()
  head.dentition={}
  assert.deepEqual(draw(),initial)
  view.dispose()
})

test('lower gingiva follows the same smooth local correction across spatial cell boundaries',()=>{
  const head=synthetic()
  head.teeth[21]-=.0004
  const field=samples(head)
  assert.equal(field[0],null)
  const arches=[{start:0,gums:1,wall:2},{start:2,gums:3,wall:4}]
  const initial=Float64Array.of(.005,1.531,.11, .005,1.531,.11,
    .005-1e-9,1.531,.11, .005+1e-9,1.531,.11, .005,1.531,.11)
  const out=initial.slice()
  transferCrowns(out,arches,field)
  assert.deepEqual(out.slice(0,6),initial.slice(0,6))
  assert.deepEqual(out.slice(12),initial.slice(12))
  assert.ok(out[6]<initial[6]-.00039)
  assert.ok(Math.abs(out[6]-out[9])<3e-9)
})
