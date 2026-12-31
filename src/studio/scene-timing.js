// Opt-in, local-only CPU/wall-clock diagnostics. Synchronous scope never
// survives an await: asynchronous operations pass their trace explicitly.
// No GPU fences, extra renders, shader warmups, storage writes or telemetry.
let enabled=false,active=null,history=[],sequence=0
const limit=30,round=n=>Math.round(n*100)/100
const now=()=>performance.now()

function scope(trace,parent,fn){
  if(!trace)return fn()
  const previous=active
  active={trace,parent}
  try{return fn()}finally{active=previous}
}
function settle(result,finish){
  if(result&&typeof result.then==='function')return Promise.resolve(result).then(
    value=>{finish('ok');return value},
    error=>{finish('failed');throw error})
  finish('ok')
  return result
}
export function sceneAction(action,details,fn){
  if(!enabled)return fn(null)
  const trace={id:++sequence,action,details,start:now(),next:0,phases:[]}
  const finish=status=>{
    const {start,next,...report}=trace
    if(status==='ok'&&report.phases.some(phase=>phase.status==='failed'))status='failed'
    const result={...report,status,totalMs:round(now()-start),
      phases:report.phases.sort((a,b)=>a.id-b.id)}
    history.push(result)
    if(history.length>limit)history.shift()
    // The next browser frame is a scheduling signal, not a GPU fence or
    // proof of presentation. Skip hidden tabs, where RAF is throttled.
    if(typeof requestAnimationFrame==='function'&&typeof document!=='undefined'&&!document.hidden){
      const finished=now()
      requestAnimationFrame(()=>{result.nextAnimationFrameDelayMs=round(now()-finished)})
    }
    // One compact line per action; the JSON export retains all nested spans.
    console.info('[Humanoit Scene Timing]',result.action,result.totalMs+' ms',result.status)
  }
  try{return settle(scope(trace,null,()=>fn(trace)),finish)}
  catch(error){finish('failed');throw error}
}
export function traceSpan(trace,label,fn){
  if(!trace)return fn()
  const id=++trace.next,start=now(),parent=active?.trace===trace?active.parent:null
  const finish=status=>trace.phases.push({id,parent,label,startMs:round(start-trace.start),
    durationMs:round(now()-start),status})
  try{return settle(scope(trace,id,fn),finish)}
  catch(error){finish('failed');throw error}
}
export const sceneTrace=()=>active?.trace??null
export function sceneTimingFailure(label){
  const trace=sceneTrace()
  if(!trace)return
  trace.phases.push({id:++trace.next,parent:active.parent,label,startMs:round(now()-trace.start),durationMs:0,status:'failed'})
}
export const sceneSpan=(label,fn)=>traceSpan(sceneTrace(),label,fn)
export function traceNote(trace,label,details){
  if(!trace)return
  const id=++trace.next,parent=active?.trace===trace?active.parent:null
  trace.phases.push({id,parent,label,startMs:round(now()-trace.start),durationMs:0,details})
}
// Export only counts. In particular, a net program-count change is NOT a
// measurement of shader compile time, and CPU render time is NOT GPU time.
export function renderSceneCounters(renderer,fn){
  const trace=sceneTrace()
  if(!trace)return fn()
  const read=()=>({programs:renderer.info?.programs?.length??null,
    textures:renderer.info?.memory?.textures??null,
    geometries:renderer.info?.memory?.geometries??null})
  const before=read()
  try{return sceneSpan('render CPU submission (first draw)',fn)}
  finally{traceNote(trace,'renderer counters',{before,after:read()})}
}
export const sceneTiming={
  enable(){enabled=true;return 'Scene timing enabled.'},
  disable(){enabled=false;return 'Scene timing disabled.'},
  clear(){history=[]},
  report(){return JSON.stringify({schemaVersion:1,clock:'performance.now wall-clock milliseconds; nested phases overlap; nextAnimationFrameDelayMs is browser scheduling only; deferred GPU/refinement work is not timed',actions:history},null,2)},
  latest(){return JSON.parse(sceneTiming.report()).actions.at(-1)??null}
}
// DevTools access; disabled on every fresh page load. No project setting.
if(typeof window!=='undefined')window.humanoitSceneTiming=sceneTiming
