import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {zipSync,strToU8} from 'fflate'
import {libraryStatusRoute} from '../../services/content-catalog.mjs'
import {libraryPanel,readHairFile} from '../../src/hair-studio/library.js'
import {projectStore} from '../../src/app/project-catalog.js'
import {createProjectStore} from '../../src/platform/web/project-store.js'
import {encodeAsset,fitDefaults} from '../../src/hair-studio/import.js'
import {settings,stride} from '../../src/hair-studio/curves.js'
import {project} from '../../src/app/models.js'
import {bundle,getAsset,listHairstyles,readProject} from '../../src/app/storage.js'

// Stub only the browser APIs. Run the real controller, importer and storage.
const globals=['IDBKeyRange','indexedDB','document','window','Option','IntersectionObserver']
const original=globals.map(name=>Object.getOwnPropertyDescriptor(globalThis,name))
test.after(()=>globals.forEach((name,i)=>{
  if(original[i])Object.defineProperty(globalThis,name,original[i])
  else delete globalThis[name]
}))

const db=new Map()
globalThis.IDBKeyRange={bound:(lo,hi)=>({lo,hi})}
globalThis.indexedDB={
  open(){
    const q={result:{transaction:([table],mode)=>{
      assert.equal(table,'assets')
      const t={objectStore:()=>({
        getAll:({lo,hi})=>({result:[...db].filter(([key])=>key>=lo&&key<=hi).map(([,val])=>structuredClone(val))}),
        get:key=>({result:structuredClone(db.get(key))}),
        put:(val,key)=>{
          assert.equal(mode,'readwrite')
          db.set(key,structuredClone(val))
          return {result:key}
        }
      })}
      queueMicrotask(()=>t.oncomplete())
      return t
    }}}
    queueMicrotask(()=>q.onsuccess())
    return q
  }
}

class Element {
  constructor(tag){this.tag=tag;this.children=[];this.attrs={};this.className='';this.hidden=false}
  get isConnected(){return this.tag==='root'||!!this.parent?.isConnected}
  get textContent(){return this.children.map(c=>c instanceof Element?c.textContent:c).join('')}
  set textContent(str){this.replaceChildren(str)}
  add(option){this.appendChild(option)}
  append(...children){for(const node of children)this.appendChild(node)}
  appendChild(node){if(node instanceof Element)node.parent=this;this.children.push(node)}
  prepend(...children){for(const node of children.reverse()){node.parent=this;this.children.unshift(node)}}
  replaceChildren(...children){for(const n of this.children)if(n instanceof Element)n.parent=null;this.children=[];this.append(...children)}
  replaceWith(node){this.parent.children[this.parent.children.indexOf(this)]=node;node.parent=this.parent;this.parent=null}
  setAttribute(k,v){this.attrs[k]=String(v)}
  getAttribute(k){return this.attrs[k]??null}
  querySelectorAll(sel){
    const matches=n=>sel[0]==='.'?n.className.split(' ').includes(sel.slice(1)):n.tag===sel
    return this.children.filter(n=>n instanceof Element).flatMap(n=>[...(matches(n)?[n]:[]),...n.querySelectorAll(sel)])
  }
  querySelector(sel){return this.querySelectorAll(sel)[0]||null}
  click(){if(!this.disabled)return this.onclick?.()}
  async decode(){}
}
globalThis.Option=class extends Element {
  constructor(label,value){super('option');this.value=value;this.textContent=label}
}
globalThis.document={createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag)}
globalThis.window=new EventTarget()
class Observer {
  static last
  constructor(callback){this.callback=callback;this.targets=new Set();Observer.last=this}
  observe(target){this.targets.add(target)}
  unobserve(target){this.targets.delete(target)}
  disconnect(){this.targets.clear()}
  intersect(target,isIntersecting=true){this.callback([{target,isIntersecting}])}
}
globalThis.IntersectionObserver=Observer

const row=(name,meta={})=>({name,file:name+'.hair',version:'v1',size:300,updated:1,hasThumbnail:true,...meta})
const recipe=(groom,wig)=>zipSync({'style.json':strToU8(JSON.stringify({version:1,color:'#49382a',groom})),...(wig?{'wig.bin':wig}:{})})
const waves=recipe(settings('waves'))
const wig=new Uint8Array(encodeAsset({
  positions:new Float32Array([0,0,0,.02,.1,0,.01,0,.03]),indices:new Uint32Array([0,1,2]),
  src:new Float32Array(stride).fill(.1),fibers:new Float32Array(stride).fill(.1),links:new Uint16Array([0])
}))
const synthetic=recipe({...settings('custom'),fit:fitDefaults,pending:false,density:1},wig)
function refresh(){window.dispatchEvent(new Event('humanoit-projects-changed'))}
async function mount(t,list,read,initial={},rows=[]){
  db.clear()
  for(const row of rows)db.set('hair:'+row.id,row)
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,libraryStatusRoute)
    return Response.json({installed:false})
  })
  const calls=[],replaced=[],errors=[]
  const listMock=t.mock.method(projectStore,'listHairstyles',list)
  t.mock.method(projectStore,'readHairstyle',async(row,thumb=false)=>{calls.push([row.file,thumb]);return read(row,thumb)})
  const abort=new AbortController(),root=new Element('root')
  const ctx={
    s:{name:'Existing document',hairHistoryId:'A',look:{hair:'none'},attachments:{other:'retained'}},
    saveId:'existing-save-id',
    task:async(_,fn)=>fn(),snapshot:()=>structuredClone(ctx.s),
    replace:async(s,options)=>{replaced.push([s,options]);ctx.s=s;return true},
    error:e=>errors.push(e),focus:()=>{},watch:()=>{},...initial
  }
  const panel=libraryPanel(ctx,{signal:abort.signal})
  root.append(panel)
  t.after(()=>{abort.abort();root.replaceChildren();assert.deepEqual(errors,[])})
  await tick()
  const workspace=root.querySelector('.hair-workspace')
  const card=(i=0)=>workspace.querySelectorAll('.hair-card')[i]
  const tile=(i=0)=>workspace.querySelectorAll('.hair-tile')[i]
  return {panel,workspace,card,tile,ctx,calls,replaced,abort,observer:Observer.last,lists:()=>listMock.mock.callCount()}
}

test('a fresh procedural cut comes from the picker and preserves unrelated attachments',async t=>{
  const {panel,ctx,replaced}=await mount(t,async()=>[])
  const picker=panel.querySelector('select')
  assert.ok(picker.children.some(option=>option.value==='lob'&&option.textContent==='Layered lob'))
  picker.value='bob'
  picker.onchange()
  await panel.querySelectorAll('button').find(btn=>btn.textContent==='Apply cut').click()
  assert.equal(replaced.length,1)
  assert.equal(ctx.s.look.groom.cut,'bob')
  assert.equal(ctx.s.look.hair,'studio')
  assert.deepEqual(ctx.s.attachments,{other:'retained'})
})

test('retired styles are hidden without touching user library entries or other hairstyles',async t=>{
  const rows=['Hair_M_BobStraight','Hair_S_Casual','waves'].map(cut=>({
    name:'Saved '+cut,id:cut,groom:{...settings('bob'),cut},thumb:'thumbnail',updated:1
  }))
  const s={look:{hair:'none',groom:rows[0].groom},attachments:{}}
  const {panel}=await mount(t,async()=>[],undefined,{s},rows)
  assert.match(panel.textContent,/saved hairstyle is no longer available/)
  assert.deepEqual(panel.querySelectorAll('.hair-card').map(c=>c.textContent),['Saved waves'])
  assert.deepEqual(await listHairstyles(),rows)
})

// Exercise the actual web store's permission and change notifications with
// a synthetic Projects handle. The test process normally has the local store.
async function hosted(t,remembered=false){
  const calls=[]
  const projects={
    name:'Studio',
    queryPermission:async()=> 'prompt',
    requestPermission:async()=>{calls.push('allow');return 'granted'}
  }
  let saved=remembered?{id:'first',projects}:undefined
  const store=await createProjectStore({
    pick:async()=>{
      calls.push('choose')
      if(projects.cancelled)throw new DOMException('','AbortError')
      return projects
    },notify:refresh,lock:run=>run(),
    storage:async fn=>fn({get:()=>saved,put:entry=>{calls.push('remember');saved=entry}})
  })
  for(const key of ['choose','authorize','connected','projectsName']){
    Object.defineProperty(projectStore,key,Object.getOwnPropertyDescriptor(store,key))
    t.after(()=>{delete projectStore[key]})
  }
  return {calls,projects,store}
}

test('an empty local workspace stays hidden without a browser folder picker',async t=>{
  const {workspace,lists,calls}=await mount(t,async()=>[])
  assert.equal(workspace.hidden,true)
  assert.equal(lists(),1)
  assert.doesNotMatch(workspace.textContent,/Choose Projects folder|Allow access/)
  assert.deepEqual(calls,[])
})

test('cancelling the web picker keeps the action available and does not request or remember access',async t=>{
  const {calls,projects}=await hosted(t)
  projects.cancelled=true
  const {workspace,lists}=await mount(t,async()=>[])
  const before=workspace.textContent
  const choose=workspace.querySelectorAll('button').find(b=>b.textContent==='Choose Projects folder')
  await choose.click()
  assert.deepEqual(calls,['choose'])
  assert.equal(workspace.textContent,before)
  assert.equal(choose.disabled,false)
  assert.equal(lists(),0)
})

test('hosted setup waits for a click and an empty connected workspace can refresh its first style',async t=>{
  const {calls,store}=await hosted(t)
  let rows=[]
  const {workspace,lists,card}=await mount(t,async()=>rows)
  assert.equal(workspace.hidden,false)
  assert.equal(lists(),0)
  assert.deepEqual(calls,[])
  const choose=workspace.querySelectorAll('button').find(b=>b.textContent==='Choose Projects folder')
  await choose.click()
  await tick()
  assert.deepEqual(calls,['choose','allow','remember'])
  assert.equal(lists(),1)
  assert.equal(workspace.hidden,false)
  assert.match(workspace.textContent,/\.hair.*Studio\/Hairstyles/)
  const reload=workspace.querySelector('.tool')
  assert.equal(reload.hidden,false)
  rows=[row('First',{folderId:store.id})]
  await reload.click()
  assert.equal(card().textContent,'First')
  assert.deepEqual(calls,['choose','allow','remember'])
})

test('a remembered web folder can be reauthorized after denial without opening a picker',async t=>{
  const {calls,projects}=await hosted(t,true)
  const {workspace,lists,card}=await mount(t,async()=>[row('Bun',{folderId:'first'})])
  assert.deepEqual(calls,[])
  assert.equal(lists(),0)
  const grant=workspace.querySelectorAll('button').find(b=>b.textContent==='Allow access')
  const allow=projects.requestPermission
  projects.requestPermission=async()=> 'denied'
  await grant.click()
  assert.equal(grant.disabled,false)
  assert.match(workspace.textContent,/Allow read and write access/)
  assert.equal(lists(),0)
  projects.requestPermission=allow
  await grant.click()
  await tick()
  assert.deepEqual(calls,['allow'])
  assert.equal(card().textContent,'Bun')
})

test('native IDs match the same hosted project folder only, without rewriting saved data',async t=>{
  const {store}=await hosted(t,true)
  await store.authorize()
  let folderId=store.id
  const groom={...settings('waves'),libraryId:'folder:local:Waves.hair'}
  const s={look:{hair:'studio',groom},attachments:{},hairHistoryId:'history'}
  const origin={file:'Character.humanoit',folderId}
  const {ctx,card,calls}=await mount(t,async()=>[row('Waves',{folderId}),row('Bun',{folderId})],null,{s,origin})
  const selected=()=>card().getAttribute('aria-pressed')
  assert.equal(selected(),'true')
  assert.equal(card(1).getAttribute('aria-pressed'),'false')
  folderId='other'
  refresh()
  await tick()
  assert.equal(selected(),'false')
  folderId='first'
  ctx.origin={file:'Character.humanoit'}
  refresh()
  await tick()
  assert.equal(selected(),'false')
  ctx.origin={id:'browser-save',folderId}
  refresh()
  await tick()
  assert.equal(selected(),'false')
  ctx.origin=origin
  refresh()
  await tick()
  assert.equal(selected(),'true')
  assert.equal(groom.libraryId,'folder:local:Waves.hair')
  assert.deepEqual(calls,[])
  assert.equal(db.size,0)
})

test('discovery reads no bodies, and only an intersecting thumbnail is decoded and released',async t=>{
  const created=t.mock.method(URL,'createObjectURL',()=> 'blob:preview')
  const revoked=t.mock.method(URL,'revokeObjectURL',()=>{})
  const {workspace,observer,tile,calls,card}=await mount(t,async()=>[row('Braids'),row('Bun',{hasThumbnail:false})],async()=>new Uint8Array([255,216]))
  assert.equal(workspace.hidden,false)
  assert.equal(card().getAttribute('aria-label'),'Apply Braids')
  assert.equal(workspace.querySelector('.hair-trash'),null)
  assert.deepEqual([...observer.targets],[tile()])
  observer.intersect(tile(),false)
  assert.deepEqual(calls,[])
  observer.intersect(tile())
  observer.intersect(tile())
  await tick()
  assert.deepEqual(calls,[['Braids.hair',true]])
  assert.equal(created.mock.callCount(),1)
  assert.deepEqual(revoked.mock.calls.map(c=>c.arguments),[['blob:preview']])
  assert.equal(card().querySelector('img').src,'blob:preview')
  assert.ok(card(1).querySelector('.hair-preview'))
  assert.equal(db.size,0)
})

test('damaged preview keeps the fallback, then ordinary style applies without writing a library row',async t=>{
  const revoked=t.mock.method(URL,'revokeObjectURL',()=>{})
  t.mock.method(Element.prototype,'decode',async()=>{throw Error('bad JPEG')})
  const {observer,tile,calls,card,replaced}=await mount(t,async()=>[row('Ripple')],async(_,preview)=>preview?new Uint8Array([255,216]):waves)
  observer.intersect(tile())
  await tick()
  assert.equal(revoked.mock.callCount(),1)
  assert.ok(card().querySelector('.hair-preview'))
  await card().click()
  assert.deepEqual(calls,[['Ripple.hair',true],['Ripple.hair',false]])
  assert.equal(replaced[0][0].look.groom.cut,'waves')
  assert.equal(replaced[0][0].look.groom.libraryId,'folder:local:Ripple.hair')
  assert.equal(db.size,0)
})

test('applying a custom archive persists exactly the solved asset, independent of its folder',async t=>{
  t.mock.method(globalThis,'File',()=>{throw Error('A workspace byte array must not be rewrapped in a File.')})
  const {card,replaced,ctx}=await mount(t,async()=>[row('Trim',{folderId:'workspace-2'})],async()=>synthetic)
  const original=ctx.s
  await card().click()
  assert.equal(replaced.length,1)
  assert.equal(original.look.hair,'none')
  assert.deepEqual(replaced[0][1],{fit:false,id:'existing-save-id'})
  assert.equal(ctx.s.attachments.other,'retained')
  assert.equal(ctx.s.look.groom.libraryId,'folder:workspace-2:Trim.hair')
  assert.equal(ctx.s.look.groom.title,'Trim')
  assert.equal(ctx.s.look.hairColor,'#49382a')
  assert.equal(ctx.s.look.showHair,true)
  assert.equal(ctx.s.look.groom.cut,'custom')
  assert.ok(ctx.s.attachments.groom.id.match(/^[a-f0-9]{64}$/))
  assert.equal(ctx.s.attachments.groom.name,'Trim.hair')
  assert.equal(db.size,1)
  assert.deepEqual(await getAsset(ctx.s.attachments.groom.id),wig)
  assert.deepEqual(await listHairstyles(),[])
})

test('an invalid archive leaves its siblings, project and assets untouched',async t=>{
  const {card,replaced,ctx}=await mount(t,async()=>[row('Broken'),row('Valid')],async r=>r.name==='Broken'?new Uint8Array([80,75,3,4]):waves)
  const original=ctx.s
  await assert.rejects(card().click())
  assert.equal(ctx.s,original)
  assert.equal(db.size,0)
  assert.equal(replaced.length,0)
  await card(1).click()
  assert.equal(ctx.s.look.groom.title,'Valid')
})

test('a portable project restores the edited recipe and its wig without the original workspace',async t=>{
  const {card,ctx,abort,calls}=await mount(t,async()=>[row('Travel')],async()=>synthetic)
  ctx.s=project('neutral')
  await card().click()
  ctx.s.look.groom.frizz=21
  ctx.s.look.hairColor='#523120'
  const data=await bundle(ctx.s)
  abort.abort()
  db.clear()
  const restored=await readProject(data)
  assert.deepEqual(restored.look.groom,ctx.s.look.groom)
  assert.equal(restored.look.hairColor,'#523120')
  assert.deepEqual(await getAsset(restored.attachments.groom.id),wig)
  assert.deepEqual(calls,[['Travel.hair',false]])
})

test('late discovery cannot revive another folder, abort disconnects observers and listeners',async t=>{
  const first=Promise.withResolvers()
  let n=0
  const {card,lists,abort,observer}=await mount(t,async()=>++n===1?first.promise:[row('Current')])
  refresh()
  await tick()
  first.resolve([row('Stale')])
  await tick()
  assert.equal(card().textContent,'Current')
  assert.equal(observer.targets.size,1)
  abort.abort()
  refresh()
  await tick()
  assert.equal(lists(),2)
  assert.equal(observer.targets.size,0)
})

test('the object URL is revoked and no image replaces the tile when the panel closes during decode',async t=>{
  const pending=Promise.withResolvers()
  const revoke=t.mock.method(URL,'revokeObjectURL',()=>{})
  t.mock.method(Element.prototype,'decode',async()=>pending.promise)
  const {card,tile,abort,observer}=await mount(t,async()=>[row('Closed')],async()=>new Uint8Array([255,216]))
  observer.intersect(tile())
  await tick()
  abort.abort()
  pending.resolve()
  await tick()
  assert.equal(revoke.mock.callCount(),1)
  assert.ok(card().querySelector('.hair-preview'))
})

test('a workspace archive may occupy only part of an underlying buffer',async t=>{
  const padded=new Uint8Array(waves.length+synthetic.length)
  padded.set(waves)
  padded.set(synthetic,waves.length)
  const {card,ctx}=await mount(t,async()=>[row('Subset')],async()=>padded.subarray(0,waves.length))
  await card().click()
  assert.equal(ctx.s.look.groom.cut,'waves')
  assert.equal(db.size,0)
})

test('the ordinary file importer still rejects unsolved assets before persistence',async()=>{
  db.clear()
  const raw=new Uint8Array(encodeAsset({
    positions:new Float32Array([0,0,0,.02,.1,0,.01,0,.03]),indices:new Uint32Array([0,1,2])
  }))
  const data=recipe({...settings('custom'),fit:fitDefaults,pending:false},raw)
  await assert.rejects(readHairFile(new File([data],'Raw.hair')),/no solved strands/)
  assert.equal(db.size,0)
  const entry=await readHairFile(new File([synthetic],'Valid.HAIR'))
  assert.equal(entry.name,'Valid')
  assert.deepEqual(await getAsset(entry.item.id),wig)
})

test('malformed metadata is skipped without hiding valid neighboring rows',async t=>{
  const {workspace,card,observer}=await mount(t,async()=>[
    null,row('No version',{version:''}),row('No name',{name:[]}),row('Remote',{file:'../Remote.hair'}),
    row('Bad size',{size:-1}),row('Bad workspace',{folderId:{}}),row('Valid')
  ])
  assert.equal(workspace.querySelectorAll('.hair-card').length,1)
  assert.equal(card().textContent,'Valid')
  assert.equal(observer.targets.size,1)
})

test('a stale read cannot be applied after the workspace changes or the panel closes',async t=>{
  let pending
  const {card,abort,replaced}=await mount(t,async()=>[row('Pending')],()=>pending.promise)
  for(const close of [refresh,()=>abort.abort()]){
    pending=Promise.withResolvers()
    const apply=card().click()
    close()
    pending.resolve(synthetic)
    await apply
    assert.equal(replaced.length,0)
    assert.equal(db.size,0)
  }
})

test('permission loss clears old cards and a newly authorized folder can repopulate the panel',async t=>{
  let rows=[row('Old',{folderId:'one'})]
  const {workspace,card,calls,observer}=await mount(t,async()=>rows)
  const previous=card()
  rows=[]
  refresh()
  await tick()
  assert.equal(workspace.hidden,true)
  assert.equal(observer.targets.size,0)
  await previous.click()
  assert.deepEqual(calls,[])
  rows=[row('New',{folderId:'two'})]
  refresh()
  await tick()
  assert.equal(workspace.hidden,false)
  assert.equal(card().textContent,'New')
  assert.equal(observer.targets.size,1)
})

test('switching documents while an archive loads cannot replace the new document',async t=>{
  const pending=Promise.withResolvers()
  const {card,ctx,replaced}=await mount(t,async()=>[row('Pending')],()=>pending.promise)
  const apply=card().click()
  ctx.s={name:'Different document',look:{hair:'none'},attachments:{}}
  ctx.saveId='another-save-id'
  pending.resolve(waves)
  await apply
  assert.equal(replaced.length,0)
  assert.equal(ctx.s.look.hair,'none')
})

test('a color value that only resembles a hex string after coercion is rejected',async t=>{
  const data=zipSync({'style.json':strToU8(JSON.stringify({version:1,color:['#123456'],groom:settings('waves')}))})
  const {card,replaced}=await mount(t,async()=>[row('Invalid color')],async()=>data)
  await assert.rejects(card().click(),/Invalid hairstyle/)
  assert.equal(replaced.length,0)
  assert.equal(db.size,0)
})
