import test from 'node:test'
import assert from 'node:assert/strict'
import {registerFace,registerCollar,reliefField,installFacialSupport} from '../../scripts/character-runtime/facial-support.mjs'
import {bindPetiteFace} from '../../src/character/petite-face.js'
import {attachDetail} from '../../src/character/detail.js'
import {reliefBand} from '../../src/character/relief-band.js'
import {createRelief} from '../../src/head/relief.js'
import {HEAD,JOINTS} from '../../src/head/archive.js'

function fixture(){
  // A small tetrahedron on a synthetic face. Ignore the collar outlier.
  const native=Float32Array.of(0,0,0, 1,0,0, 0,1,0, 0,0,1, 10,10,10)
  const base=Float32Array.from(native,(x,i)=>i>=12?1e5:x*1.1+.25)
  const body={base,originMesh:native.slice(),quads:Uint32Array.of(0,1,2,3),headEnd:6}
  const head={native,fit:Float32Array.of(1,0,0,.1,0,1,0,.1,0,0,1,.1),mask:Float32Array.of(1,1,1,1,0),
    assetLashes:new Float32Array(3)}
  const parts={active:Uint16Array.of(0,1),response:Float32Array.of(1,.23),
    skinMean:Float32Array.of(1,0,0,0,2,0),skinAxes:new Int16Array(6),skinInputs:Float32Array.of(1),
    lashMean:new Float32Array(3),lashAxes:new Int16Array(3),lashInputs:Float32Array.of(1)}
  const detail={},blocks=[]
  let offset=0
  for(const [name,data] of Object.entries(parts)){
    detail[name]=[data instanceof Float32Array?'f4':data instanceof Uint16Array?'u2':'i2',offset,data.length]
    blocks.push(Buffer.from(data.buffer))
    offset+=data.byteLength
  }
  const bytes=Buffer.concat(blocks)
  const spec={detail,portrait:{fit:{neckTransition:{version:1},transform:[...head.fit]}}}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify(spec))],['detail.student',bytes]])
  attachDetail(head,body,detail,bytes)
  return {head,body,assets}
}

test('overlapping collar handles relax toward the bind while preserving height and distant vertices',()=>{
  const body={originMesh:Float32Array.of(0,0,0, .02,0,0, 0,2,0)}
  const face={petiteFrame:[1,0,0,0,0,1,0,0,0,0,1,0],collar:[[0,.3,.4,.1],[1,-.2,.5,-.3]]}
  const bind=profile=>{
    const head={mask:[0,.5,1],jointNames:[],skinOffsets:new Uint32Array(4),fitJoints:new Float32Array(),
      attachments:new Float32Array(),fitAttachments:new Float32Array()}
    bindPetiteFace(head,body,3,profile,head.mask)
    return head
  }
  const initial=bind(face),collar=registerCollar(face,body,initial),next=bind({...face,collar})
  for(const i of [0,3]){
    const distance=({native:p})=>Math.hypot(p[i]-body.originMesh[i]*100,p[i+2])
    const step=distance(initial)-distance(next)
    assert.ok(step>0&&step<4.1e-6)
    assert.equal(next.native[i+1],initial.native[i+1])
  }
  assert.deepEqual(next.native.slice(6),initial.native.slice(6))
  assert.throws(()=>registerCollar({...face,collar:[collar[0],collar[0]]},body,initial),/Degenerate/)
})

test('registration moves a single step toward the fitted anchor without using collar outliers',()=>{
  const {head,body}=fixture(),prior=head.fit.slice(),next=registerFace(head,body)
  for(let i=0;i<prior.length;i++){
    if(prior[i])assert.ok(next[i]>prior[i]&&next[i]-prior[i]<=2**-23)
    else assert.equal(next[i],0)
  }
  assert.deepEqual(head.fit,prior)
  assert.throws(()=>registerFace({...head,mask:head.mask.slice().fill(0)},body),/Insufficient/)
  assert.throws(()=>registerFace(head,{base:body.base.slice().fill(NaN)}),/orientation/)
})

test('a one-step face refit keeps midline crowns on the same side of a saved spacing edit',()=>{
  const {head,body}=fixture()
  head.fit[3]=-.5
  for(let i=0;i<body.base.length;i+=3)body.base[i]=head.native[i]*1.1-.5
  const x=.5-2**-25
  head.native=Float32Array.of(...head.native,x,0,0)
  const side=m=>Math.sign(m[0]*x+m[3])
  assert.equal(side(head.fit),-1)
  assert.equal(side(registerFace(head,body)),1)
  head.toothUV=Float32Array.of(.25,.9)
  const m=registerFace(head,body)
  assert.equal(side(m),-1)
  assert.notEqual(m[0],head.fit[0])
})

test('registration protects both sides of a gap narrower than a translation increment',()=>{
  const {head,body}=fixture()
  head.fit[2]=.25
  head.fit[3]=-.5
  for(let i=0;i<body.base.length;i+=3)body.base[i]=head.native[i]*1.1-.5
  const z=[1-2**-24,1+2**-23]
  head.native=Float32Array.of(...head.native,.25,0,z[0],.25,0,z[1])
  const sides=m=>z.map(d=>Math.sign(.25*m[0]+d*m[2]+m[3]))
  const original=sides(head.fit)
  assert.deepEqual(original,[-1,1])
  assert.notDeepEqual(sides(registerFace(head,body)),original)
  head.toothUV=Float32Array.of(.25,.9,.75,.9)
  const m=registerFace(head,body)
  assert.deepEqual(sides(m),original)
  assert.notEqual(m[0],head.fit[0])
})

test('new detail field feathers the first edge ring while preserving core detail samples',()=>{
  const {body,head,assets}=fixture()
  const before=head.reliefModel.evaluate(0)
  const result=installFacialSupport({body,head,assets})
  assert.equal(result.rows,2)
  assert.equal(result.changed,1)
  const {detail}=JSON.parse(assets.get('model.json'))
  assert.equal(detail.active,undefined)
  assert.equal(detail.response,undefined)
  const fresh={assetLashes:head.assetLashes,mask:head.mask}
  const bytes=assets.get('detail.student')
  attachDetail(fresh,body,detail,bytes)
  assert.deepEqual(fresh.reliefIds,Uint16Array.of(0,1,2,3))
  assert.ok(fresh.reliefMask[1]>head.reliefMask[1])
  assert.equal(fresh.reliefMask[0],1)
  assert.equal(fresh.reliefFade[0],1)
  assert.ok(fresh.reliefFade[2]>0&&fresh.reliefFade[2]<2e-6)
  const field=fresh.reliefModel.evaluate(0)
  assert.deepEqual(field.slice(0,6),before)
  assert.deepEqual(field.slice(6),Float32Array.of(0,2,0,1,0,0))
  assert.deepEqual(fresh.lashModes,head.lashModes)
  assert.throws(()=>attachDetail(fresh,body,{...detail,active:[]},bytes),/Conflicting/)
  assert.throws(()=>installFacialSupport({body,head,assets}),/current Petite/)
})

test('skin detail interpolates by physical edge lengths and rejects malformed input',()=>{
  const skin={count:1,evaluate:()=>Float32Array.of(0,0,0,3,0,0)}
  const field=Float32Array.of(.2,0,.8)
  const neighbors=[new Set([1]),new Set([0,2]),new Set([1])]
  const points=Float32Array.of(0,0,0,1,0,0,3,0,0)
  const sample=reliefBand(skin,field,neighbors,points,6)
  assert.equal(sample.reliefModel.evaluate(0)[3],1)
  assert.ok(Math.abs(sample.reliefMask[1]-.4)<1e-7)
  assert.throws(()=>reliefBand(skin,field,neighbors,points,9),/support/)
  assert.throws(()=>reliefBand(skin,field,neighbors,points.fill(0),6),/spacing/)
  const {head}=fixture()
  assert.throws(()=>reliefField({...head,reliefIds:Uint16Array.of(0,0)}),/relief row/)
})

test('a fading border bounds regular and shallow displacement even at double strength',()=>{
  const row=new Uint32Array(HEAD+1).fill(4)
  row.set([0,1,3])
  const source=new Float32Array(3*(HEAD+JOINTS))
  const old={reliefCount:1,mean:source,reliefRow:row,reliefIndex:Uint16Array.of(1,0,2,1),
    reliefIds:Uint16Array.of(0,1),reliefMask:Float32Array.of(1,1),
    reliefModel:{evaluate:()=>Float32Array.of(0,0,0,.02,0,0)}}
  const fresh={...old,reliefIds:Uint16Array.of(0,1,2),reliefMask:Float32Array.of(1,1,1),
    reliefModel:{evaluate:()=>Float32Array.of(0,0,0,.02,0,0,.03,0,0)},reliefFade:Float32Array.of(1,1,2**-19)}
  for(const hfFine of [true,false]){
    const settings={hfStrength:2,hfVariant:1,hfIterations:0,hfFine}
    const a=createRelief(old)(source,settings),b=createRelief(fresh)(source,settings)
    assert.ok(b[3*(JOINTS+2)]>0)
    assert.ok(a.every((x,i)=>Math.abs(x-b[i])<2e-7))
  }
})
