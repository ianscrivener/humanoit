import assert from 'node:assert/strict'
import {setImmediate} from 'node:timers/promises'
import test from 'node:test'
import {runEditorCommand} from '../../src/automation/editor.js'
import {versionOf} from '../../src/automation/outfit.js'
import {bakeProjectDrape} from '../../src/clothing/project-bake.js'
import {addGarment,createWardrobe,normalizeWardrobe,packWardrobe} from '../../src/clothing/wardrobe.js'
import {encode,garmentInput,settlePattern} from '../../src/clothing/nedo.js'
import {meshPattern} from '../../src/clothing/pattern.js'
import {readDrape} from '../../src/clothing/drape.js'

function editor(t){
  globalThis.document={querySelector:()=>null}
  t.after(()=>{delete globalThis.document})
  const wardrobe=createWardrobe()
  const item=addGarment(wardrobe,'custom',{name:'Private draft'})
  addGarment(wardrobe,'dress')
  const history=[],grant=new AbortController()
  const base=new Float32Array([0,0,0, .05,0,0, .05,.05,0])
  const packet={input:{count:1,fabric:Array(12).fill(1),positions:encode(base)},maps:[[0,1,2]]}
  const snapshot={key:'a'.repeat(24),base,rotations:[0,0,0,1],valid:()=>true,input:packet}
  const result=Promise.withResolvers()
  const instance={bakeInput:()=>snapshot,reset(){}}
  const ctx={
    s:{engine:'epic',look:{},wardrobe},origin:{},motion:{},panel(){},
    edit(fn,phase){
      assert.equal(phase,'commit')
      history.push(structuredClone(this.s))
      fn(this.s)
    },
    clothing:{
      hasDraft:()=>false,
      baked(id,{currentPose}){
        assert.equal(currentPose,true)
        return ctx.s.wardrobe.items.find(i=>i.id===id)?.drape?.key===snapshot.key
      },
      async bakeGarment(target,request){
        assert.equal(target,item)
        this.baking=target.id
        try{return await bakeProjectDrape(ctx,target,instance,{...request,solve:this.solve,interactive:false})}
        finally{delete this.baking}
      },
      async solve(_item,_snapshot,signal,{report,rebuild,interactive}){
        assert.equal(rebuild,true)
        assert.equal(interactive,false)
        report(33)
        // Simulate a native solver that may still finish after cancellation.
        const positions=await result.promise
        return {positions,stats:{backend:'cpu',meanMovementMm:1}}
      }
    }
  }
  const call=async(name,args,access='control',transfer=grant.signal)=>
    runEditorCommand(ctx,access,'humanoit_'+name,args,{transfer})
  const start=()=>call('bake_garment',{id:item.id,version:versionOf(ctx)})
  const status=job=>call('garment_bake_status',{id:item.id,job})
  const cancel=job=>call('cancel_garment_bake',{id:item.id,job})
  const finish=async()=>{
    result.resolve(Array.from(base,x=>x+.001))
    await setImmediate()
  }
  return {ctx,item,grant,history,snapshot,call,start,status,cancel,finish,result}
}

test('a pending pattern bake is pollable, applies once to the requested layer and survives a wardrobe round trip',async t=>{
  const {ctx,item,history,call,start,status,finish}=editor(t)
  assert.equal((await status()).status,'idle')
  const {job,version}=await start()
  const loading=await status(job)
  assert.equal(loading.status,'baking')
  assert.equal(loading.progress,33)
  assert.equal(history.length,0)
  await assert.rejects(start(),/bake to finish/)
  await assert.rejects(call('remove_garment',{id:item.id,version}),/bake to finish/)
  await finish()
  const complete=await status(job)
  assert.equal(complete.status,'baked')
  assert.equal(complete.applied,true)
  assert.equal(complete.backend,'cpu')
  assert.equal(complete.movementMm,1)
  assert.equal(complete.progress,100)
  assert.notEqual(complete.version,version)
  assert.doesNotMatch(JSON.stringify(complete),/Private draft|offsets|rotations|panels/)
  assert.equal(history.length,1)
  assert.notEqual(ctx.s.wardrobe.selected,item.id)
  ctx.s.wardrobe=normalizeWardrobe(packWardrobe(ctx.s.wardrobe))
  const restored=await status()
  assert.equal(restored.status,'baked')
  assert.equal(restored.job,undefined)
  assert.deepEqual(ctx.s.wardrobe.items.find(g=>g.id===item.id).drape,item.drape)
  assert.ok(readDrape(item.drape).every(mm=>Math.abs(mm-.001)<1e-6))
  ctx.s=history.pop()
  assert.equal((await status()).status,'idle')
})

test('the agent sees a bake finish only after the applied edit reaches recovery storage',async t=>{
  const {ctx,start,status,finish}=editor(t)
  const saved=Promise.withResolvers()
  ctx.files={recovery:{flush:()=>saved.promise}}
  const {job}=await start()
  await finish()
  assert.equal((await status(job)).status,'baking')
  saved.resolve()
  await setImmediate()
  assert.equal((await status(job)).status,'baked')
})

test('hiding the garment and manual rebakes do not report a previous job as applied',async t=>{
  const {item,start,status,finish}=editor(t)
  const {job}=await start()
  await finish()
  item.visible=false
  assert.equal((await status(job)).status,'stale')
  assert.equal((await status(job)).applied,false)
  item.visible=true
  item.drape=structuredClone(item.drape)
  assert.equal((await status(job)).status,'stale')
  assert.equal((await status()).status,'baked')
  assert.equal((await status()).job,undefined)
})

test('MCP reaches the local NeDO endpoint through the same solver and records the checked backend',async t=>{
  const {ctx,start,status}=editor(t)
  t.mock.method(globalThis,'fetch',async(url,{body,method,headers})=>{
    assert.equal(url,'/api/clothing/nedo/garment')
    assert.equal(method,'POST')
    assert.equal(headers['Cache-Control'],'no-cache')
    const {positions}=JSON.parse(body)
    return Response.json({result:positions,stats:{backend:'metal'}})
  })
  ctx.clothing.solve=(_item,{input,base},signal,{report,rebuild,interactive})=>
    settlePattern(input,signal,base,report,rebuild,interactive)
  const {job}=await start()
  await setImmediate()
  const ready=await status(job)
  assert.equal(ready.status,'baked')
  assert.equal(ready.backend,'metal')
  assert.equal(ready.movementMm,0)
})

test('only a matching job and grant may cancel, with a late result discarded',async t=>{
  const {ctx,item,history,call,start,status,cancel,finish}=editor(t)
  const {job}=await start()
  await assert.rejects(cancel(crypto.randomUUID()),/Unknown garment bake/)
  const other=new AbortController()
  await assert.rejects(call('cancel_garment_bake',{id:item.id,job},'control',other.signal),/Unknown garment bake/)
  assert.equal((await cancel(job)).status,'cancelled')
  await finish()
  assert.equal((await status(job)).status,'cancelled')
  assert.equal(history.length,0)
  assert.equal(item.drape,undefined)
  ctx.clothing.baking=item.id
  await assert.rejects(cancel(job),/no longer running/)
  assert.equal(ctx.clothing.baking,item.id)
})

test('revoking the editor grant prevents a pending solve from overwriting a previous drape',async t=>{
  const {ctx,item,grant,history,start,finish}=editor(t)
  item.drape={key:'a'.repeat(24),offsets:'AAAAAAAA',rotations:[0,0,0,1],version:1}
  const saved=structuredClone(ctx.s)
  await start()
  grant.abort()
  await finish()
  assert.equal(history.length,0)
  assert.deepEqual(ctx.s,saved)
})

test('reject mismatched version, missing control, hidden layers, missing pins, animation and Pattern mode',async t=>{
  const {ctx,item,start,call,history}=editor(t)
  const args={id:item.id,version:versionOf(ctx)}
  await assert.rejects(call('bake_garment',args,'inspect'),/Inspect only/)
  await assert.rejects(call('garment_bake_status',{id:item.id},'inspect'),/Inspect only/)
  await assert.rejects(call('bake_garment',{...args,url:'https://example.org'}),/Invalid editor arguments/)
  ctx.motion.dynamic=true
  await assert.rejects(start(),/Stop animation/)
  ctx.motion.dynamic=false
  ctx.clothing.pattern=true
  await assert.rejects(start(),/exit Pattern/)
  ctx.clothing.pattern=false
  item.visible=false
  await assert.rejects(call('bake_garment',args),/Outfit changed/)
  await assert.rejects(start(),/Show the garment/)
  item.visible=true
  delete item.pattern.panels[0].points[0].pin
  await assert.rejects(start(),/Add a pin/)
  assert.equal(history.length,0)
})

test('changed poses, changed layers and an intervening modal invalidate pending results',async t=>{
  for(const change of [
    ({snapshot})=>{snapshot.valid=()=>false},
    ({item})=>{item.regions.whole.fit.offset++},
    ()=>{document.querySelector=()=>({})}
  ]){
    const scene=editor(t)
    const {job}=await scene.start()
    change(scene)
    await scene.finish()
    document.querySelector=()=>null
    assert.equal((await scene.status(job)).status,'stale')
    assert.equal(scene.history.length,0)
  }
})

test('solver failures and unstable meshes never expose diagnostics or commit changes',async t=>{
  const {ctx,result,history,start,status}=editor(t)
  const {job}=await start()
  result.reject(Error('/private/path, secret'))
  await setImmediate()
  const error=await status(job)
  assert.equal(error.status,'error')
  assert.doesNotMatch(JSON.stringify(error),/private|secret/)
  ctx.clothing.solve=async()=>({positions:Array(9).fill(NaN)})
  await start()
  await setImmediate()
  assert.equal((await status()).status,'error')
  assert.equal(history.length,0)
})

test('a failed bake reports the solver reason but never paths or secrets',async t=>{
  const {result,start,status}=editor(t)
  const {job}=await start()
  result.reject(Error('Unstable NeDO result at step 222'))
  await setImmediate()
  const failed=await status(job)
  assert.equal(failed.status,'error')
  assert.equal(failed.message,'Unstable NeDO result at step 222')
  const scene=editor(t)
  const again=await scene.start()
  scene.result.reject(Error('spawn uv ENOENT /private/var/folders/seed'))
  await setImmediate()
  const guarded=await scene.status(again.job)
  assert.equal(guarded.status,'error')
  assert.match(guarded.message,/Check pins, panel placement/)
  assert.doesNotMatch(JSON.stringify(guarded),/private|seed/)
})

test('local NeDO settles a pinned custom panel through the MCP transaction',{skip:process.env.WIZARD_NEDO!=='1'},async t=>{
  const {nativeCapabilities}=await import('../../companion/native.mjs')
  const {runBake}=await import('../../services/cloth-bake.mjs')
  const {garment}=await nativeCapabilities('garment')
  assert.ok(garment.available,garment.reason)
  const {ctx,snapshot,start,status,item,history}=editor(t)
  const pattern=meshPattern(item.pattern,{item})
  const anchor=Float32Array.of(-.3,1,-.4, .3,1,-.4, 0,1.5,-.4, 0,1.25,0)
  const body={anchor,triangles:[0,2,1,0,1,3,1,2,3,2,0,3]}
  snapshot.base=pattern.positions
  snapshot.input=garmentInput(body,[anchor],[{pattern,item,poses:[pattern.positions]}])
  t.mock.method(globalThis,'fetch',async(url,{body,signal})=>{
    assert.equal(url,'/api/clothing/nedo/garment')
    const chunks=[]
    await runBake(body,signal,garment.backend,chunk=>chunks.push(chunk))
    return new Response(Buffer.concat(chunks),{headers:{'Content-Type':'application/x-ndjson'}})
  })
  let completed
  ctx.clothing.solve=(_item,{input,base},signal,{report,rebuild,interactive})=>
    completed=settlePattern(input,signal,base,report,rebuild,interactive)
  const {job}=await start()
  const {stats}=await completed
  await setImmediate()
  const ready=await status(job)
  assert.equal(ready.status,'baked')
  assert.equal(ready.backend,garment.backend)
  assert.equal(history.length,1)
  assert.ok(ready.movementMm>0)
  const delta=readDrape(item.drape)
  for(const pin of pattern.pins)assert.ok(delta.slice(3*pin,3*pin+3).every(x=>x===0))
  t.diagnostic(JSON.stringify({backend:ready.backend,vertices:stats.vertices,steps:stats.steps,movementMm:ready.movementMm}))
})

test('garment motion images require a capture grant, the current outfit and an idle editor',async t=>{
  const {ctx}=editor(t)
  ctx.tab='Body'
  ctx.dom={references:{active:false}}
  const args={version:versionOf(ctx)}
  const check=(input,access='control',capture=true)=>runEditorCommand(ctx,access,'humanoit_check_garment_motion',input,{capture})
  assert.throws(()=>check(args,'inspect'),/Inspect only/)
  assert.throws(()=>check(args,'control',false),/viewport captures/)
  assert.throws(()=>check({...args,angle:'current'}),/Invalid editor arguments/)
  await assert.rejects(check({version:crypto.randomUUID()}),/Outfit changed/)
  ctx.motion.dynamic=true
  await assert.rejects(check(args),/Stop playback/)
  assert.equal(ctx.motion.dynamic,true)
  ctx.motion.dynamic=false
  ctx.s.look.clothing=false
  await assert.rejects(check(args),/Show a sewn garment/)
})
