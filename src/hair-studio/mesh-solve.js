// Each solve owns one cancellable worker. On non-isolated hosts the solver
// runs single-threaded inside that worker, without opening another window.
export async function meshSolve(mesh,params,progress,signal){
  if(signal.aborted)throw Error('Solve cancelled')
  const worker=new Worker(import.meta.env.BASE_URL+'hair-solver/solver-worker.js?v=anyhair-1.3.0-77e1a58-h1',{type:'module'})
  let timer,cancel
  try{
    return await new Promise((resolve,reject)=>{
      const fail=message=>reject(Error(message))
      cancel=()=>fail('Solve cancelled')
      signal.addEventListener('abort',cancel)
      window.addEventListener('pagehide',cancel)
      timer=setTimeout(()=>fail('Hair solve timed out. Try a simpler mesh.'),180000)
      worker.onmessage=({data})=>{
        if(data.type==='progress')progress(data.percent)
        if(data.type==='done')resolve(data.groom)
        if(data.type==='error')fail(data.error)
      }
      worker.onmessageerror=()=>fail('Could not transfer the hair mesh.')
      worker.onerror=e=>fail(e.message||'Could not start the hair solver. Check your connection and try again.')
      const transfers=[mesh.positions.buffer,mesh.indices.buffer]
      if(mesh.triangleUv)transfers.push(mesh.triangleUv.buffer,mesh.baseColorTex.rgba8.buffer)
      worker.postMessage({id:1,mesh,params},transfers)
    })
  }finally{
    clearTimeout(timer)
    signal.removeEventListener('abort',cancel)
    window.removeEventListener('pagehide',cancel)
    worker.terminate()
  }
}
