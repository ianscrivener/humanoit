import test from 'node:test'
import assert from 'node:assert/strict'
import {strToU8,strFromU8,unzipSync} from 'fflate'
import {registerHooks} from 'node:module'

Object.defineProperty(globalThis,'localStorage',{value:{getItem:()=>null}})
registerHooks({load(url,context,next){
  if(url.endsWith('/app/runtime.js'))return {format:'module',shortCircuit:true,source:'export const engineFor=async()=>({}),openPreset=null'}
  if(url.endsWith('.css'))return {format:'module',shortCircuit:true,source:''}
  if(url.endsWith('/posing/solver-data.js'))return {format:'module',shortCircuit:true,
    source:'export const drivers=[],twists={},count=0,rows=[],columns=[],basis=[],packed=null,predictor=null'}
  if(url.endsWith('/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default {}'}
  return next(url,context)
}})

const {bundle,readProject,normalizeProject,checkedRecipe,listFaces}=await import('../../src/app/storage.js')
const {faceDocument,parseFace,readFaceFile}=await import('../../src/precision/document.js')

const targets={height:182,'i:face_003':1.5}
const other={version:3,engine:'example',preset:'neutral',targets}
const head={hasIdentity:key=>key==='neutral',neutral(){}}

// Frozen decisions from 2337082, with no native preset library. Only the
// header and target filter matter for these synthetic documents.
async function oldProject(doc){
  const source=JSON.parse(strFromU8(unzipSync(await bundle(doc))['project.json']))
  const engine=source.engine==='momentum'?'momentum':'epic'
  const key=engine==='epic'&&source.version===3&&source.preset==='petite'?'asian':source.preset||'neutral'
  const presets=engine==='epic'?['asian','anime','evan']:[]
  if(key!=='neutral'&&!presets.includes(key))throw Error('This project references an unavailable preset')
  const s={engine,targets:source.targets}
  if(engine==='epic'){
    for(const [k,v] of Object.entries(s.targets))if(!/^([0-9]|[12][0-9])$/.test(k)||[5,22].includes(+k)||!Number.isFinite(v)||Math.abs(v)>1000)delete s.targets[k]
  }
  return s
}
function oldFace(obj){
  if(obj?.version!==1||!head.hasIdentity(obj.head?.preset)||typeof obj.name!=='string'||obj.name.length>120)throw Error('Choose a compatible Humanoit face file')
}

test('old readers lose named targets even at project version 4 and accept neutral faces',async()=>{
  for(const version of [3,4])assert.deepEqual(await oldProject({...other,version}),{engine:'epic',targets:{}})
  await assert.rejects(oldProject({...other,preset:'example-neutral'}),/unavailable preset/)
  const face={...faceDocument(),engine:other.engine}
  oldFace(face)
  assert.throws(()=>oldFace({...face,version:2}),/compatible/)
})

test('legacy projects, explicit engine IDs and untagged faces stay readable',async()=>{
  const legacy={preset:'neutral',targets:{17:32}}
  for(const doc of [legacy,{...legacy,engine:'epic'},{...legacy,engine:'momentum'}]){
    const s=await readProject(await bundle(doc))
    assert.equal(s.engine,doc.engine??'epic')
    assert.deepEqual(s.targets,legacy.targets)
  }
  assert.equal(parseFace(faceDocument(),head).head.preset,'neutral')
})

test('reject foreign projects before reading attachments or extracting a face',async()=>{
  for(const bytes of [await bundle(other),strToU8(JSON.stringify(other))]){
    const original=bytes.slice()
    for(const options of [{},{faceOnly:true}])await assert.rejects(readProject(bytes,null,options),/example/)
    assert.deepEqual(bytes,original)
  }
  await assert.rejects(readProject(await bundle(other),null,{referencesOnly:true}),/example/)
  await assert.rejects(readProject(strToU8(JSON.stringify({...other,attachments:{body:{}}}))),/example/)
  for(const engine of [null,'',false,['epic'],'constructor','__proto__',{}])
    assert.throws(()=>normalizeProject({...other,engine}),/engine/i)
})

test('neutral face files, saved recipes and embedded presets check their own engine',async()=>{
  const {faceRecipe}=await import('../../src/content/character-library.js')
  const face={...faceDocument(),engine:other.engine}
  const item={id:'test',version:1}
  const bytesInPackage=strToU8(JSON.stringify({...face,...item,format:'humanoit-face-1'}))
  assert.throws(()=>faceRecipe(item,bytesInPackage),/example/)
  assert.throws(()=>parseFace(face,head),/example/)
  await assert.rejects(readFaceFile(new Blob([JSON.stringify(face)])),/example/)
  assert.throws(()=>checkedRecipe(face),/example/)
  const row={...face,lighting:{},thumb:'data:image/jpeg;base64,AA==',id:crypto.randomUUID()}
  const bytes=await bundle({preset:'neutral',faceLibrary:[row]})
  await assert.rejects(readProject(bytes),/example/)

  const local={...row,engine:'epic',id:crypto.randomUUID()}
  globalThis.IDBKeyRange={bound(){}}
  globalThis.indexedDB={open(){
    const request={result:{transaction(){
      const tx={objectStore:()=>({getAll:()=>({result:[row,local]})})}
      queueMicrotask(()=>tx.oncomplete())
      return tx
    }}}
    queueMicrotask(()=>request.onsuccess())
    return request
  }}
  assert.deepEqual((await listFaces()).map(face=>face.id),[local.id])
})

test('opening a recent file, switching tabs and MCP leave the workspace intact on rejection',async t=>{
  const {projectWorkspace}=await import('../../src/app/projects.js')
  const {projectStore}=await import('../../src/app/project-catalog.js')
  const {run}=await import('../../src/automation/files.js')
  const bytes=await bundle(other),original=bytes.slice()
  const file='Other.humanoit'
  t.mock.method(projectStore,'read',async()=>({bytes}))
  const current={s:{engine:'epic',name:'Working',targets:{}},origin:{file:'Working.humanoit'},undo:[1],redo:[2]}
  const signal=new AbortController().signal
  const ctx={...structuredClone(current),async task(_,fn,assistantSignal){
    try{return await fn()}catch(error){
      if(assistantSignal===signal)throw error
      this.warning=error.message
    }
  }}
  globalThis.window={addEventListener(){}}
  ctx.files=projectWorkspace(ctx)
  const tabs=ctx.files.projects()
  await ctx.files.open({file})
  assert.match(ctx.warning,/example/)
  await assert.rejects(ctx.files.activate({state:other}),/example/)
  await assert.rejects(run(ctx,'humanoit_open_project',{name:file},{signal,progress(){}}),/example/)
  assert.deepEqual(ctx.files.projects(),tabs)
  for(const key of Object.keys(current))assert.deepEqual(ctx[key],current[key])
  assert.deepEqual(bytes,original)
})
