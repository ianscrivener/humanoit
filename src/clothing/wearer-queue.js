import {fitForPreview} from './wearer-fit.js'

// One 40k garment can generate millions of steering weights. Run one fit
// at a time and reuse at most one binding during a series of body edits.
const waiting=new Set()
let running,worker,cached,timer
function release(){
  clearTimeout(timer)
  worker?.terminate()
  worker=cached=undefined
}

function start(){
  if(running||!waiting.size)return
  const job=running=waiting.values().next().value
  waiting.delete(job)
  clearTimeout(timer)
  if(worker&&job.previous!==cached)release()
  const fallback=error=>{
    if(running!==job)return
    console.warn('Finishing garment refit on the main thread.',error.message)
    job.cancel()
    job.apply(fitForPreview(job.input))
  }
  try{
    worker??=new Worker(new URL('./wearer-worker.js',import.meta.url),{type:'module'})
    worker.onmessage=({data})=>{
      if(running!==job)return
      cached=data.binding??cached
      worker.onmessage=worker.onerror=worker.onmessageerror=null
      running=undefined
      timer=setTimeout(release,30000)
      timer.unref?.()
      queueMicrotask(start)
      job.apply({positions:data.positions,binding:cached})
    }
    worker.onerror=worker.onmessageerror=fallback
    worker.postMessage(cached?{restPositions:job.input.model.restPositions}:job.input)
  }catch(error){fallback(error)}
}

export function queueWearerFit({geometry,points,triangles,body,model},previous,apply){
  const {jointNames,parents}=body
  const {offsets,jointIds,weights}=model.skin
  // The body solver reuses its buffers before the next job gets a turn.
  // The garment, original cut and skeleton topology stay immutable.
  const input={geometry:{wearer:geometry.wearer,skin:geometry.skin},points,triangles,
    body:{jointNames,parents,triangles:body.triangles},
    model:{restPositions:model.restPositions.slice(),skin:{
      offsets:offsets.slice(),jointIds:jointIds.slice(),weights:weights.slice()}}}
  const job={input,previous,apply,cancel(){
    waiting.delete(job)
    if(running!==job)return
    release()
    running=undefined
    queueMicrotask(start)
  }}
  waiting.add(job)
  queueMicrotask(start)
  return job.cancel
}
