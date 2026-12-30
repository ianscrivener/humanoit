import {calfReplay} from '../dynamics/calf-solid.js'

// A cold recorded volume needs one basis per binding. Keep only that job,
// not a pose. On completion the inspector paints the latest frame.
export function replayFit(refresh){
  let worker
  function cancel(){
    worker?.terminate()
    worker=null
  }
  function start(input,accept){
    if(worker)return true
    if(typeof Worker==='undefined')return false
    const {shape,finish}=calfReplay(input)
    try{
      const job=worker=new Worker(new URL('./calf-replay-worker.js',import.meta.url),{type:'module',name:'Calf skin projection'})
      function complete(data){
        if(worker!==job)return
        cancel()
        accept(finish(data))
        refresh()
      }
      job.onmessage=e=>complete(e.data)
      job.onerror=e=>{e.preventDefault();complete()}
      job.addEventListener('messageerror',job.onerror)
      job.postMessage(shape)
      return true
    }catch{
      cancel()
      return false
    }
  }
  return {start,cancel}
}
