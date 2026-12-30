import test from 'node:test'
import assert from 'node:assert/strict'
import {dressForm} from '../../scripts/clothing-cards/form.mjs'
import {addGarmentPreset} from '../../src/clothing/atelier.js'
import {createLayer} from '../../src/clothing/layers.js'
import {libraryCache} from '../../src/clothing/library-cache.js'
import {fitLibraryPiece} from '../../src/clothing/library-fit.js'

const piece=id=>addGarmentPreset({look:{}},id)

function fixture(t){
  const {body,frame:model}=dressForm(),n=model.positions.length/3
  // Give the synthetic block a single rigid root for pressure binding.
  model.restPositions=model.positions.slice()
  model.skin={offsets:Uint32Array.from({length:n+1},(_,i)=>i),
    jointIds:new Uint16Array(n),weights:new Float32Array(n).fill(1)}
  // A single, manually advanced worker lets the tests deliver a response
  // after edits, cancellation or replacement, without timing assumptions.
  const jobs=[]
  const cache=libraryCache(()=>({
    postMessage(input){
      const {session,item,stretch,positions}=structuredClone(input)
      if(session)this.fit={...session,support:{triangles:session.body.triangles}}
      const fit=this.fit
      jobs.push({worker:this,item,session,finish:()=>{
        const request=positions?{...fit,frame:{...fit.frame,positions}}:fit
        this.onmessage({data:fitLibraryPiece(request,item,stretch)})
      }})
    },
    terminate(){this.stopped=true}
  }),1)
  t.after(cache.clear)
  const prepare=(items,frame)=>cache.prepare(body,model,items,frame)
  const read=(item,frame=model)=>cache.read(body,model,frame,item)
  return {body,model,cache,jobs,prepare,read}
}

// Compare the actual layer outputs and the contact interpolation used
// while dragging a body control, independently of the worker implementation.
function compareLayers({body,model,cache},item,frame=model){
  const make=prepared=>createLayer(body,item,frame,0,()=>model,undefined,prepared)
  let reads=0
  const live=make(),prepared=make((...args)=>{reads++;return cache.read(...args)})
  try{
    for(const layer of [live,prepared])layer.update(frame,item,0)
    assert.equal(reads,1)
    const [a,b]=[live,prepared].map(layer=>layer.group.children[0].geometry)
    assert.deepEqual(a.groups,b.groups)
    assert.deepEqual(a.index.array,b.index.array)
    for(const key of Object.keys(a.attributes))
      assert.deepEqual(a.attributes[key].array,b.attributes[key].array,key)
    if(live.previewSurface){
      const delta=model.positions.map((_,i)=>(i%13)*.00025)
      for(const layer of [live,prepared])layer.previewSurface({delta,scale:1})
      assert.ok(a.attributes.position.array.some((v,i)=>v!==live.positions[i]))
      assert.deepEqual(a.attributes.position.array,b.attributes.position.array)
    }else{
      assert.equal(prepared.bakeInput().key,live.bakeInput().key)
    }
  }finally{live.dispose();prepared.dispose()}
}

test('a worker fit matches live stretch contacts and the unbaked pullover cut',async t=>{
  const f=fixture(t),band=piece('velvetBand'),knit=piece('knitCrew')
  const pending=f.prepare([band,knit,{...piece('glasses'),visible:false},piece('tights')])
  f.jobs[0].finish()
  f.jobs[1].finish()
  await pending
  assert.equal(f.jobs.length,2)
  assert.equal(f.jobs[0].worker,f.jobs[1].worker)
  assert.ok(!f.jobs[1].session)
  for(const item of [band,knit]){
    assert.ok(f.read(item).base)
    compareLayers(f,item)
  }
  assert.ok(f.read(band).contacts)
  assert.ok(!f.read(knit).contacts)
})

test('the library fits headwear without a waist tape and skips only unavailable pieces',async t=>{
  const f=fixture(t),hat=piece('beanie')
  delete f.model.tapes
  delete f.body.landmarks.left.hinge
  const pending=f.prepare([piece('plaidDress'),hat,piece('glasses')])
  assert.equal(f.jobs.length,1)
  assert.equal(f.jobs[0].item.type,'beanie')
  f.jobs[0].finish()
  await pending
  compareLayers(f,hat)
})

test('recoloring and reusing a piece never share mutable fit buffers',async t=>{
  const {prepare,jobs,read}=fixture(t),a=piece('velvetBand'),b=piece('velvetBand')
  b.regions.whole.material.color='#abcdef'
  const first=prepare([a]),second=prepare([b])
  assert.equal(jobs.length,1)
  assert.deepEqual(Object.keys(jobs[0].item.regions.whole),['fit'])
  jobs[0].finish()
  await Promise.all([first,second])
  const buffers=({base,contacts,cut})=>[base,contacts,cut.uv,cut.occlusion]
  const saved=buffers(read(a)).map(array=>array.slice())
  for(const array of buffers(read(b)))array.fill(-42)
  assert.deepEqual(buffers(read(a)),saved)
  b.regions.whole.fit.height++
  assert.ok(!read(b))
})

test('in-place changes to pose, skin bindings or waist samples invalidate a fit',async t=>{
  const {prepare,model,jobs,read}=fixture(t),item=piece('velvetBand')
  const pending=prepare([item])
  jobs[0].finish()
  await pending
  const {restPositions,positions,joints,rotations,skin,tapes}=model
  const inputs={restPositions,positions,joints,rotations,...skin,waist:tapes.waist.samples[0]}
  for(const [key,buffer] of Object.entries(inputs)){
    const previous=buffer[0]
    buffer[0]++
    assert.ok(!read(item),key)
    buffer[0]=previous
    assert.ok(read(item))
  }
  // The next job has to receive the updated measurements as well.
  tapes.waist.samples[0][3]+=.125
  const next=prepare([item])
  assert.ok(jobs[0].worker.stopped)
  assert.deepEqual(jobs[1].session.ref.tapes.waist.samples,tapes.waist.samples)
  jobs[1].finish()
  await next
  assert.ok(read(item).base)
})

test('changing pressure keeps the cut but discards the stale projection and contacts',async t=>{
  const f=fixture(t),item=piece('velvetBand')
  const frame={...f.model,positions:f.model.positions.map((v,i)=>i%3?v:v+.003)}
  const pending=f.prepare([item],frame)
  f.jobs[0].finish()
  await pending
  assert.ok(f.read(item,frame).contacts)
  compareLayers(f,item,frame)
  frame.positions[0]+=.01
  const stale=f.read(item,frame)
  assert.ok(stale.cut&&!stale.base&&!stale.contacts)
  compareLayers(f,item,frame)
})

test('a pressure pass that left the skin unchanged retains the exact reference cut',async t=>{
  const f=fixture(t),item=piece('velvetBand')
  const frame={...f.model,positions:f.model.positions.slice()}
  const pending=f.prepare([item],frame)
  f.jobs[0].finish()
  await pending
  assert.ok(f.read(item,frame).base)
  compareLayers(f,item,frame)
})

test('pressured and ordinary fits coexist and both can be worn again without new jobs',async t=>{
  const {model,prepare,jobs,read}=fixture(t),item=piece('velvetBand')
  const pressure={...model,positions:model.positions.map((v,i)=>i%3?v:v+.001)}
  const first=prepare([item],pressure),next=prepare([item])
  jobs[0].finish()
  await first
  assert.ok(!read(item)?.base)
  const pressed=read(item,pressure).base
  jobs[1].finish()
  await next
  const ordinary=read(item).base
  assert.ok(ordinary.some((v,i)=>v!==pressed[i]))
  const again=prepare([item],{...pressure,positions:pressure.positions.slice()})
  const unchanged=prepare([item],{...model,positions:model.positions.slice()})
  assert.equal(jobs.length,2)
  await Promise.all([again,unchanged])
  assert.deepEqual(read(item,pressure).base,pressed)
  assert.deepEqual(read(item).base,ordinary)
})

test('a superseded pressure result cannot satisfy a newer pressure request',async t=>{
  const {model,prepare,jobs,read}=fixture(t),item=piece('velvetBand')
  const frame={...model,positions:model.positions.map((v,i)=>i%3?v:v+.001)}
  const first=prepare([item],frame)
  frame.positions[0]+=.01
  const next=prepare([item],frame)
  jobs[0].finish()
  await first
  assert.ok(!read(item,frame)?.base)
  jobs[1].finish()
  await next
  assert.ok(read(item,frame).contacts)
})

test('a queued job keeps the fit matching the key at enqueue time',async t=>{
  const {prepare,jobs,read}=fixture(t),band=piece('velvetBand')
  const first=prepare([piece('glasses')]),next=prepare([band])
  const height=band.regions.whole.fit.height
  band.regions.whole.fit.height++
  jobs[0].finish()
  assert.equal(jobs[1].item.regions.whole.fit.height,height)
  jobs[1].finish()
  await Promise.all([first,next])
  assert.ok(!read(band))
  assert.ok(read(piece('velvetBand')))
})

test('clearing resolves active and queued requests and ignores a late reply',async t=>{
  const {prepare,cache,jobs,read}=fixture(t),item=piece('velvetBand')
  const first=prepare([item]),queued=prepare([piece('glasses')])
  cache.clear()
  await Promise.all([first,queued])
  assert.ok(jobs[0].worker.stopped)
  const retry=prepare([item])
  jobs[0].finish()
  assert.ok(!read(item))
  jobs[1].finish()
  await retry
  assert.ok(read(item))
})

test('a failed worker releases the request and allows a fresh fit',async t=>{
  t.mock.method(console,'warn',()=>{})
  const {prepare,jobs,read}=fixture(t),item=piece('velvetBand')
  const pending=prepare([item])
  jobs[0].worker.onerror({message:'worker unavailable'})
  await pending
  assert.ok(jobs[0].worker.stopped)
  assert.ok(!read(item))
  const retry=prepare([item])
  jobs[1].finish()
  await retry
  assert.ok(read(item).base)
})
