import test from 'node:test'
import assert from 'node:assert/strict'
import {graphicsRecovery} from '../../src/studio/graphics-recovery.js'

function fixture(t,safe=false){
  const frames=new Map(),reports=[]
  let seq=0,draws=0,loss=false,cancels=0
  globalThis.requestAnimationFrame=fn=>{frames.set(++seq,fn);return seq}
  globalThis.cancelAnimationFrame=id=>frames.delete(id)
  t.after(()=>{delete globalThis.requestAnimationFrame;delete globalThis.cancelAnimationFrame})
  const errors=t.mock.method(console,'error',()=>{})
  const gl={isContextLost:()=>loss,getProgramParameter:()=>false,getProgramInfoLog:()=>'',getShaderInfoLog:()=>''}
  const canvas=new EventTarget()
  const renderer={domElement:canvas,info:{programs:[]},debug:{onShaderError:null},getContext:()=>gl}
  const watch=graphicsRecovery(renderer,{safe,report:name=>reports.push(name),redraw:()=>draws++,cancel:()=>cancels++})
  return {watch,reports,frames,renderer,errors,get draws(){return draws},get cancels(){return cancels},
    link(){renderer.debug.onShaderError(gl)},
    lose(){
      loss=true
      const event=new Event('webglcontextlost',{cancelable:true})
      canvas.dispatchEvent(event)
      return event.defaultPrevented
    },
    restore(){loss=false;canvas.dispatchEvent(new Event('webglcontextrestored'))},
    tick(){for(const [id,callback] of frames){frames.delete(id);callback()}}
  }
}
test('several failed links during the same draw trigger one simple redraw',t=>{
  const f=fixture(t)
  assert.equal(f.watch.safe,false)
  for(let i=0;i<9;i++)f.link()
  assert.equal(f.watch.blocked,true)
  assert.equal(f.frames.size,1)
  assert.equal(f.errors.mock.callCount(),9)
  assert.match(f.errors.mock.calls[0].arguments[0],/Shader Error/)
  assert.equal(f.draws,0)
  f.tick()
  assert.equal(f.watch.safe,true)
  assert.equal(f.watch.blocked,false)
  assert.deepEqual(f.reports,['shader'])
  assert.equal(f.draws,1)
  f.link();f.tick()
  assert.equal(f.watch.blocked,true)
  assert.equal(f.draws,1)
  assert.equal(f.reports.at(-1),'failed')
})
test('loss cancels pending recovery and waits for Three to restore the context',t=>{
  const f=fixture(t)
  f.link()
  assert.ok(f.lose())
  f.tick()
  assert.ok(f.cancels)
  assert.equal(f.draws,0)
  f.restore()
  assert.equal(f.watch.blocked,true)
  f.tick()
  assert.deepEqual(f.reports,['lost','restored'])
  assert.equal(f.draws,1)
  assert.equal(f.watch.safe,true)
  f.lose();f.restore();f.tick()
  assert.equal(f.draws,1)
  assert.equal(f.watch.blocked,true)
  assert.equal(f.reports.at(-1),'failed')
})
test('safe startup is effective before drawing and disposal removes the recovery hooks',t=>{
  const f=fixture(t,true)
  assert.equal(f.watch.safe,true)
  assert.deepEqual(f.reports,['safe'])
  f.lose();f.restore()
  f.watch.dispose()
  f.tick()
  assert.equal(f.draws,0)
  assert.equal(f.renderer.debug.onShaderError,null)
  assert.equal(f.lose(),false)
})
