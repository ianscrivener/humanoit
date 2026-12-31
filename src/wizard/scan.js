import {localFetch} from '../platform/companion.js'
import {readGLB} from '../conform/geometry.js'
import {reference} from './generation.js'
import {preferredModel} from '../app/provider-models.js'

// Only send approved fitting previews. The first sheet owns the canonical
// screen-left profile. Never duplicate or mirror it to invent a fourth view.
function views(state,nodeId){
  const {previews}=state.nodes
  if(!state.tripo)throw Error('Enable 3D scans in New Human before requesting a scan.')
  if(!['body','head'].includes(nodeId)||!state.started||state.paused||
    !['ready','working','error'].includes(state.nodes[nodeId].status)||
    !['done','approved'].includes(previews.status))throw Error('Finish the previews and resume fitting before requesting a scan.')
  const p=previews.outputs
  const inputs=nodeId==='body'?{front:p['body-front'],left:p['body-side'],back:p['body-back']}:
    {front:p['face-front'],left:p['face-side']}
  const ids=Object.values(inputs)
  if(ids.some(id=>!id||!Object.hasOwn(state.images,id))||new Set(ids).size!==ids.length)
    throw Error('Provide a different fitting preview for each view.')
  return inputs
}

// Restarting a poll, even after a reload, must not create a new paid task.
// The server keeps the task receipt. Chat and progress revisions are unrelated.
async function operationId(wizard,node,inputs){
  const key=new TextEncoder().encode(JSON.stringify([wizard,node,inputs]))
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',key))
  hash[6]=(hash[6]&15)|0x80
  hash[8]=(hash[8]&63)|0x80
  const hex=Array.from(hash.subarray(0,16),v=>v.toString(16).padStart(2,'0')).join('')
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
}

async function request(route,data,signal){
  signal.throwIfAborted()
  const response=await localFetch('wizard','/api/humanoit/wizard/'+route,{
    method:'POST',signal,redirect:'error',cache:'no-store',
    headers:{'X-Humanoit':'wizard','Content-Type':'application/json'},body:JSON.stringify(data)
  },{interactive:false})
  const type=response.headers.get('content-type')?.split(';')[0]
  if(response.ok&&route==='poll'&&type==='model/gltf-binary'){
    const bytes=new Uint8Array(await response.arrayBuffer())
    signal.throwIfAborted()
    // Use the same geometry-only decoder as fitting before writing to Projects.
    try{readGLB(bytes,{scan:true})}
    catch{throw Error('The downloaded scan does not contain a readable GLB surface.')}
    return bytes
  }
  const result=type==='application/json'?await response.json().catch(()=>null):null
  if(!response.ok||!result)throw Error(result?.error||'Cannot read the scan. Check Companion and the 3D provider settings.')
  return result
}

function wait(signal){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(signal.reason)}
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},5000)
    signal.addEventListener('abort',abort,{once:true})
  })
}

export async function scan({nodeId,state,imageUrl,signal,onProgress,scanId=crypto.randomUUID()}){
  const inputs=views(state,nodeId)
  const timeout=AbortSignal.timeout(20*60_000)
  signal=signal?AbortSignal.any([signal,timeout]):timeout
  const requestId=await operationId(state.id,nodeId,inputs)
  const images={}
  for(const [view,id] of Object.entries(inputs)){
    signal.throwIfAborted()
    images[view]=await reference(imageUrl(id),16*1024*1024)
  }
  const {task}=await request('scan',{requestId,images,nodeId,modelId:preferredModel('wizardMesh')},signal)
  if(typeof task!=='string'||!task)throw Error('Missing 3D job ID. Check the provider before resubmitting.')
  let previous
  for(;;){
    const result=await request('poll',{task},signal)
    if(result instanceof Uint8Array)
      return new File([result],'wizard-'+nodeId+'-'+scanId+'.glb',{type:'model/gltf-binary'})
    if(!Number.isFinite(result.progress))throw Error('Unexpected 3D job status.')
    const progress=Math.round(Math.max(0,Math.min(100,result.progress)))
    if(progress!==previous)await onProgress?.('3D '+nodeId+' scan · '+progress+'%')
    previous=progress
    await wait(signal)
  }
}

export async function saveScan(file,store,folderId,signal){
  signal?.throwIfAborted()
  const bytes=new Uint8Array(await file.arrayBuffer())
  signal?.throwIfAborted()
  if(!store||store.connected===false||store.id!==folderId)
    throw Error('The Projects folder changed. Reconnect the original folder to save this scan.')
  const saved=await store.saveGlb(file.name,bytes,folderId,signal)
  if(saved.file!==file.name||!saved.version)throw Error('Could not verify the saved scan in Projects.')
  return saved.file
}
