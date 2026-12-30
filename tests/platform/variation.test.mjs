import assert from 'node:assert/strict'
import test from 'node:test'
import {commands,permission} from '../../src/automation/protocol.js'
import {toolCatalog} from '../../src/automation/tool-catalog.js'
import {variationPlan,propose,run,cleanup} from '../../src/automation/variation.js'
import {controls,faceSettings} from '../../src/head/catalog.js'
import {controlCatalog} from '../../src/automation/controls-catalog.js'
import {CommandError} from '../../src/automation/errors.js'

const parse=input=>commands.humanoit_vary.inputSchema.parse({seed:17,...input})
const request=parse({strength:.6,keep:['body.0'],ranges:{'body.28':[.8,2]}})
function editor(){
  const inputs=[[0,135,200],[1,70,120],[27,-2,2],[28,-2,2],[29,-2,2]]
  const body={
    controls:inputs.map(([id,min,max])=>({id,min,max,label:'Value',step:.01})),
    head:{controls,expressions:[],rawControls:[],teethControls:[]}
  }
  // Importing the full editor model would load the user's installed character tables.
  const s={engine:'epic',preset:'neutral',pose:'relaxed',targets:{},detail:{},layers:[],
    head:faceSettings(),digits:{left:{},right:{}},look:{},angles:{},translations:{}}
  const ctx={s,body,bounds:[],undo:[],model:{values:{0:173.125,1:86,27:0,28:0,29:0}},
    snapshot:()=>structuredClone(ctx.s),
    edit(write,phase,options){
      assert.equal(phase,'commit')
      ctx.options=options
      ctx.undo.push(ctx.snapshot())
      write(ctx.s)
    }}
  return ctx
}

test('only preview requires capture and advertises the image separately from structured output',()=>{
  assert.equal(permission('humanoit_vary',request),'capture')
  assert.equal(permission('humanoit_apply_variation'),'control')
  const tool=toolCatalog().find(t=>t.name==='humanoit_vary')
  assert.equal(tool.annotations.readOnlyHint,true)
  assert.ok(tool.outputSchema.properties.changes)
  assert.equal(tool.outputSchema.properties.image,undefined)
  for(const args of [{seed:-1},{seed:2.5},{strength:0},{strength:1.1},{keep:['expression.smile']},
    {ranges:{'pose.t':[0,1]}},{ranges:{'body.0':[10]}},{ranges:{'body.0':[1,2,3]}}])
    assert.throws(()=>parse(args))
})

test('same base and seed reproduce the same values, including ranged and kept controls',()=>{
  const ctx=editor(),before=ctx.snapshot(),catalog=controlCatalog(ctx)
  const plan=args=>variationPlan(catalog,ctx.s.targets,args)
  const first=plan(request)
  assert.deepEqual(plan(request),first)
  assert.notDeepEqual(plan({...request,seed:18}),first)
  assert.deepEqual(first.anchors,[{id:'body.0',value:173.125,expected:173.125}])
  assert.ok(!first.changes.some(c=>c.id==='body.0'))
  const sex=first.changes.find(c=>c.id==='body.28')
  assert.ok(sex.value>=.8&&sex.value<=2)
  const custom=plan(parse({ranges:{'body.1':[90,90],'face.earHeight':[9,9]}}))
  assert.equal(custom.changes.find(c=>c.id==='body.1').value,90)
  assert.equal(custom.changes.find(c=>c.id==='face.earHeight').value,9)
  assert.deepEqual(ctx.s,before)
  for(const scope of ['face','body']){
    const {changes,anchors}=plan(parse({scope,keep:['face.jawWidth']}))
    assert.ok(changes.length>0&&changes.every(c=>c.id.startsWith(scope+'.')&&c.id!=='face.jawWidth'))
    assert.equal(anchors.length,0)
  }
})

test('preserves existing pins and ties facial fullness to body mass across the crowd',()=>{
  const ctx=editor()
  ctx.s.targets[0]=171
  const catalog=controlCatalog(ctx)
  const seen=new Set()
  for(let seed=0;seed<32;seed++){
    const {changes,anchors}=variationPlan(catalog,ctx.s.targets,parse({seed}))
    assert.deepEqual(anchors,[])
    assert.ok(!changes.some(c=>c.id==='body.0'))
    for(const {id,value} of changes){
      const {min,max,step}=catalog.get(id).info
      assert.ok(value>=min&&value<=max)
      if(step===1)assert.ok(Number.isInteger(value))
    }
    seen.add(JSON.stringify(changes))
  }
  assert.equal(seen.size,32)
  for(const score of [-1,1]){
    const {changes}=variationPlan(catalog,ctx.s.targets,parse({ranges:{'body.27':[score,score]}}))
    assert.equal(Math.sign(changes.find(c=>c.id==='face.cheekVolume').value),score)
  }
})

test('varying an already pinned build requires explicit bounds for the pin to change',()=>{
  const ctx=editor()
  ctx.s.targets={0:171,27:1,28:1,29:-1}
  const plan=args=>variationPlan(controlCatalog(ctx),ctx.s.targets,parse({scope:'body',...args}))
  assert.throws(()=>plan({}),/pinned/)
  assert.deepEqual(plan({ranges:{'body.29':[.5,.5]}}),{
    changes:[{id:'body.29',value:.5,expected:-1}],anchors:[]
  })
  assert.deepEqual(ctx.s.targets,{0:171,27:1,28:1,29:-1})
})

test('conflicts, unknown sliders, impossible ranges and rigged characters reject without editing',()=>{
  const ctx=editor(),catalog=controlCatalog(ctx)
  for(const args of [{keep:['body.0'],ranges:{'body.0':[150,180]}},{scope:'body',ranges:{'face.jawWidth':[1,3]}},
    {ranges:{'face.unknown':[1,2]}},{keep:['body.888']},{ranges:{'body.0':[180,160]}},
    {ranges:{'body.0':[0,300]}},{ranges:{'face.jawWidth':[.1,.9]}}])
    assert.throws(()=>variationPlan(catalog,ctx.s.targets,parse(args)),CommandError)
  ctx.s.rig={version:1,mode:'joints'}
  assert.throws(()=>variationPlan(controlCatalog(ctx),ctx.s.targets,request),CommandError)
  assert.equal(ctx.undo.length,0)
})

const options={guard(){},progress(){},signal:new AbortController().signal}
const preview=async()=>({mimeType:'image/png',data:'aQ=='})
const apply=(ctx,{proposal})=>run(ctx,'humanoit_apply_variation',{proposal},options)

test('only the last unchanged proposal applies once, with pins and a single undo checkpoint',async()=>{
  const ctx=editor(),before=ctx.snapshot()
  const a=await propose(ctx,request,options,preview)
  const b=commands.humanoit_vary.outputSchema.parse(await propose(ctx,request,options,preview))
  assert.deepEqual(a.changes,b.changes)
  await assert.rejects(apply(ctx,a),CommandError)
  assert.deepEqual(ctx.s,before)
  const {applied}=await apply(ctx,b)
  assert.equal(applied.length,b.changes.length+b.anchors.length)
  assert.deepEqual(ctx.undo,[before])
  assert.ok(ctx.options.measure&&ctx.options.resetFit)
  assert.equal(ctx.s.targets[0],173.125)
  await assert.rejects(apply(ctx,b),CommandError)
  assert.equal(ctx.undo.length,1)
})

test('edits, project switches, cancellation and session cleanup invalidate proposals',async()=>{
  const ctx=editor()
  let p=await propose(ctx,request,options,preview)
  ctx.s.head.values.noseWidth=3
  await assert.rejects(apply(ctx,p),/changed/)
  p=await propose(ctx,request,options,preview)
  ctx.s=ctx.snapshot()
  await assert.rejects(apply(ctx,p),/changed/)
  p=await propose(ctx,request,options,preview)
  cleanup(ctx)
  await assert.rejects(apply(ctx,p),/latest/)
  await assert.rejects(propose(ctx,request,options,()=>{ctx.origin={};return preview()}),/changed/)
  await assert.rejects(propose(ctx,request,{...options,guard:()=>AbortSignal.abort().throwIfAborted()},preview),{name:'AbortError'})
  assert.equal(ctx.undo.length,0)
})
