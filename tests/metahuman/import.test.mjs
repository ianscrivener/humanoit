import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {prepareMetaHumanProject,importMetaHuman} from '../../src/app/metahuman-import.js'
import {limits} from '../../src/metahuman/package.js'
import {createReader} from '../../src/metahuman/worker.js'
import {buildMetaHumanProject} from '../../src/metahuman/project.js'
import {noBodyColour} from '../../src/metahuman/read.js'
import {vertices,bones} from '../../src/state/binary.js'
import {character,manifest,body5,face,png} from './fixture.mjs'

// The character runtime, the store, the map layout and the browser are not here.
// These stand in for them.
const runtime={base:new Float32Array(3*vertices),basis:new Float32Array(0),basisIds:new Uint16Array(0),
  basisOffsets:new Uint32Array(vertices+1),rawNames:['a'],jointRotation:new Float32Array(4*bones),
  head:{reliefCount:4},native:{archiveRaw:()=>new Float32Array(429)},
  fitter:{fitter:{fromRaw:()=>new Float64Array(288)}}}
const bodyState=changes=>({version:15,gui:new Float32Array(580),targets:[],v:new Float32Array(3*vertices),
  j:new Float32Array(3*bones),seam:new Float32Array(),positions:new Float32Array(3*vertices),joints:new Float32Array(3*bones),
  axes:new Float32Array(9*bones),delta:1,floor:false,locks:[],faceBlend:1,faceState:null,scale:1,evaluatePose:false,type:18,...changes})
const tools={
  project:()=>({name:'Untitled',attachments:{},head:{},look:{shade:'clay'},targets:{},solved:null,bodyDelta:1,pose:'relaxed'}),
  encodeBody:(b,frame,{delta,type})=>bodyState({delta,type}),
  residuals:()=>({v:new Float32Array(3*vertices),j:new Float32Array(3*bones),seam:new Float32Array()}),
  savedTargets:()=>({})
}
const plain=records=>records.forEach(record=>{if(record)record.method=0})
const good=()=>character({records:plain,states:{body:body5(),face:face(1)},
  synthesized:{Basecolor:png(32,32),Normal:png(32,32),Body_Basecolor:png(32,32)}})
const file=(bytes,name='Hero.mhpkg')=>new File([bytes],name)

// A Worker which runs the reader on this thread.
function worker(options){
  const w={terminated:false,terminate(){w.terminated=true}}
  const handle=createReader((message,transfer)=>{
    const data=structuredClone(message,{transfer:transfer??[]})
    setImmediate(()=>{if(!w.terminated)w.onmessage({data})})
  },options)
  w.postMessage=(message,transfer)=>{
    const data=message.file?message:structuredClone(message,{transfer:transfer??[]})
    setImmediate(()=>handle(data))
  }
  return w
}
const native={body:async()=>({...runtime,nativeOnly:true})}
// Saves every map again, as the real move does. after is called with the number
// of the map which was just saved.
const move=(after=()=>{})=>async(body,state,read,save)=>{
  const updates={}
  let n=0
  for(const [slot,item] of Object.entries(state.attachments))if(slot.startsWith('map')){
    assert.ok((await read(item.id)).length,slot)
    updates[slot]=await save(new Uint8Array([n+1]),item.name,{width:512,height:512,chart:'petite-v1'})
    after(++n)
  }
  Object.assign(state.attachments,updates)
}
function setup(changes={}){
  const log=[],workers=[],stored=new Map()
  const deps={
    createWorker:()=>{const w=worker();workers.push(w);return w},
    body:async()=>{log.push('body');return runtime},
    build:(read,options)=>buildMetaHumanProject(read,{...options,tools}),
    save:async(bytes,name,meta)=>{
      const id=String(stored.size+1)
      stored.set(id,meta)
      return {id,name,...meta}
    },
    prepareMigration:async(...args)=>{log.push(['layout',args.length,args[1],args[2]])},
    migrate:async(...args)=>{
      log.push('migrate')
      return move()(...args)
    },
    ...changes
  }
  const kinds=()=>Array.from(stored.values(),meta=>meta.format??meta.chart??'source')
  return {deps,log,stored,workers,kinds}
}
const ids=state=>Object.values(state.attachments).map(item=>item.id)
const rows=(report,part)=>report.rows.filter(row=>row.part===part)

function assertNoMaps({state,report},reason){
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face'])
  assert.equal(state.look.textureOverrides,false)
  assert.ok(!('mapFaceDetail' in state.look)&&!('textureDirectX' in state.look))
  for(const part of ['Basecolor','Normal'])
    assert.deepEqual(rows(report,part).map(row=>[row.use,row.reason]),[['not-applied',reason]],part)
  // A row which was not applied anyway keeps its own reason.
  assert.equal(rows(report,'Body_Basecolor')[0].reason,noBodyColour)
}

test('a package becomes a project, and its maps are saved as they are',async()=>{
  const {deps,log,workers,stored}=setup(),progress=[]
  const {state,report}=await prepareMetaHumanProject(file(good()),{deps,onProgress:n=>progress.push(n)})
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face','mapFaceBaseColor','mapFaceNormal'])
  assert.deepEqual(ids(state).sort(),[...stored.keys()])
  assert.equal(state.name,'Hero')
  assert.equal(rows(report,'face state')[0].use,'applied')
  assert.deepEqual(log,['body'])
  assert.deepEqual(progress,[0])
  assert.ok(workers[0].terminated)
})

test('a native body gets the layout first and only moved maps are stored',async()=>{
  const {deps,log,stored,kinds}=setup(native)
  const body=deps.body,steps=[],migrate=deps.migrate,options=[]
  deps.body=async()=>{log.push('body');return body()}
  deps.migrate=async(...args)=>{options.push(args[4]);return migrate(...args)}
  const {state}=await prepareMetaHumanProject(file(good()),{deps,onLayout:()=>steps.push(log.length)})
  assert.deepEqual(log,['body',['layout',3,{},true],'migrate'])
  // The window is told before the layout is asked for.
  assert.deepEqual(steps,[1])
  // Skin colour gets painted gutters and every map keeps its detail.
  assert.deepEqual(options,[{fill:true,least:4096}])
  assert.deepEqual(kinds(),['creator-body','creator-face','petite-v1','petite-v1'])
  assert.ok(ids(state).every(id=>stored.has(id)&&!id.startsWith('held:')))
  assert.equal(state.look.textureOverrides,true)
})

test('a native body without maps asks for no layout',async()=>{
  const {deps,log}=setup(native)
  await prepareMetaHumanProject(file(character({records:plain,states:{body:body5(),face:face(1)}})),{deps})
  assert.deepEqual(log,[])
})

test('a declined layout and a failed move open without maps',async()=>{
  const declined=async()=>{throw new DOMException('Project conversion cancelled.','AbortError')}
  const first=setup({...native,prepareMigration:declined})
  assertNoMaps(await prepareMetaHumanProject(file(good()),{deps:first.deps}),'The map layout was not loaded.')
  assert.ok(!first.log.includes('migrate'))
  assert.deepEqual(first.kinds(),['creator-body','creator-face'])
  const second=setup({...native,migrate:move(()=>{throw Error('no memory')})})
  assertNoMaps(await prepareMetaHumanProject(file(good()),{deps:second.deps}),'The map could not be converted.')
  assert.deepEqual(second.kinds(),['creator-body','creator-face','petite-v1'])
})

test('a dropped map keeps no note and no claim that another version is used',async()=>{
  const {deps}=setup({...native,prepareMigration:async()=>{throw Error('declined')}})
  const build=deps.build
  // As for a named texture: its row has a note, and the generated one is replaced.
  deps.build=async(...args)=>{
    const out=await build(...args)
    const [row]=rows(out.report,'Basecolor')
    row.deviation='texture settings not applied: LODBias'
    out.report.rows.push({...row,use:'replaced',reason:'Another version is used.'})
    return out
  }
  const {report}=await prepareMetaHumanProject(file(good()),{deps})
  const reason='The map layout was not loaded.'
  assert.deepEqual(rows(report,'Basecolor').map(row=>[row.use,row.reason,row.deviation]),
    [['not-applied',reason,undefined],['not-applied',reason,undefined]])
})

for(const stage of ['start','reading','body','save','layout','declined','migrate'])test('cancel at '+stage+' stops the import',async()=>{
  const control=new AbortController(),stop=()=>control.abort()
  const {deps,workers,kinds,log}=setup(native)
  if(stage==='body')deps.body=async()=>{stop();return runtime}
  if(stage==='save'){
    const save=deps.save
    deps.save=async(...args)=>{stop();return save(...args)}
  }
  if(stage==='layout')deps.prepareMigration=async()=>stop()
  if(stage==='declined')deps.prepareMigration=async()=>{stop();throw new DOMException('late','AbortError')}
  if(stage==='migrate')deps.migrate=move(stop)
  if(stage==='start')stop()
  const onProgress=stage==='reading'?stop:undefined
  await assert.rejects(prepareMetaHumanProject(file(good()),{onProgress,signal:control.signal,deps}),{name:'AbortError'})
  assert.ok(workers.every(w=>w.terminated))
  assert.ok(!log.includes('migrate'))
  const stored={save:['creator-body'],layout:['creator-body','creator-face'],declined:['creator-body','creator-face'],
    migrate:['creator-body','creator-face','petite-v1']}
  assert.deepEqual(kinds(),stored[stage]??[])
})

test('a package which cannot be assembled never loads the character',async()=>{
  const {deps,log,stored}=setup()
  await assert.rejects(prepareMetaHumanProject(file(character({records:plain,states:{face:face(1)}})),{deps}),
    /Cannot import this character/)
  assert.deepEqual(log,[])
  assert.equal(stored.size,0)
})

test('a crashed Worker is reported',async()=>{
  const crashed={createWorker:()=>{
    const w={terminate(){},postMessage(){setImmediate(()=>w.onerror({}))}}
    return w
  }}
  await assert.rejects(prepareMetaHumanProject(file(good()),{deps:crashed}),/Close other projects/)
})

// Just enough of a document for the dialogs.
function element(tag){
  const listeners={}
  const el={tag,children:[],attributes:{},style:{},className:'',disabled:false,
    append(...kids){el.children.push(...kids)},appendChild(kid){el.children.push(kid)},
    setAttribute(key,value){el.attributes[key]=value},
    addEventListener(type,fn){(listeners[type]??=[]).push(fn)},
    emit(type){
      const event={prevented:false,preventDefault(){event.prevented=true}}
      for(const fn of listeners[type]??[])fn(event)
      return event
    },
    click(){el.oncancel?.()},
    set textContent(value){el.children=[String(value)]},
    get textContent(){return el.children.map(kid=>typeof kid==='string'?kid:kid.textContent).join('')}
  }
  return el
}
const inputs=[]
globalThis.document={createElementNS:(ns,tag)=>element(tag),createElement:tag=>{
  const el=element(tag)
  if(tag==='input')inputs.push(el)
  return el
}}
const find=(el,tag)=>[el,...el.children.filter(kid=>typeof kid!=='string').flatMap(kid=>find(kid,tag))]
  .filter(kid=>kid.tag===tag)
const press=(dialog,label)=>find(dialog.main,'button').find(item=>item.textContent===label)
function editor(){
  const dialogs=[],messages=[],replaced=[],errors=[]
  const ctx={s:{name:'Old'},loading:false,
    notify:message=>messages.push(message),drawer:()=>{},
    // Like the editor, a task reports its error and resolves.
    task:async(label,fn)=>{
      ctx.loading=true
      try{return await fn()}catch(e){errors.push(e.message)}
      finally{ctx.loading=false}
    },
    replace:async(state,options)=>{replaced.push([state,options]);ctx.s=state;return true}}
  const modal=(title,options={})=>{
    const dialog=element('dialog'),main=element('div'),x=element('button')
    dialog.open=true
    dialog.querySelector=()=>x
    const entry={title,dialog,main,x,close:()=>{options.onDismiss?.();dialog.open=false}}
    dialogs.push(entry)
    return {dialog,main,close:entry.close}
  }
  return {ctx,modal,dialogs,messages,replaced,errors}
}
const titles=dialogs=>dialogs.map(d=>[d.title,d.dialog.open])

test('the import opens a new project and says what was not carried over',async()=>{
  const {ctx,modal,dialogs,messages,replaced}=editor()
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{deps:setup().deps}),true)
  assert.deepEqual(replaced[0][1],{newProject:true,tab:'Body',sub:'Params'})
  assert.equal(ctx.s.name,'Hero')
  assert.deepEqual(messages,[])
  assert.deepEqual(titles(dialogs),[['Import MetaHuman',false],['MetaHuman imported',true]])
  assert.ok(dialogs[0].x.disabled)
  assert.equal(ctx.importingMetaHuman,false)
  const text=dialogs[1].main.textContent
  assert.match(text,/Mouth and skin materials, hair, brows and lashes are not part of this import/)
  assert.match(text,/Carried over.*Face color map/)
  assert.match(text,/Not carried over/)
  assert.ok(text.includes(noBodyColour))
  // An absent part is not listed.
  assert.doesNotMatch(text,/Body normal map|Mustache/)
})

test('a declined replacement closes without a summary, a failed one is shown',async()=>{
  const declined=editor()
  declined.ctx.replace=async()=>false
  assert.equal(await importMetaHuman(declined.ctx,declined.modal,file(good()),{deps:setup().deps}),false)
  assert.deepEqual(titles(declined.dialogs),[['Import MetaHuman',false]])
  const failed=editor()
  failed.ctx.replace=async()=>{throw Error('no room')}
  assert.equal(await importMetaHuman(failed.ctx,failed.modal,file(good()),{deps:setup().deps}),false)
  assert.deepEqual(titles(failed.dialogs),[['Import MetaHuman',false],['Import failed',true]])
  assert.match(failed.dialogs[1].main.textContent,/no room/)
  assert.deepEqual(failed.errors,[])
})

test('a changed or busy project and Cancel leave the open one alone',async()=>{
  for(const [change,message] of [[ctx=>{ctx.s={}},/open project changed/],[ctx=>{ctx.loading=true},/Another task/]]){
    const {ctx,modal,dialogs,replaced}=editor()
    const {deps}=setup({body:async()=>{change(ctx);return runtime}})
    assert.equal(await importMetaHuman(ctx,modal,file(good()),{deps}),false)
    assert.equal(replaced.length,0)
    assert.match(dialogs[1].main.textContent,message)
  }
  const {ctx,modal,dialogs,replaced,messages}=editor()
  const {deps}=setup({body:async()=>{
    press(dialogs[0],'Cancel').onclick=dialogs[0].close
    dialogs[0].close()
    // A second import while this one is still stopping.
    assert.equal(await importMetaHuman(ctx,modal,file(good())),false)
    return runtime
  }})
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{deps}),false)
  assert.equal(replaced.length,0)
  assert.equal(dialogs.length,1)
  assert.match(messages[0],/still stopping/)
})

test('nothing starts during another task or a hairstyle preview',async()=>{
  for(const busy of [{loading:true},{hairPreview:{}}]){
    const {ctx,modal,dialogs}=editor()
    Object.assign(ctx,busy)
    assert.equal(await importMetaHuman(ctx,modal,file(good())),false)
    assert.equal(dialogs.length,0)
  }
})

test('compressed data stops the import before loading a character or storing attachments',async()=>{
  const {ctx,modal,dialogs,replaced}=editor()
  const {deps,workers,stored,log}=setup()
  const bytes=character({states:{body:body5(),face:face(1)}})
  assert.equal(await importMetaHuman(ctx,modal,file(bytes),{deps}),false)
  assert.equal(replaced.length,0)
  assert.equal(stored.size,0)
  assert.deepEqual(log,[])
  assert.ok(workers[0].terminated)
  assert.match(dialogs[1].main.textContent,/Compressed MetaHuman data is not supported/)
})

// The memory which the browser reports. Node reports none.
async function withMemory(value,run){
  const before=Object.getOwnPropertyDescriptor(navigator,'deviceMemory')
  Object.defineProperty(navigator,'deviceMemory',{configurable:true,value})
  try{await run()}
  finally{
    if(before)Object.defineProperty(navigator,'deviceMemory',before)
    else delete navigator.deviceMemory
  }
}

test('a package which is too large for the device is refused before anything starts',async()=>{
  assert.equal(limits.archive,1024**3)
  const tooLarge='This package is too large. Choose a .mhpkg file up to 1 GiB.'
  const noMemory='This device may not have enough memory for this package. Choose a .mhpkg file up to 256 MB.'
  for(const [memory,size,message] of [[undefined,256e6+1,noMemory],[NaN,256e6+1,noMemory],[8,limits.archive+1,tooLarge],
    [4,256e6+1,noMemory],[4,limits.archive+1,noMemory]])await withMemory(memory,async()=>{
    const {ctx,modal,dialogs,messages}=editor()
    let workers=0
    const deps={createWorker:()=>{workers++;throw Error('not expected')}}
    assert.equal(await importMetaHuman(ctx,modal,{name:'Hero.mhpkg',size},{deps}),false)
    assert.deepEqual(messages,[message],memory+' '+size)
    assert.equal(dialogs.length,0)
    assert.equal(workers,0)
  })
})

test('direct project preparation refuses oversized metadata before creating a worker',async()=>{
  const tooLarge='This package is too large. Choose a .mhpkg file up to 1 GiB.'
  const noMemory='This device may not have enough memory for this package. Choose a .mhpkg file up to 256 MB.'
  for(const [memory,size,message] of [[undefined,256e6+1,noMemory],[NaN,256e6+1,noMemory],[8,limits.archive+1,tooLarge],
    [4,256e6+1,noMemory],[4,limits.archive+1,noMemory]])await withMemory(memory,async()=>{
    let workerCalls=0,reads=0
    const deps={createWorker:()=>{workerCalls++;throw Error('unexpected worker')}}
    const file={name:'Large.mhpkg',size,arrayBuffer:async()=>{reads++;throw Error('unexpected file read')}}
    await assert.rejects(prepareMetaHumanProject(file,{deps}),{message})
    assert.deepEqual([workerCalls,reads],[0,0])
  })
})

test('a package within the limit of the device is read',async()=>{
  for(const [memory,size] of [[undefined,256e6],[8,limits.archive],[32,limits.archive],[4,256e6]])
    await withMemory(memory,async()=>{
      const {ctx,modal,dialogs,messages}=editor()
      let workers=0
      const deps={createWorker:()=>{workers++;throw Error('no worker here')}}
      assert.equal(await importMetaHuman(ctx,modal,{name:'Hero.mhpkg',size},{deps}),false)
      assert.equal(dialogs[0].title,'Import MetaHuman',memory+' '+size)
      assert.equal(workers,1)
      assert.deepEqual(messages,[])
    })
})

test('Import file delegates .mhpkg size checks and still limits other files',async t=>{
  const calls=globalThis.imported=[]
  const stub='export async function importMetaHuman(ctx,modal,file){globalThis.imported.push(file.name)}'
  const hooks=registerHooks({
    resolve(specifier,context,next){
      if(specifier==='./metahuman-import.js'&&context.parentURL?.endsWith('/app/dialogs.js'))
        return {url:'data:text/javascript,'+encodeURIComponent(stub),shortCircuit:true}
      return next(specifier,context)
    },
    // The character runtime and its packages stay out.
    load(url,context,next){
      const source=url.endsWith('.css')?''
        :url.endsWith('/app/runtime.js')?'export const stateFor=()=>({})'
        :url.endsWith('/epic/tables.js')?'export default {}'
        :url.endsWith('/posing/solver-data.js')?'export const drivers=[],twists={},count=0,rows=[],columns=[],basis=[],packed=null,predictor=null'
        :undefined
      return source===undefined?next(url,context):{format:'module',source,shortCircuit:true}
    }
  })
  t.after(()=>{hooks.deregister();delete globalThis.imported})
  const {bindDialogs}=await import('../../src/app/dialogs.js')
  const notices=[],ctx={s:{engine:'epic'},notify:message=>notices.push(message)}
  bindDialogs(ctx)
  await ctx.importAny()
  assert.ok(inputs.at(-1).attributes.accept.split(',').includes('.mhpkg'))
  await ctx.importAny({name:'Hero.MHPKG',size:256e6})
  assert.deepEqual(calls,['Hero.MHPKG'])
  await ctx.importAny({name:'Large.mhpkg',size:256e6+1})
  await ctx.importAny({name:'Large.json',size:256e6+1})
  assert.deepEqual(calls,['Hero.MHPKG','Large.mhpkg'])
  assert.deepEqual(notices,['The file exceeds its supported size.'])
})

const shirtPath='/Game/Clothing/WI_PlainShirt.WI_PlainShirt'
const clad=()=>character({records:plain,states:{body:body5(),face:face(1)},selections:{Outfits:shirtPath},
  info:manifest({},{bContainsClothing:true}),
  files:{'Cloth.bin':new Uint8Array(1),'Other.bin':new Uint8Array(1)}})

// An import of a character with clothing. add stands for the step of the page
// which wears it. answers: whether the second Worker gets to answer.
function dressed(add,{answers=true,clothes}={}){
  const view=editor(),sent=[]
  const {deps,workers}=setup({
    createWorker:()=>{
      const second=workers.length>0,w=worker(second?{encode:async()=>assert.fail('encode'),...clothes&&{clothes}}:undefined)
      const post=w.postMessage
      w.postMessage=(message,transfer)=>{
        if(message.file)sent.push({message,opened:view.replaced.length})
        if(!second||answers)post(message,transfer)
      }
      workers.push(w)
      return w
    },
    addClothing:add
  })
  const source=file(clad())
  const done=importMetaHuman(view.ctx,view.modal,source,{deps})
  const summary=()=>view.dialogs[1].main.textContent
  return {...view,done,deps,workers,sent,source,summary}
}
const wearing=async(ctx,items,{read})=>{
  await read(()=>{})
  return {rows:[{part:'Plain shirt',read:'read',use:'applied',reason:'Worn.'}],used:['Cloth.bin']}
}

test('the clothing is read by a second Worker once the character is open, and its rows take their place',async()=>{
  let given
  const view=dressed((ctx,items,options)=>{
    given=items
    return wearing(ctx,items,options)
  })
  assert.equal(await view.done,true)
  assert.deepEqual(given,[{slot:'Outfits',item:shirtPath}])
  assert.deepEqual(view.sent.map(x=>x.opened),[0,1])
  assert.deepEqual(view.sent[1].message,{file:view.source,garments:given})
  assert.ok(view.workers.length===2&&view.workers.every(w=>w.terminated))
  assert.deepEqual(titles(view.dialogs),[['Import MetaHuman',false],['MetaHuman imported',true]])
  const text=view.summary()
  assert.match(text,/Carried over.*Plain shirt: Worn\./)
  assert.match(text,/Other\.bin/)
  assert.doesNotMatch(text,/Cloth\.bin|Outfits/)
  // The manifest says that there is clothing, and it was read.
  assert.doesNotMatch(text,/Clothing inside the package is not read/)
})

test('without clothing one Worker does the import and nothing is added',async()=>{
  const view=editor()
  const {deps,workers}=setup({addClothing:async()=>assert.fail('There is nothing to add.')})
  assert.equal(await importMetaHuman(view.ctx,view.modal,file(good()),{deps}),true)
  assert.equal(workers.length,1)
})

for(const [name,stop] of [
  ['Skip clothing',dialog=>press(dialog,'Skip clothing').onclick()],
  ['X',dialog=>dialog.close()],
  ['Esc',dialog=>{
    assert.equal(dialog.dialog.emit('cancel').prevented,false)
    dialog.dialog.emit('close')
  }]
])test(name+' ends the second Worker and the summary is still shown',async()=>{
  const view=dressed(async(ctx,items,{read,signal,onProgress})=>{
    onProgress('Reading the clothing…')
    const [dialog]=view.dialogs
    assert.equal(press(dialog,'Skip clothing').disabled,false)
    assert.equal(dialog.x.disabled,false)
    assert.match(dialog.main.textContent,/Reading the clothing…/)
    setImmediate(()=>stop(dialog))
    await assert.rejects(read(()=>{}),{name:'AbortError'})
    assert.ok(signal.aborted)
    return {rows:[{part:'Plain shirt',read:'unread',use:'not-applied',reason:'The clothing was skipped.'}],used:[]}
  },{answers:false})
  assert.equal(await view.done,true)
  assert.ok(view.workers.length===2&&view.workers[1].terminated)
  assert.equal(view.ctx.s.name,'Hero')
  assert.match(view.summary(),/Plain shirt: The clothing was skipped\./)
})

test('the window cannot be closed while the character opens or the clothing is put on',async()=>{
  const closed=dialog=>{
    assert.equal(press(dialog,dialog.label).disabled,true)
    assert.equal(dialog.x.disabled,true)
    assert.equal(dialog.dialog.emit('cancel').prevented,true)
  }
  let applied=false
  const view=dressed(async(ctx,items,{signal,onApply})=>{
    const [dialog]=view.dialogs
    onApply()
    dialog.label='Skip clothing'
    closed(dialog)
    assert.ok(!signal.aborted)
    applied=true
    return {rows:[],used:[]}
  })
  const replace=view.ctx.replace
  view.ctx.replace=async(...args)=>{
    const [dialog]=view.dialogs
    dialog.label='Cancel'
    closed(dialog)
    return replace(...args)
  }
  assert.equal(await view.done,true)
  assert.ok(applied)
})

test('a decompressor which fails for the clothing keeps the character and names the items',async()=>{
  let received
  const view=dressed(async(ctx,items,{read})=>{
    await read(()=>{}).catch(e=>{received=e})
    return {rows:[{part:'Plain shirt',read:'unread',use:'not-applied',reason:received.message}],used:[]}
  },{clothes:async(pkg,items,{decompress})=>
    decompress({method:3,compressor:8,rawSize:1,blocks:[{data:new Uint8Array(1),rawSize:1}]})})
  assert.equal(await view.done,true)
  assert.match(received.message,/Compressed MetaHuman data/)
  assert.equal(view.ctx.s.name,'Hero')
  assert.ok(view.workers[1].terminated)
  assert.ok(view.summary().includes('Plain shirt: '+received.message))
})

test('a step of clothing which does not load names every item and keeps the character',async t=>{
  t.mock.method(console,'error',()=>{})
  const view=dressed(async()=>{throw Error('Failed to fetch a module.')})
  assert.equal(await view.done,true)
  assert.equal(view.ctx.s.name,'Hero')
  assert.deepEqual(titles(view.dialogs),[['Import MetaHuman',false],['MetaHuman imported',true]])
  assert.match(view.summary(),/Plain shirt: The garment could not be worn: Failed to fetch a module\./)
  assert.doesNotMatch(view.summary(),/Outfits/)
})
