import test from 'node:test'
import assert from 'node:assert/strict'
import {trackCamera,trackVideo} from '../../src/app/performance-media.js'

test('late camera permission is released before preview starts and never requests audio',async()=>{
  const control=new AbortController()
  let stops=0,granted
  const video={play:()=>assert.fail('Cancelled capture must not play')}
  const devices={getUserMedia:async options=>{
    assert.equal(options.audio,false)
    assert.equal(options.video.facingMode,'user')
    return new Promise(resolve=>granted=resolve)
  }}
  const pending=trackCamera(devices,video,null,control.signal)
  control.abort()
  granted({getTracks:()=>[{stop(){stops++}}]})
  await assert.rejects(pending,{name:'AbortError'})
  assert.equal(stops,1)
  assert.equal(video.srcObject,null)
})

test('denied camera, missing camera and media failure leave no running tracks',async()=>{
  const {signal}=new AbortController()
  await assert.rejects(trackCamera(null,{},null,signal),/camera access/i)
  await assert.rejects(trackCamera({getUserMedia(){throw Error('denied')}},{},null,signal),/denied/)
  let stops=0
  const devices={getUserMedia:async()=>({getTracks:()=>[{stop(){stops++}}]})}
  const video={play:async()=>{throw Error('no signal')}}
  await assert.rejects(trackCamera(devices,video,null,signal),/no signal/)
  assert.equal(stops,1)
  assert.equal(video.srcObject,null)
})

test('video seek cancellation removes the source and stops sampling',async()=>{
  const control=new AbortController()
  class FakeVideo extends EventTarget{
    duration=1
    set src(url){this.url=url;this.dispatchEvent(new Event('loadeddata'))}
    set currentTime(time){this.dispatchEvent(new Event('seeked'))}
    removeAttribute(key){this.removed=key}
    load(){this.loaded=true}
  }
  const video=new FakeVideo(),seen=[]
  const file=new Blob(['synthetic'],{type:'video/mp4'})
  await assert.rejects(trackVideo(file,video,(_,t)=>t,control.signal,(t,sample)=>{
    assert.equal(t,sample)
    seen.push(t)
    if(seen.length===3)control.abort()
  }),{name:'AbortError'})
  assert.deepEqual(seen,[0,1/30,2/30])
  assert.equal(video.removed,'src')
  assert.equal(video.loaded,true)
})
