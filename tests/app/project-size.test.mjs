import test from 'node:test'
import assert from 'node:assert/strict'
import {strToU8,zipSync} from 'fflate'
import {library} from '../platform/digit-store.mjs'
import {project} from '../../src/app/models.js'
import {bundle,projectFiles,readProject} from '../../src/app/storage.js'
import {guides,N,settings} from '../../src/hair-studio/curves.js'
import {commitShape} from '../../src/hair-studio/shape-stroke.js'

test('a project with dense sculpt passes survives a portable save without dropping edits',async()=>{
  const state=project('neutral'),groom=settings('waves')
  Object.assign(state.look,{hair:'studio',groom})
  // Smoothing between strokes keeps each through-layer displacement table.
  for(let i=0;i<4;i++){
    if(i)groom.edits.push({op:'Smooth',t:.6,delta:[0,0,0],hits:[[0,.5]]})
    const hits=Array.from({length:guides},(_,id)=>[id,[1,...Array(3*(N-1)).fill(i+1)]])
    commitShape(groom,{op:'Shape',hits})
  }
  assert.ok(strToU8(JSON.stringify(state,null,2)).length>2e6)
  assert.ok(strToU8(JSON.stringify(state)).length<2e6)
  const reopened=await readProject(await bundle(state))
  assert.deepEqual(reopened.look.groom,groom)
})

test('small projects retain their formatting and compact output still obeys the byte limit',async()=>{
  const doc={preset:'neutral',look:{hair:'none'}}
  assert.deepEqual((await projectFiles(doc))['project.json'],strToU8(JSON.stringify(doc,null,2)))
  await assert.rejects(projectFiles({...doc,notes:'界'.repeat(700000)}),/local project budget/)
})

test('opening a bundled attachment hashes it once and only stores verified bytes',async t=>{
  const assets=library(t),state=project('neutral'),bytes=Uint8Array.of(1,2,3)
  const id=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex')
  state.attachments.referenceFront={id,name:'front.png',height:1,x:0,y:0,flip:false}
  const archive=data=>zipSync({'project.json':strToU8(JSON.stringify(state)),['assets/'+id]:data})
  const digest=t.mock.method(crypto.subtle,'digest')
  await readProject(archive(bytes))
  assert.equal(digest.mock.callCount(),1)
  assert.deepEqual(assets.get(id),bytes)

  assets.clear()
  await assert.rejects(readProject(archive(Uint8Array.of(1,2,4))),/attachment is incomplete/)
  assert.equal(assets.size,0)
})

test('project compression worker returns a portable archive over transferable buffers',async t=>{
  const {Worker}=await import('node:worker_threads')
  const {unzipSync}=await import('fflate')
  const original=globalThis.Worker
  t.after(()=>{if(original)globalThis.Worker=original;else delete globalThis.Worker})
  let transferred=false
  globalThis.Worker=class extends Worker{
    constructor(url){
      const code=`
        import {parentPort} from 'node:worker_threads'
        globalThis.self={postMessage:(data,transfer)=>parentPort.postMessage(data,transfer)}
        await import(${JSON.stringify(url.href)})
        parentPort.on('message',data=>self.onmessage({data}))
      `
      super(new URL('data:text/javascript,'+encodeURIComponent(code)))
      this.on('message',data=>this.onmessage({data}))
      this.on('error',()=>this.onerror())
    }
    postMessage(data,transfer){
      super.postMessage(data,transfer)
      transferred=transfer.length===2&&transfer.every(buffer=>buffer.byteLength===0)
    }
  }
  const archive=await bundle(project('neutral'),'data:image/jpeg;base64,/9j/2Q==')
  assert(transferred)
  assert.deepEqual(unzipSync(archive)['thumbnail.jpg'],Uint8Array.of(255,216,255,217))
  assert.equal((await readProject(archive)).preset,'neutral')
})
