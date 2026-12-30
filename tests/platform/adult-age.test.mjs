import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {ageOf,setAge} from '../../src/character/age.js'
import {activeDetail} from '../../src/epic/breasts.js'
import {performanceSettings} from '../../src/head/performance.js'
import {createAnatomy} from '../../src/head/anatomy.js'
import {HEAD,JOINTS} from '../../src/head/archive.js'
import {identityKey} from '../../src/rig/schema.js'

// Project storage needs the solver module, but these tests use only synthetic points.
const hooks=registerHooks({load(url,context,next){
  if(url.endsWith('/posing/solver-data.js'))return {format:'module',shortCircuit:true,
    source:'export const drivers=[],twists={},count=0,rows=[],columns=[],basis=[],packed=null,predictor=null'}
  if(url.endsWith('/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default {}'}
  return next(url,context)
}})
const {normalizeProject,bundle,readProject}=await import('../../src/app/storage.js')
const {restoreTab}=await import('../../src/app/reset.js')
const {previewInput}=await import('../../src/motion/preview-input.js')
hooks.deregister()

test('age is a reversible body setting, saved independently of face and sculpt edits',async()=>{
  const s=normalizeProject({engine:'epic',preset:'neutral'})
  Object.assign(s.detail,{posture:25,proportions:{waist:10},breasts:{left:{size:12}}})
  s.head.anatomy={left:{jowlPad:45},right:{jowlPad:20}}
  s.head.values.upperLip=15
  s.custom=false
  const original=structuredClone(s)
  assert.equal(ageOf(s),30)
  assert.equal(performanceSettings(s),s.head)
  assert.equal(activeDetail(s).posture,undefined)
  setAge(s,80)
  const {anatomy,values}=performanceSettings(s),detail=activeDetail(s)
  assert.ok(anatomy.left.jowlPad>anatomy.right.jowlPad&&anatomy.left.jowlPad<100)
  assert.ok(values.upperLip<15&&values.earSize>0)
  assert.ok(detail.posture<0&&detail.proportions.waist>10&&detail.proportions.headZ>0)
  assert.equal(detail.proportionVersion,undefined)
  assert.deepEqual(detail.breasts,s.detail.breasts)
  assert.ok(activeDetail({...s,custom:true}).posture>detail.posture)
  assert.notEqual(identityKey(s),identityKey(original))
  const copy=await readProject(await bundle(s))
  assert.equal(ageOf(copy),80)
  assert.deepEqual(copy.head.anatomy,original.head.anatomy)
  assert.deepEqual(copy.detail,s.detail)
  restoreTab(copy,original,'Body','Params')
  assert.equal(ageOf(copy),30)
  for(const age of [55,20,80,30])setAge(s,age)
  assert.deepEqual(s,original)
  for(const age of [19,80.5,81,'44',null])
    assert.throws(()=>normalizeProject({...s,detail:{age}}),/adult age/)
})

test('head folds move the neutral geometry progressively and spare the mouth interior',()=>{
  const mask=new Uint8Array(HEAD),anchor=new Float32Array(3*HEAD)
  mask.fill(1,0,4)
  anchor.set([.024,1.556,.116,-.024,1.556,.116,0,1.64,.11,0,1.536,.08])
  const sculpt=createAnatomy({mask,fit:[1,0,0,0,0,1,0,0,0,0,1,0]},anchor)
  const base=new Float32Array(3*(JOINTS+HEAD))
  const sample=age=>{
    const head=performanceSettings({engine:'epic',head:{},detail:{age}})
    const out=sculpt(base,head.anatomy)
    return [0,1,2,3].map(i=>out[3*(JOINTS+i)+2])
  }
  const mid=sample(55),old=sample(80)
  assert.ok(old[0]<mid[0]&&mid[0]<0)
  assert.equal(old[0],old[1])
  assert.ok(old[2]<mid[2]&&mid[2]<0)
  assert.ok(Math.abs(old[3])<1e-5)
  assert.deepEqual(sample(80),old)
  assert.ok(base.every(v=>v===0))
})

test('motion consumes the aged head once, with expression and fidelity intact',()=>{
  const s=normalizeProject({engine:'epic',preset:'neutral'})
  s.look.faceFidelity=true
  s.head.expression.smile=.5
  setAge(s,65)
  const root={parents:[],regions:{},head:{previewState:h=>h}}
  const {state,fit}=previewInput({s,model:{head:{},rest:{}},runtime:{root}},'Take',true)
  assert.deepEqual(fit,performanceSettings(s))
  assert.equal(fit.faceFidelity,true)
  assert.equal(fit.expression.smile,.5)
  assert.ok(fit.anatomy.left.lidHood>0)
  assert.deepEqual(performanceSettings(state),fit)
})

test('DNA metadata keeps the authored head and age without baking in offsets',async()=>{
  const {metadata,restore}=await import('../../src/dna/state.js')
  const s=normalizeProject({engine:'epic',preset:'neutral'})
  const body={fitter:{fitter:{D:1}},poses:{[s.pose]:{}},presets:{},jointNames:[],contours:[]}
  const layers={defn:Uint8Array.of(1),geom:Uint8Array.of(2),bhvr:Uint8Array.of(3)}
  const input=new Map(Object.entries(layers).map(([id,payload])=>[id,{payload}]))
  const roundTrip=async()=>{
    const meta=await metadata(body,{rest:{x:[1]}},s,layers)
    return (await restore(body,{meta},input)).state
  }
  setAge(s,70)
  const copy=await roundTrip()
  assert.equal(ageOf(copy),70)
  assert.deepEqual(copy.head,s.head)
  assert.deepEqual(performanceSettings(copy),performanceSettings(s))
  s.detail.age=-24
  assert.equal(await roundTrip(),null)
})
