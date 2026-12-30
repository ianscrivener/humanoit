import test from 'node:test'
import assert from 'node:assert/strict'
import {commands} from '../../src/automation/files-protocol.js'
import {run} from '../../src/automation/files.js'
import {CommandError} from '../../src/automation/errors.js'
import {projectStore} from '../../src/app/project-catalog.js'

const accepts=(tool,args)=>commands['humanoit_'+tool].inputSchema.safeParse(args).success
test('project tools only accept workspace filenames and supported GLB options',()=>{
  for(const bad of ['.hidden','../outside','a/b','a\\b','/private','CON',' spaced','a\0b','a:b','a?b','']){
    assert(!accepts('open_project',{name:bad+'.humanoit'}))
    assert(!accepts('save_project',{name:bad}))
    assert(!accepts('save_project',{expectedFile:bad+'.humanoit'}))
    assert(!accepts('export',{name:bad,preset:'game'}))
  }
  for(const ext of ['humanoit','forma','ultrahuman'])assert(accepts('open_project',{name:'Arpi 01.'+ext}))
  assert(!accepts('open_project',{name:'metadata.json'}))
  assert(accepts('save_project',{name:'Arpi 02'}))
  assert(accepts('save_project',{}))
  assert(accepts('save_project',{expectedFile:'Working.humanoit'}))
  assert(!accepts('save_project',{name:'copy.humanoit'}))
  assert(!accepts('export',{preset:'game',acceptTerms:true}))
  assert(!accepts('export',{preset:'game',textureSize:999}))
  for(const boneNames of ['plain','mixamo','godot','ue5'])assert(accepts('export',{preset:'game',boneNames}))
  assert(!accepts('export',{preset:'game',boneNames:'unity'}))
  assert(!accepts('export',{preset:'rigged',boneNames:'mixamo'}))
  for(const preset of ['rigged','animation','game'])assert(accepts('export',{preset,textureSize:512}))
  for(const preset of ['rigged','animation','game'])for(const textures of ['embedded','none'])
    assert(accepts('export',{preset,textures}))
  assert(!accepts('export',{preset:'game',textures:'small'}))
  assert(!accepts('export',{preset:'game',textures:'none',textureSize:512}))
  assert(accepts('export',{preset:'game',textures:'embedded',textureSize:512}))
  const {outputSchema}=commands.humanoit_export
  for(const hair of ['strands','shell','none'])for(const cards of ['omit','solid']){
    const options={preset:'game',hair,cards,textures:'none'}
    assert(accepts('export',options))
    assert(outputSchema.safeParse({...options,file:'a.glb',bytes:9}).success)
  }
  for(const preset of ['animation','rigged']){
    assert(!accepts('export',{preset,hair:'shell'}))
    assert(!accepts('export',{preset,cards:'solid'}))
  }
  assert(!accepts('export',{preset:'game',cards:'shell'}))
  assert(!accepts('export',{preset:'game',hair:'solid'}))
  assert(outputSchema.safeParse({file:'a.glb',bytes:9,preset:'game',textures:'none'}).success)
  assert(outputSchema.safeParse({file:'a.glb',bytes:9,preset:'game',textureSize:512}).success)
})
test('project commands route only through the active editor and suppress unrelated metadata',async t=>{
  const options={signal:new AbortController().signal,progress:()=>{}}
  const ctx={origin:{},s:{engine:'epic'},files:{
    async open({file},signal){assert.equal(signal,options.signal);ctx.origin={file,version:'hash'};return true},
    async saveProject(name,signal){assert.equal(signal,options.signal);if(name)ctx.origin.file=name+'.humanoit'}
  }}
  t.mock.method(projectStore,'list',async()=>Array.from({length:101},(_,i)=>({file:'P'+(100+i)+'.humanoit',version:'private'})))
  const call=(tool,args={})=>run(ctx,'humanoit_'+tool,args,options)
  await assert.rejects(call('save_project'),/new name/)
  await assert.rejects(call('export',{preset:'animation'}),/Build/)
  assert.deepEqual(await call('open_project',{name:'P100.humanoit'}),{file:'P100.humanoit'})
  const save=t.mock.method(ctx.files,'saveProject')
  await assert.rejects(call('save_project',{expectedFile:'Other.humanoit'}),/Nothing was saved/)
  assert.equal(save.mock.callCount(),0)
  assert.deepEqual(await call('save_project',{expectedFile:'P100.humanoit'}),{file:'P100.humanoit'})
  assert.equal(save.mock.callCount(),1)
  assert.deepEqual(await call('save_project'),{file:'P100.humanoit'})
  const list=await call('list_projects')
  assert.equal(list.nextOffset,100)
  assert.equal(list.files.length,100)
  assert.deepEqual(await call('list_projects',{offset:100}),{files:['P200.humanoit'],current:'P100.humanoit',nextOffset:null})
  assert.deepEqual(await call('save_project',{name:'New'}),{file:'New.humanoit'})
  ctx.origin.folderId='other'
  await assert.rejects(call('save_project'),/new name/)
  options.signal=AbortSignal.abort()
  await assert.rejects(call('open_project',{name:'P100.humanoit'}),{name:'AbortError'})
})

function termsBrowser(t){
  const prompts=[],storage=new Map()
  const document={body:{append(){}},createElement(tag){
    assert.equal(tag,'dialog')
    return {setAttribute(){},remove(){},showModal(){prompts.push(this)},
      finish(num){this.returnValue=num;this.onclose()}}
  }}
  for(const [key,value] of Object.entries({document,sessionStorage:{
    getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)
  }})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{configurable:true,value})
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key])
  }
  return {prompts,storage}
}

test('MCP exports a fitted native character in a fresh session without recording consent',async t=>{
  const {prompts,storage}=termsBrowser(t)
  const options={signal:new AbortController().signal,progress:()=>{}}
  const exported={file:'test.glb',bytes:48,preset:'rigged'}
  const ctx={origin:{folderId:'f'},s:{engine:'epic'},runtime:{root:{fittedControls:true}},
    async task(){return exported}}
  assert.deepEqual(await run(ctx,'humanoit_export',{preset:'rigged',name:'test'},options),exported)
  assert.equal(prompts.length,0)
  assert.equal(storage.size,0)
})

test('MCP export reports pending character terms at once and shows the dialog',async t=>{
  const {prompts}=termsBrowser(t)
  const options={signal:new AbortController().signal,progress:()=>{}}
  let started=false
  const ctx={origin:{folderId:'f'},s:{engine:'epic'},async task(label,fn){started=true;return fn()}}
  await assert.rejects(Promise.race([
    run(ctx,'humanoit_export',{preset:'rigged',name:'test'},options),
    new Promise((_,reject)=>setTimeout(()=>reject(Error('export waited for terms dialog')),2000))
  ]),error=>error instanceof CommandError&&error.message==='Accept the Character package terms in the editor, then retry.')
  assert.equal(started,false)
  assert.equal(prompts.length,1)
  assert.match(prompts[0].innerHTML,/Character package terms/)
  prompts[0].finish('cancel')
})

test('MCP export reports pending portrait hair terms at once and shows the dialog',async t=>{
  const {prompts}=termsBrowser(t)
  const options={signal:new AbortController().signal,progress:()=>{}}
  const ctx={origin:{folderId:'f'},s:{engine:'momentum',look:{hair:'studio',groom:{cut:'custom',strandOnly:true}}},
    stage:{figure:{studio:{root:{visible:true},asset:{strandOnly:true}}}},
    task(){assert.fail('export started before terms were accepted')}}
  await assert.rejects(run(ctx,'humanoit_export',{preset:'rigged',name:'test'},options),
    error=>error instanceof CommandError&&error.message==='Accept the Portrait hair terms in the editor, then retry.')
  assert.equal(prompts.length,1)
  assert.match(prompts[0].innerHTML,/Portrait hair terms/)
})

test('accepted export terms skip the prompt and continue the MCP export',async t=>{
  const {prompts,storage}=termsBrowser(t)
  storage.set('humanoit.export.character.2026-12-10','accepted')
  const options={signal:new AbortController().signal,progress:()=>{}}
  let started=0
  const ctx={origin:{folderId:'f'},s:{engine:'epic'},async task(){started++;return undefined}}
  await assert.rejects(run(ctx,'humanoit_export',{preset:'rigged',name:'test'},options),
    error=>error instanceof CommandError&&error.message==='Could not export the GLB. Check editor warnings.')
  assert.equal(started,1)
  assert.equal(prompts.length,0)
})
