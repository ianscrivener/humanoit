// WebGLRenderer rebuilds its caches before our restored listener runs. Never
// reload or replace an open document to recover a viewport.
export function graphicsRecovery(renderer,{safe=false,report,cancel,redraw}){
  const canvas=renderer.domElement,previous=renderer.debug.onShaderError
  let state=safe?'safe':'full',restored=false,pending
  const blocked=()=>state!=='full'&&state!=='safe'
  function stop(next){
    state=next
    cancel()
    if(pending!=null)cancelAnimationFrame(pending)
    pending=null
  }
  function lost(event){
    event.preventDefault()
    stop('lost')
    report('lost')
  }
  function fallback(reason){
    // Never start a second draw inside Three's program linker. A single
    // frame can report a failure for every material in the scene.
    stop('pending')
    pending=requestAnimationFrame(()=>{
      pending=null
      cancel()
      if(renderer.getContext().isContextLost())return
      state='safe'
      report(reason)
      try{redraw()}catch(e){
        stop('failed')
        report('failed')
        console.error(e)
      }
    })
  }
  function restore(){
    if(state!=='lost')return
    if(restored){
      stop('failed')
      report('failed')
      return
    }
    restored=true
    fallback('restored')
  }
  function shaderError(gl,program,vertex,fragment){
    if(gl.isContextLost())return
    // Three delegates its entire error report to this hook. Preserve the
    // marker used by shader QA and diagnostic details even for later links.
    const material=renderer.info.programs.find(p=>p.program===program)
    console.error('THREE.WebGLProgram: Shader Error',material?.type,material?.name,
      'VALIDATE_STATUS',gl.getProgramParameter(program,gl.VALIDATE_STATUS),
      gl.getProgramInfoLog(program),gl.getShaderInfoLog(vertex),gl.getShaderInfoLog(fragment))
    if(blocked())return
    if(state==='safe'){
      stop('failed')
      report('failed')
    }else fallback('shader')
  }
  canvas.addEventListener('webglcontextlost',lost)
  canvas.addEventListener('webglcontextrestored',restore)
  renderer.debug.onShaderError=shaderError
  if(safe)report('safe')
  return {
    get safe(){return state==='safe'},
    get blocked(){return blocked()||renderer.getContext().isContextLost()},
    dispose(){
      stop('disposed')
      renderer.debug.onShaderError=previous
      canvas.removeEventListener('webglcontextlost',lost)
      canvas.removeEventListener('webglcontextrestored',restore)
    }
  }
}
