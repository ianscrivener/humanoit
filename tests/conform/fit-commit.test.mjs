import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {applyPartOffsets} from '../../src/head/part-offsets.js'
import {JOINTS,LEFT,RIGHT,LIDS} from '../../src/head/archive.js'

// Isolate the editor transaction from the package codecs and persistent store.
const fixtures={
  'app/models.js':`export const calculate=()=>{throw Error('Body solve was called')},faceSettings=()=>({})`,
  'app/storage.js':`export const saveAsset=async(bytes,name)=>({id:bytes,name})`,
  'rig/schema.js':`export const isRigged=s=>!!s.rig,lockMessage='Rig is locked'`,
  'extremities/index.js':`export const digitControls=[]`,
  'conform/topology.js':`export const templatePackage=null,layout=null,slots={}`,
  'conform/body.js':`export const conformBody=null,bakeBody=null,rigFromFile=null`,
  'conform/face.js':`export const conformFace=async()=>{throw Error('Unexpected template solve')},
    bakeFace=async()=>({head:{preset:'test'},name:'test',bytes:'new-id'})`
}
const hooks=registerHooks({load(url,context,next){
  const source=fixtures[url.split('/src/').at(-1)]
  return source?{format:'module',source,shortCircuit:true}:next(url,context)
}})
const {buildConform,commitConform,units}=await import('../../src/conform/apply.js')
await import('../../src/app/storage.js')
hooks.deregister()

function editor(){
  const initial={name:'Test',look:{faceFidelity:true},head:{preset:'old',expression:{smile:.35},rawExpression:{blink:.25},
    hfStrength:.43,hfVariant:4,values:{width:10}},angles:{neck:14},pose:'oldPose',
    attachments:{body:{name:'Body'},face:{id:'previous'}},wardrobe:{layers:['old']}}
  const field=Float32Array.from({length:3*(JOINTS+LIDS)},(_,i)=>Math.sin(i*.29))
  const head={neutral(settings){
    const values=applyPartOffsets(field,settings.partOffsets)
    return {eyeLeft:values.slice(3*(JOINTS+LEFT),3*(JOINTS+RIGHT))}
  }}
  return {s:structuredClone(initial),initial,runtime:{root:{head}},saveId:'project',history:[],
    snapshot(){return structuredClone(this.s)},
    replace(s){this.history.push(this.s);this.s=s},
    notify(){},drawer(){}}
}
const parts={head:{customFace:{diagnostics:{regions:1}}}}
test('inspect, then apply face-only as one transaction, preserving pose and body',async()=>{
  const ctx=editor()
  const options={isolate:true,neckInfluence:.35,headScale:1.15}
  const result=await buildConform(ctx,parts,options)
  assert.equal(result.face,true)
  assert.equal(result.body,false)
  assert.deepEqual(ctx.s,ctx.initial)
  await commitConform(ctx,parts,options)
  assert.equal(ctx.history.length,1)
  assert.equal(ctx.s.head.hfStrength,.43)
  assert.equal(ctx.s.head.hfVariant,0)
  assert.equal(ctx.s.head.scale,1.15)
  assert.equal(ctx.s.head.neckInfluence,.35)
  assert.deepEqual(ctx.s.head.expression,ctx.initial.head.expression)
  assert.deepEqual(ctx.s.head.rawExpression,ctx.initial.head.rawExpression)
  assert.equal(ctx.s.attachments.face.id,'new-id')
  assert.deepEqual(ctx.s.attachments.body,ctx.initial.attachments.body)
  for(const id of ['pose','angles','wardrobe'])assert.deepEqual(ctx.s[id],ctx.initial[id])
  assert.deepEqual(ctx.history.pop(),ctx.initial)
})
test('stale, cancelled and locked candidates do not replace the current project',async()=>{
  const ctx=editor()
  await assert.rejects(commitConform(ctx,parts,{},undefined,()=>{ctx.saveId='other'}),/active project changed/)
  await assert.rejects(commitConform(ctx,parts,{},undefined,()=>{throw new DOMException('Cancelled','AbortError')}),{name:'AbortError'})
  assert.equal(ctx.history.length,0)
  assert.deepEqual(ctx.s,ctx.initial)
  ctx.s.rig={}
  await assert.rejects(commitConform(ctx,parts,{}),/locked/)
  assert.equal(ctx.history.length,0)
})
test('loose eye update keeps the original face asset and signed controls',async()=>{
  const ctx=editor(),eye=ctx.runtime.root.head.neutral(ctx.s.head).eyeLeft
  eye[2]+=.025
  await commitConform(ctx,{eyeLeft:{positions:eye}},{translation:false})
  const {partOffsets,...head}=ctx.s.head
  assert.ok(partOffsets.eyeLeft)
  assert.deepEqual(head,ctx.initial.head)
  assert.deepEqual(ctx.s.attachments,ctx.initial.attachments)
})
test('head OBJ units can be inferred or explicit and converted GLB coordinates stay in centimetres',()=>{
  for(const [height,mode,factor] of [[.29,'m',100],[29,'cm',1],[290,'mm',.1]]){
    const obj={format:'OBJ',positions:Float32Array.of(0,0,0,0,height,0)}
    assert.equal(units(obj,'head'),factor)
    assert.equal(units(obj,'head',mode),factor)
    assert.equal(units({...obj,format:'GLB'},'head',mode),1)
  }
})
