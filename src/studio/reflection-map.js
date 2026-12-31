import {validReflection,reflectionTexture} from './reflection-texture.js'

// One off-thread renderer per stage, reused for consecutive jobs. Cache lookup
// runs before copying any large panorama. Superseded jobs never apply to a
// new selection; terminating them is preferable to queueing expensive maps.
export function reflectionWorker({makeWorker=()=>new Worker(new URL('./reflection-worker.js',import.meta.url),{type:'module'})}={}){
  let worker,active,sequence=0
  function stop(error){
    if(active){clearTimeout(active.timer);const {reject}=active;active=null;reject(error)}
    worker?.terminate();worker=null
  }
  function cancel(){stop(new DOMException('Reflection request superseded.','AbortError'))}
  function generate({key,source,width,onProgress}){
    if(active)cancel()
    return new Promise((resolve,reject)=>{
      const id=++sequence
      let mainSourceCopyMs=0
      const fail=error=>stop(error)
      try{
        worker??=makeWorker()
        active={id,resolve,reject,timer:setTimeout(()=>fail(Error('Reflection generation timed out.')),180000)}
        worker.onerror=event=>fail(Error(event.message||'Reflection worker failed.'))
        worker.onmessageerror=()=>fail(Error('Invalid reflection worker response.'))
        worker.onmessage=({data:message})=>{
          if(active?.id!==id||message.id!==id)return
          try{
            if(message.type==='progress'){onProgress?.(message.phase);return}
            if(message.type==='source'){
              // Keep the live backdrop's buffer owned by the editor.
              const start=performance.now(),image=source.image,pixels=image.data.slice()
              mainSourceCopyMs=performance.now()-start
              worker.postMessage({type:'source',id,pixels,width:image.width,height:image.height,
                textureType:source.type,colorSpace:source.colorSpace,flipY:source.flipY},[pixels.buffer])
              return
            }
            if(message.type==='error')throw Error(message.error)
            if(message.type!=='done'||!validReflection(message.entry,width))throw Error('Invalid reflection worker result.')
            clearTimeout(active.timer);active=null
            resolve({texture:reflectionTexture(message.entry,width),timings:{...message.timings,mainSourceCopyMs},cache:message.cache})
          }catch(error){fail(error)}
        }
        worker.postMessage({type:'start',id,key,width})
      }catch(error){if(active)fail(error);else reject(error)}
    })
  }
  return {generate,cancel,dispose:cancel}
}
