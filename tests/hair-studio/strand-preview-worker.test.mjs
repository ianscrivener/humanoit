import test from 'node:test'
import assert from 'node:assert/strict'
import {N,stride} from '../../src/hair-studio/curves.js'
import {scalpField} from '../../src/hair-studio/scalp-field.js'
import {contactField} from '../../src/hair-studio/contact.js'
import {projectStrands} from '../../src/hair-studio/strand-reduction.js'
import {viewAxes} from '../../src/hair-studio/strand-visibility.js'

const guides=8,count=160
function source(finish,physics){
  const path=new Float32Array(count*N*4),info=new Float32Array(count*4)
  const choices=new Uint16Array(count*N),shape=new Float32Array(count*N*2),roots=new Float32Array(guides*2)
  for(let g=0;g<guides;g++){roots[g]=.004+.001*g;roots[guides+g]=1}
  for(let i=0;i<count;i++){
    const a=i*.7,r=.105
    let length=0
    for(let j=0;j<N;j++){
      const p=i*N+j,t=j/(N-1)
      const x=Math.sin(a)*(r+.02*t),y=1.69-.2*t-.05*Math.cos(a),z=Math.cos(a)*(r+.02*t)
      if(j)length+=Math.hypot(x-path[4*p-4],y-path[4*p-3],z-path[4*p-2])
      path.set([x,y,z,length],4*p)
      shape.set([j*.97,1],2*p)
      if(j<N-1)choices[p]=1|(1<<5)|(i%3?1<<9:0)
    }
    info.set([i%guides,(i*.37)%1,0,length],4*i)
  }
  let spans=0
  for(const c of choices)for(let m=c;m;m&=m-1)spans++
  const out=new Float32Array(guides*stride)
  for(let g=0;g<guides;g++)out.set(path.filter((_,k)=>k%4<3).subarray(g*stride,g*stride+stride),g*stride)
  const w=12,h=12,l=12,bytes=new Uint8Array(w*h*l*4).map((_,k)=>k%4?0:(k*7)%90)
  return {path,info,shape,roots,choices,spans,finish,physics,
    body:{positions:Float32Array.of(-.3,1.3,.09,.3,1.3,.09,0,1.62,.09),index:Uint16Array.of(0,1,2),
      inverse:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]},
    scalp:scalpField({anchor:new Float32Array(),triangles:[]}).data,contact:contactField([]).data,
    styled:{out,holds:new Float32Array(guides).fill(.3)},
    grid:{w,h,l,ox:-.15,oy:1.45,oz:-.15,scale:40,bytes}}
}

const finishA={tipFullness:.5,rootFade:.002,rootFeather:.015,radius:.00009,useTaper:true}
const finishB={...finishA,tipFullness:.8,radius:.00012}
const physicsA={stiffness:53,damping:16,wind:0},physicsB={stiffness:20,damping:40,wind:10}

const digest=value=>JSON.stringify(value,(_,v)=>ArrayBuffer.isView(v)?[v.constructor.name,...v]:v)

async function worker(){
  const messages=[],host={postMessage:(data,transfer)=>messages.push(structuredClone(data,{transfer}))}
  globalThis.self=host
  await import('../../src/hair-studio/strand-preview-worker.js?'+Math.random())
  const handler=host.onmessage
  return (data,generation)=>{
    globalThis.self=host
    messages.length=0
    handler({data:structuredClone({...data,generation})})
    assert.ok(messages.every(m=>m.generation===generation))
    return digest(messages.map(m=>({...m,generation:undefined})))
  }
}

const session=[{direction:[0,0,1],scale:1},{pass:0},{pass:1},{pass:2},{pass:3},{turnBudget:300,scale:1},{zoom:true,scale:.5},
  {direction:[.6,.2,.77],scale:.5},{pass:0},{pass:1},{pass:2},{pass:3}]

test('a settings update reproduces a freshly started preview worker',async()=>{
  const fresh=await worker(),reused=await worker()
  const expected=[fresh({source:source(finishB,physicsB),scale:1},1),...session.map(m=>fresh(m,1))]
  reused({source:source(finishA,physicsA),scale:1},1)
  for(const m of session.slice(0,5))reused(m,1)
  const {path,info,shape,choices,spans,grid,...update}=source(finishB,physicsB)
  const replies=[reused({update,scale:1},2),...session.map(m=>reused(m,2))]
  assert.ok(replies.join()===expected.join(),'the reused worker diverged from a fresh worker')
  assert.match(expected[0],/"kind":"orbit"/)
  assert.ok(expected.filter(m=>m.includes('Uint32Array')).length>=5)
  assert.notEqual(reused({source:source(finishA,physicsA),scale:1},3),expected[0])
})

test('cached rest positions give identical projections for every view',()=>{
  const input=source(finishA,physicsA),cached={...input,rest:{}}
  const skin={project(p,i,margin){if(p[i+2]<.1)p[i+2]+=margin*.5}}
  input.skin=cached.skin=skin
  for(const direction of [[0,0,1],[0,0,1],[1,0,0],[.3,-.5,.81],[0,1,0]]){
    const axes=viewAxes(direction)
    assert.deepEqual(projectStrands(cached,axes),projectStrands(input,axes))
  }
  assert.ok(cached.rest.px instanceof Float64Array)
  const delta=new Float32Array(guides*N*4).map((_,k)=>.001*Math.sin(k))
  assert.deepEqual(projectStrands(cached,viewAxes([0,0,1]),delta),projectStrands(input,viewAxes([0,0,1]),delta))
})

test('the preview keeps one worker across settings and ignores replies from the previous settings',async t=>{
  const {strandPreview}=await import('../../src/hair-studio/strand-preview.js')
  const saved=['Worker','requestAnimationFrame','cancelAnimationFrame'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  t.after(()=>{for(const [k,d] of saved)if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k]})
  const threads=[]
  globalThis.Worker=class{
    constructor(){this.posts=[];this.terminated=0;threads.push(this)}
    postMessage(data){this.posts.push(structuredClone(data))}
    terminate(){this.terminated++}
  }
  globalThis.requestAnimationFrame=()=>1
  globalThis.cancelAnimationFrame=()=>{}
  const image=data=>({image:{data}}),fibers={out:new Float32Array(4*stride),ids:new Uint16Array(4)}
  const input=source(finishA,physicsA)
  const u={gridOrigin:{value:{x:0,y:1,z:0}},extinction:{value:{image:{width:2,height:2,depth:2,data:new Uint8Array(32)}}},
    gridScale:{value:40},fiberPath:{value:image(input.path)},fiberInfo:{value:image(input.info)},fiberShape:{value:image(input.shape)},
    rootLengths:{value:{...image(input.roots),version:1}},tipFullness:{value:.5},rootFeather:{value:.015},finish:{value:{x:1}},
    rootFade:{value:.002},useTaper:{value:true}}
  const viewport={render(){},body:()=>input.body}
  const preview=strandPreview(fibers,guides*N,u,{choices:input.choices,spans:input.spans},input.styled,{data:input.scalp},{data:input.contact},viewport)
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  const axis={x:0,y:0,z:1},groom={stiffness:53,damping:16,wind:0}
  preview.select(axis,false,groom)
  await wait(5)
  assert.equal(threads.length,1)
  const [thread]=threads,first=thread.posts[0]
  assert.ok(first.source.path.length&&first.generation!==undefined)
  thread.onmessage({data:{kind:'orbit',plan:null,scale:1,generation:first.generation}})
  const job=thread.posts.at(-1)
  assert.ok(job.direction)
  u.finish.value.x=2
  preview.select(axis,false,groom)
  thread.onmessage({data:{kind:'portrait',plan:{words:new Uint32Array(2)},generation:job.generation}})
  await wait(200)
  assert.equal(threads.length,1)
  assert.equal(thread.terminated,0)
  const update=thread.posts.at(-1)
  assert.ok(update.update&&!update.source&&update.generation>job.generation)
  for(const key of ['path','info','shape','choices','grid'])assert.equal(update.update[key],undefined)
  assert.deepEqual(update.update.roots,input.roots)
  assert.equal(update.update.finish.radius,2)
  assert.deepEqual(update.update.physics,groom)
  preview.dispose()
  assert.equal(thread.terminated,1)
})
