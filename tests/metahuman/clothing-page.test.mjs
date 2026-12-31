// The page side of the fit of a garment. Synthetic only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {fitClothingInWorker} from '../../src/app/metahuman-clothing-fit.js'

// The page yields between poses, so the message follows some macrotasks later.
async function sent(worker){
  while(!worker.message)await new Promise(resolve=>setTimeout(resolve))
}

// A character whose poser gives the same buffers every time, as the real one does.
function page({signal,settings,check,posed,template,bodyMask,post}={}){
  const archive=new ArrayBuffer(4096)
  const view=(Type,at,length)=>new Type(archive,at,length)
  const buffers={positions:new Float32Array(3),joints:new Float32Array(3),rotations:new Float32Array(4),
    skinMatrices:new Float64Array(12)}
  const calls=[],progress=[]
  const worker={terminated:0,terminate(){this.terminated++},postMessage(message,transfer){
    post?.()
    this.message=structuredClone(message,{transfer})
  }}
  const createPoser=data=>{
    calls.push(data)
    return (rest,name,options)=>{
      calls.push({rest,name,options})
      for(const a of Object.values(buffers))a.fill(name.length)
      posed?.(name)
      return buffers
    }
  }
  const clothing={garment:{positions:view(Float32Array,0,9),skin:{indices:view(Uint16Array,64,4)}},
    skeleton:[{name:'root',translation:[0,0,0]}],maps:{big:1},bodyMask}
  const model={rest:{name:'rest'},positions:view(Float32Array,256,3),joints:view(Float32Array,300,3),
    rotations:view(Float32Array,320,4),restPositions:view(Float32Array,400,3),restJoints:view(Float32Array,420,3),
    restRotations:view(Float32Array,440,4),
    skin:{offsets:view(Uint32Array,500,2),jointIds:view(Uint32Array,520,1),weights:view(Float64Array,528,1),other:1}}
  const body={jointNames:['root'],parents:[-1],triangles:view(Uint32Array,600,3)}
  const done=fitClothingInWorker(clothing,{body,model,signal,settings,check,template,
    onProgress:text=>progress.push(text),deps:{createWorker:()=>worker,createPoser,headVertices:async()=>7}})
  return {done,worker,calls,progress,archive,buffers}
}

test('the page sends copies of the arrays and four poses, and no maps',async()=>{
  const {done,worker,calls,progress,archive,buffers}=page({settings:{correctives:false,custom:true,detail:{a:1}}})
  await sent(worker)
  const {clothing,model,poses,headVertices,authorMask,template}=worker.message
  assert.equal(headVertices,7)
  assert.deepEqual(Object.keys(clothing),['garment','skeleton'])
  assert.deepEqual([authorMask,template],[null,null])
  assert.deepEqual(Object.keys(model),['jointNames','triangles','restPositions','restJoints','restRotations','skin'])
  assert.deepEqual(Object.keys(model.skin),['offsets','jointIds','weights'])
  for(const a of [clothing.garment.positions,clothing.garment.skin.indices,model.triangles,model.restPositions,
    model.skin.weights,poses[0].positions])assert.equal(a.buffer.byteLength,a.byteLength)
  assert.equal(archive.byteLength,4096,'the editor keeps its arrays')
  assert.equal(buffers.positions.length,3)
  assert.deepEqual(poses.map(p=>[p.name,p.positions[0],p.skinMatrices?.[0]??null]),
    [['current',0,null],['t',1,1],['reach',5,5],['squat',5,5]])
  assert.equal(calls[0].poseSkin,null)
  assert.deepEqual(calls[1],{rest:{name:'rest'},name:'t',options:{correctives:false,detail:{a:1}}})

  worker.onmessage({data:{progress:'fit'}})
  worker.onmessage({data:{progress:'mask'}})
  worker.onmessage({data:{result:{positions:1}}})
  assert.deepEqual(await done,{positions:1})
  assert.deepEqual(progress,['Posing the character…','Fitting the garment…','Hiding covered skin…'])
  assert.equal(worker.terminated,1)
})

test('the map of the author and the layout of the body go along as copies',async()=>{
  const data=new Uint8Array(new ArrayBuffer(1024))
  const template={count:2,uv:new Float32Array(data.buffer,0,4),vertex:new Uint32Array(data.buffer,16,2),
    tex:new Uint32Array(data.buffer,24,2),faces:new Int32Array(data.buffer,32,4),name:'layout'}
  const {done,worker}=page({template,bodyMask:{width:1,height:1,data:data.subarray(64,65)}})
  await sent(worker)
  const {authorMask,template:layout}=worker.message
  assert.deepEqual([authorMask.width,authorMask.data.buffer.byteLength],[1,1])
  assert.deepEqual(Object.keys(layout),['count','uv','vertex','tex','faces'])
  assert.equal(data.buffer.byteLength,1024)
  worker.onmessage({data:{result:{}}})
  await done
})

test('cancel ends the Worker',async()=>{
  const control=new AbortController()
  const {done,worker}=page({signal:control.signal})
  await sent(worker)
  control.abort(Error('cancelled'))
  await assert.rejects(done,/cancelled/)
  assert.equal(worker.terminated,1)
})

test('a cancelled signal starts nothing',async()=>{
  const {done,worker}=page({signal:AbortSignal.abort(Error('cancelled'))})
  await assert.rejects(done,/cancelled/)
  assert.equal(worker.message,undefined)
})

test('every failure ends the Worker',async()=>{
  for(const [fail,text] of [
    [w=>w.onmessage({data:{error:'no neck'}}),/no neck/],
    [w=>w.onerror({preventDefault(){}}),/not enough memory/],
    [w=>w.onmessageerror({}),/not enough memory/]
  ]){
    const {done,worker}=page()
    await sent(worker)
    fail(worker)
    await assert.rejects(done,text)
    assert.equal(worker.terminated,1)
  }
  const {done,worker}=page({post:()=>{throw Error('cannot send')}})
  await assert.rejects(done,/cannot send/)
  assert.equal(worker.terminated,1)
})

test('between poses the page takes a cancel or a changed project, and starts no Worker',async()=>{
  for(const changed of [false,true]){
    const control=new AbortController(),names=[]
    let stale=false
    const {done,worker,archive}=page({signal:control.signal,
      check:()=>{if(stale)throw Error('changed')},
      // A macrotask of the page: a Promise would never let it run.
      posed:name=>{
        names.push(name)
        setTimeout(()=>{changed?stale=true:control.abort(Error('cancelled'))})
      }})
    await assert.rejects(done,changed?/changed/:/cancelled/)
    assert.deepEqual(names,['t'])
    assert.equal(worker.message,undefined)
    assert.deepEqual(new Uint8Array(archive),new Uint8Array(4096))
  }
})

test('a check which fails while the Worker runs ends it',async()=>{
  let stale=false
  const {done,worker}=page({check:()=>{if(stale)throw Error('changed')}})
  await sent(worker)
  stale=true
  worker.onmessage({data:{result:{}}})
  await assert.rejects(done,/changed/)
  assert.equal(worker.terminated,1)
})
