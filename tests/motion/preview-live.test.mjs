import test from 'node:test'
import assert from 'node:assert/strict'
import {liveRoutine} from '../../src/motion/preview-live.js'
import {previewBake} from '../../src/app/preview-bake.js'
import {rig,read} from '../../scripts/qa/shape.mjs'
import {calculate,project} from '../../src/app/models.js'
import {loadRoutine} from '../../src/motion/routines.js'
import {createDynamics} from '../../src/dynamics/engine.js'
import {createGarment} from '../../src/clothing/wardrobe.js'
import {garmentUniforms} from '../../src/clothing/shader.js'
import {createTailored} from '../../src/clothing/tailored.js'

const vector=()=>new Float32Array(3)
function actor(){
  const head={anchor:vector(),teeth:vector(),eyeLeft:vector(),eyeRight:vector(),lashes:vector(),raw:vector()}
  const model={head,rest:{},values:vector(),joints:vector(),rotations:Float32Array.of(0,0,0,1),
    positions:vector(),restPositions:vector()}
  const root={engine:'epic',triangles:new Uint32Array(),parents:[],regions:{},anchor:vector(),
    head:{previewState(){},motionTables(){},rawControls:['blink']}}
  for(const name of ['jointBase','jointRotation','offsets','jointIds','weights'])root[name]=vector()
  const studio={locks:{key:'fit'},prepareMotion(){},bakeInput(){return {lockKey:this.locks.key}}}
  return {model,runtime:{root},motion:{time:0},dynamics:{enabled:true},clothing:{previewSnapshot:()=>[]},
    s:{look:{hair:'studio',groom:{cut:'bob'}},attachments:{}},stage:{figure:{studio}},
    dom:{host:{parentElement:{append(){}}}}}
}

test('the live player samples the requested routine, updates pressure once per tick and rebinds after edits',async()=>{
  const ctx=actor(),poses=[],bindings=[]
  ctx.dynamics={update(source,time,seek){
    assert.deepEqual(source,{time,seek})
    return {...source,stance:1}
  }}
  const player=await liveRoutine(ctx,'quiet',(name,get,names)=>{
    assert.equal(name,'quiet')
    assert.equal(names,ctx.runtime.root.head.rawControls)
    return {length:5,fps:30}
  },(body,model,state,clip,options)=>{
    assert.equal(body,ctx.runtime.root)
    assert.equal(state,ctx.s)
    assert.equal(options.ground,false)
    bindings.push(model)
    return {pose(time,seek){poses.push([time,seek]);return {time,seek}}}
  })
  const original=ctx.model
  const first=player.pose(0)
  assert(first.routinePreview&&first.hairPlayback&&first.stance)
  assert.equal(original.hairPlayback,undefined)
  assert.equal(first.preview,undefined)
  assert.equal(player.pose(.007),null)
  assert.equal(player.pose(.007,true),first)
  player.pose(.033)
  player.pose(4)
  player.pose(0)
  ctx.model={...original}
  player.pose(0)
  assert.deepEqual(bindings,[original,ctx.model])
  assert.deepEqual(poses,[[0,true],[1/30,false],[4,true],[0,true],[0,true]])
})

test('the provisional standing routine uses the incoming Dynamics pass outside the lab',async()=>{
  const ctx=actor()
  let lab=false
  ctx.dynamics={active:()=>lab,update:source=>source}
  const player=await liveRoutine(ctx,'quiet',async()=>({length:5,fps:30}),()=>({
    pose:()=>({source:'posed'}),forDynamics:()=>({source:'pending'})
  }))
  assert.equal(player.pose(0).source,'pending')
  lab=true
  assert.equal(player.pose(.5).source,'posed')
})

test('real Standard drives fitted skin and a bound sweater without modifying the editable fit',async t=>{
  const root=await rig(),s=project('asian')
  await root.enableHead({bytes:await read('public/head/model-v1.bin')})
  const model=calculate(root,s),before=model.positions.slice(),scalp=model.head.anchor.slice()
  const body=createDynamics(root,model)
  const item=createGarment('sweater'),sweater=createTailored(root,item,{identity:()=>model})
  t.after(()=>sweater.dispose())
  sweater.update(model,item,0)
  const fitted=sweater.positions
  const ctx={model,s,runtime:{root},dynamics:{update:(source,time)=>body.step(source,s.dynamics,{},time)}}
  const playing=await liveRoutine(ctx,'standard',loadRoutine)
  const first=playing.pose(0)
  sweater.update(first,item,0)
  const start=fitted.slice()
  const next=playing.pose(2.5)
  sweater.update(next,item,1/30)
  assert.equal(sweater.positions,fitted)
  assert.ok(fitted.every(Number.isFinite))
  assert.ok(fitted.some((x,i)=>Math.abs(x-start[i])>.005))
  assert.ok(next.dynamics.loads[1]>next.dynamics.loads[0])
  assert.deepEqual(model.positions,before)
  assert.deepEqual(model.head.anchor,scalp)
})

const ready={ready:true,layouts:[{meshes:[]}],count:150,length:5,fps:30,hairKey:'fit'}
function frame(index){
  return {index,id:0,buffer:new ArrayBuffer(0),positions:Array.from({length:6},vector),normal:vector(),
    joints:vector(),rotations:Float32Array.of(0,0,0,1),loads:[0,0],strain:[],raw:vector()}
}
function harness(t,load){
  const ctx=actor(),workers=[],shown=[],errors=[],starts=[]
  globalThis.document={baseURI:'http://localhost/',createElement:()=>({append(){},setAttribute(){},remove(){}})}
  globalThis.Worker=class{
    messages=[]
    constructor(){workers.push(this)}
    postMessage(data){this.messages.push(data)}
    send(data){this.onmessage({data})}
    terminate(){this.terminated=true}
  }
  let active
  const baker=previewBake(ctx,p=>{
    active?.dispose?.()
    active=p
    if(!p.provisional)p.pose(ctx.motion.time)
    shown.push(p.provisional?p.template:p.index)
  },e=>errors.push(e),async(c,id)=>{
    starts.push(id)
    if(load)await load(id)
    return {provisional:true,template:id}
  })
  t.after(()=>{
    baker.stop(true)
    active?.dispose?.()
    delete globalThis.document
    delete globalThis.Worker
    assert.deepEqual(errors,[])
  })
  const start=(id='standard',options={})=>baker.request(id,{immediate:true,...options})
  return {ctx,workers,shown,starts,baker,start,get active(){return active}}
}
const settle=()=>new Promise(resolve=>setImmediate(resolve))

for(const template of ['Sitting','Take'])test(template+' rebinds stockings during handoff, on pause and across layout changes',t=>{
  const h=harness(t),{ctx,workers}=h
  const stocking=createGarment('stocking')
  const wardrobe=ctx.s.wardrobe={items:[stocking]}
  ctx.dynamics.tools=()=>({})
  ctx.dynamics.settings=()=>({})
  const take=template==='Take'?{id:'clip',clip:{length:5,fps:30,baked:true}}:undefined
  const request=()=>h.start(template,{take})
  const layout=()=>({meshes:[{id:stocking.id,index:new Uint16Array(),count:1,groups:[],attributes:{},regions:['leg']}]})
  function sample(index){
    const data=frame(index)
    data.positions.push(vector())
    return {...data,id:index,shading:[vector()]}
  }
  function edit(color,knitVersion=2){
    const next=structuredClone(stocking)
    next.regions.leg.material.color=color
    next.regions.leg.material.knitVersion=knitVersion
    next.damageProfile='staged'
    next.regions.leg.damage.hold=.25
    wardrobe.items=[next]
    request()
  }
  const mesh=()=>h.active.model.preview.group.children[0]
  request()
  const [worker]=workers
  worker.send({...ready,streamed:true,seated:!take,layouts:[layout(),layout()]})
  edit('#654321',1)
  worker.send(sample(0))
  const first=mesh()
  assert.equal(first.material[0].color.getHexString(),'654321')
  assert.equal(garmentUniforms(first.material[0]).g_knitVersion.value,1)
  edit('#654321')
  assert.equal(garmentUniforms(first.material[0]).g_knitVersion.value,2)
  edit('#123456')
  assert.equal(mesh(),first)
  assert.equal(first.material[0].color.getHexString(),'123456')
  worker.send(sample(1))
  h.active.pose(1/ready.fps,true,0)
  assert.notEqual(mesh(),first)
  assert.equal(mesh().material[0].color.getHexString(),'123456')
  assert.equal(garmentUniforms(mesh().material[0]).g_knitVersion.value,2)
  assert.equal(h.active.model.preview.items[0],wardrobe.items[0])
  assert.equal(workers.length,1)
  h.start(template,{take,rebuild:true})
  edit('#8899aa')
  assert.equal(mesh().material[0].color.getHexString(),'8899aa')
  assert.equal(workers.length,2)
  wardrobe.items[0].regions.band.contact.depth++
  request()
  assert.equal(workers.length,3)
})

test('a physical change in flight prevents a stale streamed layout from taking over',t=>{
  const {ctx,workers,shown,start}=harness(t)
  const stocking=createGarment('stocking')
  ctx.s.wardrobe={items:[stocking]}
  start('Sitting')
  workers[0].send({...ready,seated:true})
  stocking.regions.band.contact.ratio--
  workers[0].send(frame(0))
  assert.deepEqual(shown,[])
  assert.equal(workers.length,2)
})

test('an unfinished fit starts live on generation, never on a cache lookup, and hands off only one rig',async t=>{
  const {ctx,workers,shown,starts,start}=harness(t)
  const {studio}=ctx.stage.figure
  const task=Promise.withResolvers()
  let report,signal
  studio.locks=null
  studio.prepareMotion=()=>studio.locks?null:task.promise
  studio.watchLocks=(fn,s)=>{report=fn;signal=s}
  start()
  report({phase:'building',generating:false})
  await settle()
  assert.deepEqual(shown,[])
  report({phase:'building',generating:true})
  await settle()
  assert.deepEqual(shown,['standard'])
  assert.equal(workers.length,0)
  studio.locks={key:'fresh'}
  task.resolve()
  await settle()
  assert(signal.aborted)
  assert.equal(workers.length,1)
  workers[0].send({progress:0})
  await settle()
  assert.deepEqual(starts,['standard'])
  workers[0].send(ready)
  workers[0].send(frame(0))
  assert.deepEqual(shown,['standard',0])
})

test('live on a miss, handoff at the scrubbed phase, no replacement worker for visibility edits',async t=>{
  const {ctx,workers,shown,starts,baker,start}=harness(t)
  start()
  const [w]=workers
  w.send({progress:0})
  w.send({progress:10})
  await settle()
  assert.deepEqual(shown,['standard'])
  assert.equal(baker.pending,true)
  ctx.s.look.showHair=false;ctx.s.look.clothing=false
  start()
  assert.equal(workers.length,1)
  ctx.motion.time=1.25
  w.send(ready)
  assert.equal(w.messages.at(-1).index,37.5)
  assert(baker.handoff)
  ctx.motion.time=2.5
  w.send(frame(37.5))
  assert.equal(w.messages.at(-1).index,75)
  assert.deepEqual(shown,['standard'])
  w.send(frame(75))
  assert.deepEqual(shown,['standard',150])
  assert(!baker.handoff&&!baker.pending)
  assert.deepEqual(starts,['standard'])
  assert.equal(workers.length,1)
  start('standard',{rebuild:true})
  workers[1].send({progress:0})
  await settle()
  assert.deepEqual(starts,['standard'])
})
test('Clothing waits for the shared decoded loop without a second live outfit simulation',async t=>{
  const {ctx,workers,shown,starts,start,baker}=harness(t)
  ctx.motion.clothing=true
  start()
  const [w]=workers
  w.send({progress:12})
  await settle()
  assert.deepEqual(starts,[])
  assert.deepEqual(shown,[])
  w.send(ready)
  w.send(frame(0))
  assert.deepEqual(shown,[0])
  assert.equal(baker.pending,false)
  assert.equal(workers.length,1)
})

test('a restored loop and a streamed take bypass live posing',async t=>{
  const {workers,shown,starts,start,baker}=harness(t)
  start()
  workers[0].send({...ready,restored:true})
  workers[0].send(frame(0))
  assert.deepEqual(shown,[0])
  assert(!baker.pending)
  start('Sitting')
  workers[1].send({progress:12})
  await settle()
  assert.deepEqual(starts,[])
})
test('a fit replaced in flight cannot take over the visible live routine',async t=>{
  const {ctx,workers,shown,starts,start,baker}=harness(t)
  start()
  workers[0].send({progress:0})
  await settle()
  workers[0].send(ready)
  ctx.stage.figure.studio.locks={key:'new fit'}
  workers[0].send(frame(0))
  assert.equal(workers.length,2)
  assert.equal(workers[1].messages[0].groom.lockKey,'new fit')
  assert(!baker.handoff)
  assert.deepEqual(shown,['standard'])
  workers[1].send({progress:0})
  await settle()
  assert.deepEqual(starts,['standard'])
  workers[1].send({...ready,hairKey:'new fit'})
  workers[1].send(frame(0))
  assert.deepEqual(shown,['standard',0])
})
test('late live loads cannot replace a newer request, exact playback, or a canceled preview',async t=>{
  const pending=[]
  const {workers,shown,start,baker}=harness(t,()=>new Promise(r=>pending.push(r)))
  start()
  workers[0].send({progress:0})
  start('quiet')
  workers[1].send({progress:0})
  pending[0]()
  await settle()
  assert.deepEqual(shown,[])
  workers[1].send(ready)
  pending[1]()
  await settle()
  workers[1].send(frame(0))
  assert.deepEqual(shown,[0])
  start('expressive')
  workers[2].send({progress:1})
  baker.stop(true)
  pending[2]()
  await settle()
  assert(workers[2].terminated)
  assert.deepEqual(shown,[0])
})
