import {test} from 'node:test'
import assert from 'node:assert/strict'
import {zipSync,strToU8} from 'fflate'
import {runEditorCommand} from '../../src/automation/editor.js'
import {commands,permission} from '../../src/automation/protocol.js'
import {projectStore} from '../../src/app/project-catalog.js'
import {settings,preset,style,stride,validateGroom} from '../../src/hair-studio/curves.js'

function fixture(t){
  const studio={root:{visible:true}}
  const ctx={
    s:{engine:'epic',attachments:{},look:{hair:'none',hairColor:'#282520',head:'none'}},
    stage:{figure:{studio}},history:[],
    task:(_,fn)=>fn(),snapshot:()=>structuredClone(ctx.s),
    replace(next){ctx.history.push(ctx.s);ctx.s=next;return true},
    edit(fn,phase){assert.equal(phase,'commit');ctx.history.push(ctx.snapshot());fn(ctx.s)}
  }
  const original=globalThis.document
  globalThis.document={querySelector:()=>null}
  t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document})
  t.mock.method(projectStore,'listHairstyles',async()=>[])
  t.mock.method(globalThis,'fetch',async()=>Response.json({installed:false}))
  const call=(name,args={},options={})=>runEditorCommand(ctx,'control','humanoit_'+name,args,{files:true,...options})
  return {ctx,studio,call,list:()=>call('list_hairstyles')}
}

test('hair requires control and files, accepts only bounded brush and setting values',t=>{
  const {ctx,call}=fixture(t)
  for(const name of ['list_hairstyles','apply_hairstyle','groom_hair'])
    assert.equal(permission('humanoit_'+name),'files')
  assert.throws(()=>runEditorCommand(ctx,'inspect','humanoit_list_hairstyles',{}),/Inspect only/)
  assert.throws(()=>call('list_hairstyles',{},{files:false}),/allow project files/)
  const expected=crypto.randomUUID()
  const schema=commands.humanoit_groom_hair.inputSchema
  for(const args of [
    {},{changes:{}},{changes:{volume:101}},{changes:{density:0}},{changes:{density:3.1}},
    {zone:'fringe',changes:{strandDetail:true}},{changes:{fit:{follow:true}}},
    {comb:{t:.4,deltaMm:[0,0,90]}},{comb:{t:.4,deltaMm:[0,0,0]}}
  ])assert.equal(schema.safeParse({expected,...args}).success,false)
})

test('procedural hair and zone strokes use editable settings on the current head',async t=>{
  const {ctx,list,call,studio}=fixture(t)
  const {styles,current}=await list()
  assert.equal(current.cut,'none')
  const id=styles.find(item=>item.name==='Bob').id
  const applied=await call('apply_hairstyle',{expected:current.revision,id})
  assert.equal(applied.cut,'bob')
  assert.equal(applied.settings.length,100)
  const base=studio.base=preset('bob')
  const roots=new Float32Array(base.src.length/stride*3)
  for(let i=0;i<base.src.length/stride;i++)roots.set(base.src.subarray(i*stride,i*stride+3),i*3)
  const previous=studio.styled=style(base,ctx.s.look.groom,roots)
  const groomed=await call('groom_hair',{expected:applied.revision,zone:'sides',
    changes:{length:110},comb:{side:'left',t:.65,deltaMm:[7,0,0]}})
  assert.equal(groomed.zones.sides.length,110)
  assert.equal(groomed.settings.length,100)
  const groom=ctx.s.look.groom,stroke=groom.edits[0]
  assert.ok(stroke.hits.length)
  assert.ok(stroke.hits.every(([i])=>previous.zones[i]===2&&base.src[i*stride+15]<0))
  assert.equal(stroke.op,'Comb')
  assert.deepEqual(stroke.delta,[.007,0,0])
  validateGroom(groom,false)
  const after=style(base,groom,roots)
  assert.notDeepEqual(after.out,previous.out)
  for(let i=0;i<roots.length/3;i++)assert.deepEqual(after.out.slice(i*stride,i*stride+3),previous.out.slice(i*stride,i*stride+3))
  const detailed=await call('groom_hair',{expected:groomed.revision,changes:{strandDetail:true,rootColor:'#662200',rootLength:4}})
  assert.equal(detailed.settings.rootColor,'#662200')
  await assert.rejects(call('groom_hair',{expected:groomed.revision,changes:{length:130}}),/changed/)
  const removed=await call('apply_hairstyle',{expected:detailed.revision,id:'none'})
  assert.equal(removed.settings,null)
  assert.equal(ctx.history.length,4)
  assert.equal(ctx.history.at(-1).look.groom.rootColor,'#662200')
})

test('workspace imports validate actual archive bytes and reject stale version or user edits',async t=>{
  const {ctx,list,call}=fixture(t)
  const bytes=zipSync({'style.json':strToU8(JSON.stringify({version:1,color:'#564433',groom:settings('silk')}))})
  const row={file:'Test.hair',version:'one',size:bytes.length}
  projectStore.listHairstyles.mock.mockImplementation(async()=>[row,{...row,file:'../private.hair'}])
  const read=t.mock.method(projectStore,'readHairstyle',async requested=>{assert.equal(requested,row);return bytes})
  const {current,styles}=await list()
  const files=styles.filter(s=>s.source==='workspace')
  assert.equal(files.length,1)
  assert.equal(files[0].name,'Test')
  assert.equal(read.mock.callCount(),0)
  const apply=()=>call('apply_hairstyle',{expected:current.revision,id:files[0].id})
  row.version='two'
  await assert.rejects(apply(),/unavailable or changed/)
  assert.equal(read.mock.callCount(),0)
  row.version='one'
  read.mock.mockImplementationOnce(async()=>new Uint8Array([80,75]))
  await assert.rejects(apply(),/Could not read/)
  assert.equal(ctx.history.length,0)
  const loaded=await apply()
  assert.equal(loaded.cut,'silk')
  assert.equal(loaded.color,'#564433')
  assert.equal(ctx.s.look.groom.libraryId,'folder:local:Test.hair')
  read.mock.mockImplementationOnce(async()=>{ctx.s.look.hairColor='#ee3344';return bytes})
  await assert.rejects(call('apply_hairstyle',{expected:loaded.revision,id:files[0].id}),/Hair changed/)
  assert.equal(ctx.history.length,1)
  assert.equal(ctx.s.look.hairColor,'#ee3344')
})

test('strand-only length trims remain reversible and stop below the shortest root',async t=>{
  const {ctx,studio,list,call}=fixture(t)
  const {fitDefaults}=await import('../../src/hair-studio/import.js')
  ctx.s.look.hair='studio'
  ctx.s.look.groom={...settings('custom'),fit:fitDefaults,strandOnly:true,pending:false}
  ctx.s.attachments.groom={id:'synthetic'}
  const fibers=new Float32Array(stride)
  for(let i=1;i<stride;i+=3)fibers[i]=i===1?1.5:1.25
  studio.asset={strandOnly:true,fibers}
  const {current}=await list()
  assert.equal(current.researchOnly,true)
  assert.deepEqual(current.trim,{mm:0,maxMm:249})
  await assert.rejects(call('groom_hair',{expected:current.revision,trimMm:250}),/exceeds/)
  assert.equal(ctx.history.length,0)
  const short=await call('groom_hair',{expected:current.revision,trimMm:15})
  assert.equal(short.trim.mm,15)
  assert.equal(ctx.s.look.groom.endHeight,1265)
  const restored=await call('groom_hair',{expected:short.revision,trimMm:0})
  assert.equal(restored.trim.mm,0)
  assert.equal(ctx.s.look.groom.endHeight,undefined)
})

test('cancelling access mid-read leaves the mounted character untouched',async t=>{
  const {ctx,list,call}=fixture(t)
  const abort=new AbortController()
  projectStore.listHairstyles.mock.mockImplementation(async()=>[{file:'Synthetic.hair',version:'v1'}])
  const {current,styles}=await list()
  const id=styles.find(style=>style.source==='workspace').id
  t.mock.method(projectStore,'readHairstyle',async()=>{
    abort.abort()
    return zipSync({'style.json':strToU8(JSON.stringify({version:1,color:'#333333',groom:settings('bob')}))})
  })
  await assert.rejects(call('apply_hairstyle',{id,expected:current.revision},{signal:abort.signal}))
  assert.equal(ctx.history.length,0)
  assert.equal(ctx.s.look.hair,'none')
})

test('layered lob uses fresh procedural guides without carrying research strands into the new cut',async t=>{
  const {ctx,list,call,studio}=fixture(t)
  ctx.s.look.hair='studio'
  ctx.s.look.groom={...settings('custom'),strandOnly:true,pending:false}
  ctx.s.attachments.groom={id:'synthetic'}
  studio.asset={strandOnly:true}
  const {current,styles}=await list()
  assert.equal(current.researchOnly,true)
  const {id}=styles.find(s=>s.id==='preset:lob')
  const next=await call('apply_hairstyle',{id,expected:current.revision})
  assert.equal(next.researchOnly,false)
  assert.equal(next.cut,'lob')
  assert.equal(ctx.s.attachments.groom,undefined)
  assert.equal(ctx.history[0].attachments.groom.id,'synthetic')
  const {src}=preset('lob')
  assert.ok(src.every(Number.isFinite))
  assert.notDeepEqual(src,preset('bob').src)
  assert.deepEqual(src,preset('lob').src)
})
