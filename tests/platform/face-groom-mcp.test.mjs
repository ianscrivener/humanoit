import assert from 'node:assert/strict'
import test from 'node:test'
import {Group,PerspectiveCamera,Vector3} from 'three'
import {runEditorCommand} from '../../src/automation/editor.js'
import {commands,permission} from '../../src/automation/protocol.js'
import {toolCatalog} from '../../src/automation/tool-catalog.js'
import {createGroomSampler,normalizeFaceGroom} from '../../src/portrait/face-groom.js'
import {bindGroom} from '../../src/portrait/fiber-recipe.js'
import {groomSites} from '../../src/portrait/groom-regions.js'

const paint='humanoit_paint_face_hair',list='humanoit_list_face_groom',clear='humanoit_clear_face_groom'
const dab={tool:'erase',path:[{x:.6,y:.55}]}

test('MCP discovery advertises the brush with bounded settings and no private or raw coordinates',()=>{
  const tools=toolCatalog()
  for(const name of [paint,list,clear])assert.equal(tools.find(t=>t.name===name).annotations.readOnlyHint,name===list)
  const {properties}=tools.find(t=>t.name===paint).inputSchema
  for(const field of ['dyeColor','tipColor'])assert.match('#aB765E',new RegExp(properties[field].pattern))
  assert.equal(permission(paint),'capture')
  assert.equal(permission(list),'control')
  assert.equal(permission(clear),'control')
  const input=commands[paint].inputSchema
  const args={...dab,faceBrush:crypto.randomUUID()}
  assert.equal(input.parse(args).region,'auto')
  for(const change of [{faceBrush:undefined},{radiusMm:0},{radiusMm:25.1},{strength:0},{strength:101},{softness:-1},
    {softness:101},{region:'scalp'},{tool:'comb'},{reverse:true},{path:[]},{path:[{x:1.1,y:0}]},{path:Array(257).fill(dab.path[0])},
    {tool:'clump'},{tool:'clump',target:-1},{tool:'clump',target:101},{tool:'clump',target:20,dyeColor:'#112233'},
    {tool:'dye'},{tool:'dye',tipColor:'#112233'},{tool:'dye',dyeColor:'#abc'},{tool:'dye',dyeColor:'#11223344'},
    {tool:'dye',dyeColor:'#112233',tipColor:'red'},{tool:'dye',dyeColor:'#112233',target:50},{tipColor:'#112233'},
    {tool:'diameter',target:9},{tool:'density'},{tool:'gray',target:101},{target:0},{path:[{x:.5,y:.5,z:.1}]}])
    assert.equal(input.safeParse({...args,...change}).success,false,JSON.stringify(change))
})

function editor(t){
  const original=globalThis.document
  globalThis.document={querySelector:()=>null,createElement:()=>({
    getContext:()=>({fillRect(){},drawImage(){}}),toDataURL:()=>'data:image/png;base64,AAAA'
  })}
  t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document})
  const camera=new PerspectiveCamera(90,2,.01,10),face=new Group(),position=new Vector3()
  const renderer={domElement:{},getSize:v=>v.set(800,400),getPixelRatio:()=>1,
    setDrawingBufferSize(width,height){Object.assign(this.domElement,{width,height})}}
  const stage={camera,renderer,figure:{group:{position},portrait:{face}},model:{},render(){}}
  const history=[],queries=[]
  const picker={query(model,ray,offset,template){
    assert.equal(model,stage.model)
    assert.equal(offset,position)
    assert.equal(template,true)
    // Intersect a synthetic screen-aligned plane at z = -50 mm.
    const point=ray.at(-.05/ray.direction.z,new Vector3())
    queries.push(point)
    return {normal:new Vector3(0,0,1),template:point.toArray()}
  }}
  const ctx={s:{engine:'epic',look:{faceFidelity:true,backdrop:'#ffffff'},head:{}},
    body:{head:{picker,enablePicking:async()=>{}}},stage,model:{head:{}},view:{},
    edit(write,phase){assert.equal(phase,'commit');history.push(structuredClone(ctx.s));write(ctx.s)}}
  for(const [region,x] of [['beard',.015],['fuzz',.015],['mustache',.025],['brows',-.04]]){
    const layer=new Group()
    groomSites(layer,region,[[x,-.005,-.05]])
    face.add(layer)
  }
  const call=(name,args={},options={capture:true})=>runEditorCommand(ctx,'control',name,args,options)
  const capture=async()=>(await call('humanoit_capture',{angle:'current',width:768,height:512})).faceBrush
  return {ctx,history,queries,call,capture}
}

test('permission, stale capture, camera drift, asynchronous surface changes and misses reject without painting',async t=>{
  const {ctx,history,call,capture}=editor(t)
  const args={...dab,faceBrush:await capture()}
  assert.throws(()=>runEditorCommand(ctx,'inspect',paint,args,{capture:true}),/Inspect only/)
  assert.throws(()=>call(paint,args,{files:true}),/viewport captures/)
  assert.throws(()=>runEditorCommand(ctx,'inspect',list,{}),/Inspect only/)
  assert.throws(()=>runEditorCommand(ctx,'inspect',clear,{expected:crypto.randomUUID(),region:'beard'}),/Inspect only/)
  await capture()
  await assert.rejects(call(paint,args),/stale/)
  args.faceBrush=await capture()
  ctx.stage.camera.position.x=.02
  await assert.rejects(call(paint,args),/stale/)
  ctx.stage.camera.position.x=0
  args.faceBrush=await capture()
  await assert.rejects(call(paint,{...args,region:'brows'}),/No matching follicles/)
  const abort=new AbortController()
  ctx.body.head.enablePicking=async()=>abort.abort()
  await assert.rejects(call(paint,args,{capture:true,signal:abort.signal}),{name:'AbortError'})
  ctx.s.look.beardDensity=30
  await assert.rejects(call(paint,args),/stale/)
  args.faceBrush=await capture()
  ctx.body.head.enablePicking=async()=>{ctx.s.head.scale=2}
  await assert.rejects(call(paint,args),/stale/)
  ctx.body.head.enablePicking=async()=>{}
  args.faceBrush=await capture()
  ctx.body.head.picker.query=()=>null
  await assert.rejects(call(paint,args),/missed/)
  ctx.s.look.faceFidelity=false
  assert.equal(await capture(),undefined)
  await assert.rejects(call(paint,args),/faceFidelity/)
  assert.equal(history.length,0)
})

test('captured PNG framing, auto layers, mirrored softness, restore and revision-checked removal share native strokes',async t=>{
  const {ctx,history,queries,call,capture}=editor(t)
  const args={...dab,faceBrush:await capture(),mirror:true,radiusMm:4,strength:100,softness:100}
  const preview=await call(paint,{...args,preview:true})
  assert.equal(preview.applied,false)
  assert.equal(preview.rootDelta,null)
  assert.deepEqual(preview.regions,['beard'])
  assert.equal(preview.strokesAdded,2)
  assert.equal(history.length,0)
  assert.ok(queries[0].distanceTo(new Vector3(.015,-.005,-.05))<1e-8)
  assert.equal(ctx.stage.camera.aspect,2)
  const applied=await call(paint,args)
  assert.equal(applied.applied,true)
  assert.equal(history.length,1)
  assert.equal(history[0].look.faceGroom,undefined)
  const sample=createGroomSampler(ctx.s.look,'beard')
  assert.equal(sample([.015,-.005,-.05]).density,0)
  assert.equal(sample([-.015,-.005,-.05]).density,0)
  assert.ok(Math.abs(sample([.017,-.005,-.05]).density-.5)<1e-8)
  assert.equal(createGroomSampler(ctx.s.look,'fuzz')([.015,-.005,-.05]).density,1)
  await assert.rejects(call(paint,args),/stale/)
  const view=await call(list)
  assert.equal(view.revision,applied.revision)
  assert.deepEqual(view.strokes[0],{index:0,region:'beard',tool:'erase',radiusMm:4,strength:100,softness:100,points:1})
  const restored=await call(paint,{...args,faceBrush:await capture(),tool:'restore',softness:0})
  assert.equal(createGroomSampler(ctx.s.look,'beard')([.015,-.005,-.05]).density,1)
  await assert.rejects(call(clear,{expected:view.revision,region:'beard'}),/changed/)
  const trimmed=await call(clear,{expected:restored.revision,region:'beard',index:2})
  assert.equal(trimmed.strokes.length,3)
  const cleared=await call(clear,{expected:trimmed.revision,region:'beard'})
  assert.deepEqual(cleared.strokes,[])
  assert.equal(ctx.s.look.faceGroom,undefined)
  assert.equal(history.length,4)
})

test('continuous paths sample both intersected layers, with a single guide anchored at the start',async t=>{
  const {ctx,history,call,capture}=editor(t)
  const args={faceBrush:await capture(),path:[...dab.path,{x:.67,y:.55}],preview:true}
  for(const [tool,target] of [['erase'],['restore'],['guide'],['comb'],['part'],['density',110],['length',0],
    ['diameter',150],['gray',-10],['elevation',30]]){
    const preview=await call(paint,{...args,tool,target})
    assert.deepEqual(preview.regions,tool==='guide'?['beard']:['beard','mustache'])
    assert.ok(preview.hits>2)
    assert.equal(preview.misses,0)
  }
  assert.equal(history.length,0)
  const result=await call(paint,{...args,tool:'length',target:60,preview:false})
  assert.equal(result.strokesAdded,2)
  assert.equal(history.length,1)
  assert.equal(ctx.s.look.faceGroom[1].value,.6)
})

test('a thin stroke crossing a follicle between samples works, but a gap never bridges it',async t=>{
  const {ctx,call,capture,history}=editor(t)
  const args={faceBrush:await capture(),tool:'erase',radiusMm:.2,path:[{x:.593,y:.55},{x:.607,y:.55}]}
  const preview=await call(paint,{...args,preview:true})
  assert.equal(preview.hits,2)
  assert.deepEqual(preview.regions,['beard'])
  const {picker}=ctx.body.head,query=picker.query
  picker.query=(...params)=>{
    const hit=query(...params)
    return Math.abs(hit.template[0]-.015)<.001?null:hit
  }
  await assert.rejects(call(paint,{...args,path:[args.path[0],dab.path[0],args.path[1]]}),/No matching follicles/)
  assert.equal(history.length,0)
})

test('MCP clump and dye use independent local fields and survive listing, serialization and removal',async t=>{
  const {ctx,call,capture,history}=editor(t)
  const point=[.015,-.005,-.05]
  const paintDab=async settings=>call(paint,{...dab,faceBrush:await capture(),...settings})
  const sample=()=>createGroomSampler(ctx.s.look,'beard')(point)
  const gradient={tool:'dye',dyeColor:'#ff0000',tipColor:'#0000ff'}
  await paintDab({...gradient,preview:true})
  assert.equal(history.length,0)
  await paintDab({tool:'clump',target:75})
  await paintDab(gradient)
  const view=await call(list)
  assert.equal(history.length,2)
  assert.equal(view.strokes[0].target,75)
  assert.deepEqual(view.strokes[1],{index:1,region:'beard',radiusMm:4,strength:100,softness:65,points:1,...gradient})
  const saved=JSON.parse(JSON.stringify(ctx.s.look.faceGroom))
  ctx.s.look.faceGroom=normalizeFaceGroom(saved)
  assert.deepEqual(ctx.s.look.faceGroom,saved)
  assert.equal(sample().clump,.75)
  assert.deepEqual(sample().dye,[1,0,0,0,0,1,1])
  assert.equal(sample().density,1)
  assert.equal(createGroomSampler(ctx.s.look,'fuzz')(point).dye,undefined)
  assert.equal(createGroomSampler(ctx.s.look,'beard')([.03,-.005,-.05]).clump,0)
  const reopened=await call(list)
  assert.deepEqual(reopened.strokes,view.strokes)
  await call(clear,{expected:reopened.revision,region:'beard',index:1})
  assert.equal(sample().dye,undefined)
  assert.equal(sample().clump,.75)
  await paintDab({tool:'dye',dyeColor:'#00ff00',strength:50})
  assert.equal((await call(list)).strokes.at(-1).tipColor,'#00ff00')
  assert.deepEqual(sample().dye,[0,.5,0,0,.5,0,.5])
  await paintDab({tool:'clump',target:0})
  assert.equal(sample().clump,0)
  assert.equal(sample().dye[6],.5)
})

test('a different seed invalidates prior reads and a different mesh protects saved grooming',async t=>{
  const {ctx,call,capture,history}=editor(t)
  ctx.body.triangles=new Uint32Array([0,1,2])
  bindGroom(ctx.s.look,ctx.body)
  const view=await call(list),first=await capture()
  ctx.s.look.fiberSeed++
  await assert.rejects(call(paint,{...dab,faceBrush:first}),/stale/)
  await assert.rejects(call(clear,{region:'beard',expected:view.revision}),/changed/)
  await call(paint,{...dab,faceBrush:await capture()})
  ctx.body.triangles=new Uint32Array([0,2,1])
  const saved=await call(list)
  await assert.rejects(call(paint,{...dab,faceBrush:await capture()}),/Rebind/)
  await assert.rejects(call(clear,{region:'beard',expected:saved.revision}),/Rebind/)
  assert.equal(history.length,1)
  assert.deepEqual(await call(list),saved)
})
