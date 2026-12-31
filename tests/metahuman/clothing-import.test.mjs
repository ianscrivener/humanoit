// The clothing of an imported character, from the answer of the reader to the
// worn project. Synthetic only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {registerHooks} from 'node:module'

// Stand in for the data of the private character pack.
const stubs={
  '/src/epic/tables.js':'export default {textiles:[]}',
  '/src/posing/solver-data.js':'export const drivers=[],twists=[],count=0,rows=0,columns=0,basis=[],packed=[],predictor=[]',
  '/src/posing/index.js':'export const createPoser=()=>()=>{throw Error("No poser")},createBindCleanup=()=>{},loadPoseSkin=()=>{}'
}
registerHooks({load(url,context,next){
  if(url.endsWith('.css'))return {format:'module',shortCircuit:true,source:''}
  const stub=Object.keys(stubs).find(end=>url.endsWith(end))
  if(stub)return {format:'module',shortCircuit:true,source:stubs[stub]}
  return next(url,context)
}})

// Just enough of IndexedDB to keep the assets. full refuses every write.
const rows=new Map()
let full=false
globalThis.indexedDB={open(){
  const db={transaction(){
    const tx={objectStore:()=>({
      get:key=>({result:rows.get(key)}),
      put:(value,key)=>{
        if(full)throw Error('Quota exceeded')
        rows.set(key,new Uint8Array(value).slice())
        return {}
      }
    })}
    queueMicrotask(()=>tx.oncomplete?.())
    return tx
  }}
  const request={result:db}
  queueMicrotask(()=>request.onsuccess())
  return request
}}

const {addMetaHumanClothing}=await import('../../src/app/metahuman-clothing.js')
const {project}=await import('../../src/app/models.js')
const {bundle,readProject}=await import('../../src/app/storage.js')

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
// The header of a PNG, padded to the size and filled.
function png(fill,size=64){
  const bytes=new Uint8Array(size).fill(fill)
  bytes.set([0x89,0x50,0x4e,0x47,13,10,26,10,0,0,0,13,73,72,68,82])
  const view=new DataView(bytes.buffer)
  view.setUint32(16,4);view.setUint32(20,4)
  return {bytes,width:4,height:4}
}

// A standing box as the body, wound outward.
const box=Float32Array.from([0,1,2,3,4,5,6,7].flatMap(i=>[i&1?.2:-.2,i&2?1.7:0,i&4?.1:-.1]))
const faces=Uint32Array.from([0,3,1,0,2,3, 4,7,6,4,5,7, 0,5,4,0,1,5, 2,7,3,2,6,7, 0,6,2,0,4,6, 1,7,5,1,3,7])
const body=()=>({jointNames:['a','b'],parents:[-1,0],triangles:faces})
const model=(positions=box)=>({restPositions:positions.slice(),restJoints:Float32Array.of(0,.9,0, 0,1.4,0),
  restRotations:Float32Array.of(0,0,0,1, 0,0,0,1)})

// A square of cloth in front of the box, wound outward. A fifth vertex serves
// only a triangle without area.
const square=[-.1,1,.11, .1,1,.11, .1,1.2,.11, -.1,1.2,.11]
const outward=[0,1,2, 0,2,3]
const item=name=>({slot:'Outfits',item:'/Game/Clothing/'+name+'.'+name})
let serial=1
const fill=()=>serial++%250+1
function entry(name,{maps,triangles=outward,positions=square,report=[],twoSided=true,bodyMask=null}={}){
  const {slot,item:path}=item(name),count=positions.length/3
  return {slot,item:path,used:['Clothing/'+name+'.uasset'],clothing:{name,bodyMask,skeleton:[],
    garment:{triangles:Uint32Array.from(triangles),meshVertex:Uint32Array.from({length:count},(_,i)=>i),
      positions:new Float32Array(3*count),uv:Float32Array.from({length:2*count},(_,i)=>i%2?.25:.5)},
    // What the fake fit gives back.
    worn:positions,
    maps:maps??{baseColor:png(fill()),normal:png(fill()),orm:png(fill())},material:{twoSided},
    report:[{part:'outfit',read:'read',use:'applied',source:path,reason:'Mesh and weights are read from the package.'},
      ...report]}}
}
const fit=async clothing=>{
  const count=clothing.worn.length/3
  return {positions:Float32Array.from(clothing.worn),category:'top',mask:{restored:0},
    skin:{joints:['a'],bindJoints:[0,.9,0],influences:1,indices:new Uint16Array(count),
      weights:new Float32Array(count).fill(1)}}
}

// A task and an edit which behave like those of the editor.
function editor({frame=model()}={}){
  rows.clear()
  full=false
  const s=project('neutral')
  const ctx={s,body:body(),model:frame,loading:false,undo:[],recovered:[],origin:{state:structuredClone(s)},
    draw(){},
    files:{recovery:{changed:()=>ctx.recovered.push(ctx.origin.state.wardrobe?.items.length??0)}},
    async task(label,fn){
      if(ctx.loading)return
      ctx.loading=true
      try{return await fn()}finally{ctx.loading=false}
    },
    edit(write){
      if(ctx.loading)return
      const before=structuredClone(ctx.s)
      try{
        write(ctx.s)
        ctx.draw()
        ctx.undo.push(before)
      }catch{ctx.s=before}
    }}
  return ctx
}
const add=(ctx,entries,{read=async()=>({garments:entries}),deps,...options}={})=>
  addMetaHumanClothing(ctx,entries.map(({slot,item})=>({slot,item})),{read,deps:{fit,...deps},...options})
const reasons=result=>result.rows.map(row=>[row.part,row.use,row.reason])
const worn='Mesh and weights are read from the package.'

test('the garments are worn together in one Undo step, which Reset returns to',async()=>{
  const ctx=editor(),before=structuredClone(ctx.s),steps=[]
  const names=['WI_SportOutfit_Top','WI_Jeans','WI_Coat']
  const result=await add(ctx,names.map(name=>entry(name)),{onProgress:text=>steps.push(text),
    onApply:()=>steps.push('apply '+rows.size)})
  assert.deepEqual(ctx.s.wardrobe.items.map(x=>[x.name,x.visible]),
    [['Coat',true],['Jeans',true],['Sport outfit · top',true]])
  assert.deepEqual([ctx.s.look.clothing,ctx.s.look.shade],[true,'studio'])
  assert.deepEqual(ctx.undo,[before])
  assert.equal(ctx.origin.state.wardrobe.items.length,3)
  assert.notEqual(ctx.origin.state,ctx.s)
  // The recovery copy is made again, with the new reset point.
  assert.deepEqual(ctx.recovered,[3])
  assert.deepEqual(reasons(result).filter(row=>row[2]===worn).map(row=>row[0]),['Sport outfit · top','Jeans','Coat'])
  assert.equal(result.used.length,3)
  assert.equal(rows.size,9)
  // Too late to skip before the first map is stored.
  assert.deepEqual(steps.slice(0,3),['Reading the clothing…','Garment 1 of 3: Building the garment…',
    'Garment 2 of 3: Building the garment…'])
  assert.deepEqual(steps.slice(-2),['Adding the clothing…','apply 0'])
})

test('the maps of the author are named by their bytes and are what Reset returns to',async()=>{
  const ctx=editor(),shirt=entry('WI_Shirt'),{baseColor,normal,orm}=shirt.clothing.maps
  const result=await add(ctx,[shirt])
  const [made]=ctx.s.wardrobe.items,{material}=made.regions.whole
  assert.deepEqual([material.colorMap,material.normalMap,material.roughnessMap,material.occlusionMap],
    ['asset:'+hash(baseColor.bytes),'asset:'+hash(normal.bytes),'asset:'+hash(orm.bytes)+':orm',
      'asset:'+hash(orm.bytes)+':orm'])
  assert.deepEqual(made.author,{material,baseCoverage:'top'})
  assert.deepEqual(made.regions.cloth.material,material)
  assert.equal(made.baseCoverage,'top')
  assert.ok(made.geometry.wearer&&made.geometry.skin)
  assert.deepEqual(reasons(result).slice(1),
    [['Shirt · metalness','not-applied','The metalness of the ORM map is not applied.']])

  const bare=editor()
  await add(bare,[entry('WI_Bare',{maps:{baseColor:null,normal:null,orm:null}})],
    {deps:{fit:async clothing=>({...await fit(clothing),category:'none'})}})
  const [plain]=bare.s.wardrobe.items
  assert.ok(!('baseCoverage' in plain)&&!('baseCoverage' in plain.author))
  assert.equal(plain.regions.whole.material.colorMap,'')
  assert.equal(rows.size,0)
})

test('cloth looks outward whatever its winding, and the rows say what was changed',async()=>{
  const inward=[0,2,1, 0,3,2]
  for(const triangles of [outward,inward]){
    const ctx=editor()
    const result=await add(ctx,[entry('WI_Shirt',{triangles:[...triangles,4,4,0],positions:[...square,0,1,.11],
      maps:{baseColor:null,normal:null,orm:null},twoSided:false,
      report:[{part:'outfit normal',read:'unread',use:'not-applied',reason:'No map.'}]})],
    {deps:{fit:async clothing=>({...await fit(clothing),mask:{restored:2}})}})
    const [{indices,positions}]=ctx.s.wardrobe.items[0].geometry.parts
    assert.equal(positions.length,12,'the vertex without a triangle is gone')
    assert.deepEqual(indices,outward)
    assert.deepEqual(result.rows.slice(1).map(row=>[row.part,row.use,row.reason,row.deviation]),[
      ['Shirt · normal','not-applied','No map.',undefined],
      ['Shirt · triangles','not-applied','Triangles without area were left out.','1'],
      ['Shirt · hidden skin','applied','Some covered skin stays visible to avoid holes.',undefined],
      ['Shirt · two sided','not-applied','The cloth is drawn from both sides.',undefined]])
  }
  const ctx=editor()
  const result=await add(ctx,[entry('WI_Shirt')],
    {deps:{fit:async clothing=>({...await fit(clothing),mask:{restored:2,empty:true}})}})
  assert.ok(reasons(result).some(row=>row[2]==='No skin could be hidden under the garment.'))
})

test('a garment which cannot be had costs only itself',async()=>{
  const ctx=editor()
  const high=entry('WI_Hat',{positions:square.map((v,i)=>i%3===1?v+1:v)})
  const broken=entry('WI_Broken'),unread={...item('WI_Lost'),reason:'The file is not in the package.'}
  const good=entry('WI_Shirt')
  const result=await add(ctx,[high,broken,unread,good],{deps:{fit:async clothing=>{
    if(clothing===broken.clothing)throw Error('this character has no neck joint.')
    return fit(clothing)
  }}})
  assert.deepEqual(reasons(result).slice(0,3),[
    ['Hat','not-applied','The garment could not be worn: it reaches more than 2 m from the floor origin.'],
    ['Broken','not-applied','The garment could not be worn: this character has no neck joint.'],
    ['Lost','not-applied','The file is not in the package.']])
  assert.deepEqual(ctx.s.wardrobe.items.map(x=>x.name),['Shirt'])
  assert.equal(rows.size,3,'nothing of a refused garment is stored')
  assert.equal(result.used.length,3)
})

test('a garment above a limit of the project is named and nothing of it is stored',async()=>{
  const ctx=editor(),entries=['A','B','C','D','E'].map(name=>entry('WI_'+name))
  const result=await add(ctx,entries)
  assert.equal(ctx.s.wardrobe.items.length,4)
  assert.equal(rows.size,12)
  assert.deepEqual(reasons(result).at(-1),
    ['E','not-applied','The garment could not be worn: Use up to 12 stored garment maps in one project.'])
  for(const map of Object.values(entries[4].clothing.maps))assert.ok(!rows.has(hash(map.bytes)))

  const large=editor()
  const heavy=['A','B','C'].map((name,i)=>entry('WI_'+name,{maps:{baseColor:png(i+1,40e6),normal:null,orm:null}}))
  const out=await add(large,heavy)
  assert.equal(large.s.wardrobe.items.length,2)
  assert.equal(rows.size,2)
  assert.match(out.rows.at(-1).reason,/under 100 MB/)
})

test('a failed reading names every item with its reason and leaves the project',async()=>{
  const ctx=editor(),before=structuredClone(ctx.s)
  const result=await add(ctx,[entry('WI_A'),entry('WI_B')],
    {read:async()=>{throw Object.assign(Error('Allow unpacking first.'),{code:'decompressor'})}})
  assert.deepEqual(reasons(result),[['A','not-applied','Allow unpacking first.'],['B','not-applied','Allow unpacking first.']])
  assert.deepEqual(result.used,[])
  assert.deepEqual(ctx.s,before)
  assert.deepEqual(ctx.undo,[])
})

// Every wait before it is too late to skip.
for(const at of ['reading','layout','fit','building','hashing','next garment'])
  test('skipping while '+at+' leaves the project and stores nothing',async t=>{
    const ctx=editor(),before=structuredClone(ctx.s),control=new AbortController(),skip=()=>control.abort()
    const entries=[entry('WI_A',{bodyMask:{}}),entry('WI_B')]
    const digest=crypto.subtle.digest
    if(at==='hashing'){
      crypto.subtle.digest=(...args)=>{skip();return digest.apply(crypto.subtle,args)}
      t.after(()=>{crypto.subtle.digest=digest})
    }
    let applied=false
    const result=await add(ctx,entries,{signal:control.signal,
      read:async()=>{
        if(at==='reading')skip()
        return {garments:entries}
      },
      deps:{
        template:async()=>{if(at==='layout')skip()},
        fit:async clothing=>{
          if(at==='fit')skip()
          return fit(clothing)
        }
      },
      onProgress:text=>{
        if(at==='building'&&text.endsWith('Building the garment…'))skip()
        if(at==='next garment'&&text.startsWith('Garment 2'))skip()
      },
      onApply:()=>{applied=true}})
    assert.deepEqual(reasons(result),['A','B'].map(name=>[name,'not-applied','The clothing was skipped.']))
    assert.deepEqual(result.used,[])
    assert.deepEqual(ctx.s,before)
    assert.equal(ctx.undo.length+rows.size,0)
    assert.ok(!applied)
  })

test('nothing is written to a project which changed meanwhile',async()=>{
  for(const [at,change] of [['reading','project'],['fit','project'],['fit','body'],['fit','surface'],['end','project']]){
    const ctx=editor(),other=project('neutral'),before=structuredClone(ctx.s),start=ctx.s
    const swap=()=>{
      if(change==='project')ctx.s=other
      else if(change==='body')ctx.body=body()
      else ctx.model=model(box.map(v=>v*1.1))
    }
    const entries=[entry('WI_A')]
    if(at==='end'){
      // Between the end of the task and the edit.
      const task=ctx.task
      ctx.task=async(...args)=>{await task(...args);swap()}
    }
    const result=await add(ctx,entries,{
      read:async()=>{
        if(at==='reading')swap()
        return {garments:entries}
      },
      deps:{fit:async clothing=>{
        if(at==='fit')swap()
        return fit(clothing)
      }}})
    assert.deepEqual(reasons(result),[['A','not-applied','The open project changed.']],at+' '+change)
    assert.deepEqual([start,other.wardrobe,ctx.undo.length],[before,undefined,0],at+' '+change)
  }
})

test('a project opened before the step began gets no clothing',async()=>{
  const ctx=editor(),start=ctx.s,other=project('neutral'),before=structuredClone(start),kept=structuredClone(other)
  ctx.s=other
  const result=await add(ctx,[entry('WI_A')],{start,read:()=>assert.fail('read')})
  assert.deepEqual(reasons(result),[['A','not-applied','The open project changed.']])
  assert.deepEqual([start,other,ctx.s===other,ctx.undo.length],[before,kept,true,0])
})

test('the UV, the weights and the hidden skin of the fit reach the project',async()=>{
  const ctx=editor(),mask={restored:0,hidden:{count:8,bits:Buffer.from([0b10110001]).toString('base64')}}
  await add(ctx,[entry('WI_Shirt')],{deps:{fit:async clothing=>{
    const count=clothing.worn.length/3
    return {...await fit(clothing),mask,skin:{joints:['a','b'],bindJoints:[0,.9,0, 0,1.4,0],influences:2,
      indices:Uint16Array.from({length:2*count},(_,i)=>i%2),
      weights:Float32Array.from({length:2*count},(_,i)=>i%2?.75:.25)}}
  }}})
  const {parts:[{uv}],skin}=ctx.s.wardrobe.items[0].geometry
  assert.deepEqual(uv,[500,750, 500,750, 500,750, 500,750])
  assert.deepEqual(skin.hidden,mask.hidden)
  assert.deepEqual(Array.from(new Uint16Array(Uint8Array.from(Buffer.from(skin.weights,'base64')).buffer)),
    [16384,49151, 16384,49151, 16384,49151, 16384,49151])
})

test('a failed store, a failed draw and a body which cannot be a wearer cost the clothing only',async()=>{
  const store=editor(),before=structuredClone(store.s)
  full=true
  const unsaved=await add(store,[entry('WI_A'),{...item('WI_B'),reason:'Unreadable.'}])
  assert.deepEqual(reasons(unsaved),[['A','not-applied','Could not store the garment maps. Check browser storage space.'],
    ['B','not-applied','Unreadable.']])
  assert.deepEqual(store.s,before)

  const drawn=editor(),kept=structuredClone(drawn.s)
  drawn.draw=()=>{throw Error('lost context')}
  const failed=await add(drawn,[entry('WI_A')])
  assert.deepEqual(reasons(failed),[['A','not-applied','The garment could not be worn: Could not wear this garment.']])
  assert.deepEqual(drawn.s,kept)
  assert.equal(drawn.origin.state.wardrobe,undefined)
  assert.deepEqual(drawn.recovered,[])

  const small=editor({frame:model(box.map(v=>v*.2))})
  const refused=await add(small,[entry('WI_A')])
  assert.match(refused.rows[0].reason,/^The garment could not be worn: The wearer must stand upright/)
  assert.equal(small.s.wardrobe,undefined)
  assert.equal(rows.size,0)
})

test('nothing runs during another task',async()=>{
  const ctx=editor()
  ctx.loading=true
  const result=await add(ctx,[entry('WI_A')],{read:()=>assert.fail('read')})
  assert.deepEqual(reasons(result),[['A','not-applied','The garment could not be worn: Another task is running.']])
})

test('the worn project is saved and read again with its maps',async()=>{
  const ctx=editor()
  await add(ctx,[entry('WI_A'),entry('WI_B')])
  const stored=new Map(rows),archive=await bundle(ctx.s)
  rows.clear()
  const restored=await readProject(archive)
  assert.deepEqual(restored.wardrobe.items.map(x=>[x.name,x.regions.whole.material,x.author,x.baseCoverage]),
    ctx.s.wardrobe.items.map(x=>[x.name,x.regions.whole.material,x.author,x.baseCoverage]))
  assert.deepEqual(rows,stored)
})
