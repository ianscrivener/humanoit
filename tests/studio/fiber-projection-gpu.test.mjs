import test from 'node:test'
import assert from 'node:assert/strict'
import {projectFibers,receiverBounds} from '../../src/studio/fiber-projection.js'
import {projectionQueue} from '../../src/studio/fiber-projection-gpu.js'

const surface={
  index:{array:[0,1,2,0,2,3,4,5,6,4,6,7]},
  attributes:{
    uv:{array:[0,0,.5,0,.5,1,0,1, .5,0,1,0,1,1,.5,1]},
    position:{array:[0,0,0,.008,0,0,.008,.008,0,0,.008,0,
      .02,0,0,.028,0,0,.028,.008,0,.02,.008,0]}
  }
}
const strand=(x,y,r=.045,alpha=1)=>({points:[
  {x,y,z:.6,r,alpha,t:0,pigment:[.1,.2,.3]},
  {x:x+4,y:y+1.15,z:.05,r:r*.3,alpha,t:1,pigment:[.3,.2,.1]}
]})
const hairs=[strand(1,3),strand(22,2),strand(1.5,3.1,.08,.61)]
const project=(receiver,options={})=>projectFibers(surface,hairs,{size:64,mode:'both',reach:1,receiver,...options})

function samples(atlas){
  const result=[]
  atlas.each((b,i,x,y)=>result.push([x,y,b.segment[i],b.depth[i],b.coverage[i],b.opacity[i],b.t[i],...b.blend.slice(i*5,i*5+5)]))
  return result
}

test('UDIM selection and an arbitrary subwindow preserve the source footprint and density',()=>{
  const full=project(1001),body=project(1002)
  assert.deepEqual(samples(full),samples(project()))
  assert.ok(samples(full).length>0&&samples(body).length>0)
  assert.ok(samples(full).every(p=>p[2]!==2))
  assert.ok(samples(body).every(p=>p[2]===2))
  const crop=project([.125,.25,.375,.75],{size:32})
  const visible=samples(full).filter(([x,y])=>x>=16&&x<48&&y>=16&&y<48)
  assert.equal(samples(crop).length,visible.length)
  crop.each((b,i,x,y)=>{
    const other=full.get(x+16,y+16),j=((y+16)%32)*32+(x+16)%32
    assert.equal(b.segment[i],other.segment[j])
    assert.ok(Math.abs(b.coverage[i]-other.coverage[j])<1e-6)
    assert.ok(Math.abs(b.depth[i]-other.depth[j])<1e-6)
  })
  assert.ok(visible.some(p=>p[4]>0&&p[4]<.5))
  for(const invalid of [1003,[],[1,0,0,1],[0,NaN,1,1]])assert.throws(()=>receiverBounds(invalid),/receiver UV/)
  assert.throws(()=>project(1001,{backend:'unknown'}),/projection/)
})

test('headless unavailable GPU recomputes the same ordered pigment, depth and opacity',()=>{
  const fallback=project(1001,{backend:'gpu',padding:3})
  assert.equal(fallback.projection.backend,'cpu')
  assert.match(fallback.projection.reason,/WebGL2/)
  assert.deepEqual(samples(fallback),samples(project(1001,{padding:3})))
})

function rays(open){
  const calls=[],queue=projectionQueue(-1,1,open)
  for(let i=0;i<8;i++)queue.submit(i,0,0,0,0,0,0,0,0,1,(t,depth)=>calls.push([i,t,depth]))
  queue.flush()
  queue.dispose()
  return {calls,stats:queue.stats}
}

test('failed feedback halves dispatches twice and commits only complete ordered batches',()=>{
  let released=0
  const sizes=[]
  const {calls,stats}=rays(()=>({
    draw(input,result,offset,count){
      sizes.push(count)
      if(count>2)throw Error('Dispatch too large')
      for(let i=offset;i<offset+count;i++){
        result[3*i]=i===4?-1:input[10*i]/8
        result[3*i+1]=.5
      }
    },dispose(){released++}
  }))
  assert.deepEqual(sizes,[8,4,2,2,2,2])
  assert.equal(stats.retries,2)
  assert.equal(stats.rays,7)
  assert.equal(stats.refined,1)
  assert.equal(released,1)
  assert.deepEqual(calls,Array.from({length:8},(_,i)=>i===4?[4,undefined,undefined]:[i,i/8,.5]))
})

test('an unrecoverable readback falls back once without accepting stale GPU data',()=>{
  let attempts=0,released=0
  const {calls,stats}=rays(()=>({
    draw(){attempts++;throw Error('Context lost')},
    dispose(){released++}
  }))
  assert.equal(attempts,3)
  assert.equal(released,1)
  assert.equal(stats.backend,'cpu')
  assert.equal(stats.reason,'Context lost')
  assert.deepEqual(calls,Array.from({length:8},(_,i)=>[i,undefined,undefined]))
})
