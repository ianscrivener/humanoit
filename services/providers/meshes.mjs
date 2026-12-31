import {authorize,meshModel,meshModels} from './models.mjs'
import {alibabaBase} from './images.mjs'
import {ProviderError,check,refusal,refused,read,request,trustedUrl} from './http.mjs'
import {replicate,replicateInput} from './replicate.mjs'

// 3D contract: one or more images in, one GLB out. submit() starts the paid job
// and returns the job ID of the provider. status() returns {progress}, {url} or
// {failed}. A new job never starts from a poll.
//
// views: [{view,mimeType,data}] in the order front, left, back, right.
// detail: 'high' for a head and 'standard' for a body or hair.

const nativeId=id=>typeof id==='string'&&/^[\w-]{6,120}$/.test(id)
const json={'Content-Type':'application/json'}
const uri=({mimeType,data})=>'data:'+mimeType+';base64,'+data
const order=['front','left','back','right']
const progress=value=>({progress:Number.isFinite(value)?Math.max(0,Math.min(100,value)):0})

// Request-level codes from developers.tripo3d.ai/en/docs/error-handling.md.
// Tripo documents no separate code for missing plan or model access.
const badKey='Tripo did not accept your API key. Check it in Settings → Tripo.'
const tripoCodes=new Map([
  [2,badKey],[1002,badKey],
  [2000,'Tripo is already running the maximum number of jobs for your account. Wait for one to finish and try again.'],
  [2008,'Tripo rejected these images under its content policy. Use different images.'],
  [2010,'Your Tripo account has insufficient credits. Top up your balance and try again.'],
  [2015,'Tripo no longer supports this model version. Update Humanoit or change the configured model.']
])
// The status alone decides the refusal. The body only selects a fixed message.
async function tripoRefusal(response){
  const {status}=response
  let code
  try{code=JSON.parse(await read(response,'Tripo',64e3)).code}catch{}
  return refused(tripoCodes.get(code)||(status===401?badKey:
    status===429?'Tripo quota reached. Check billing and rate limits.':
    'Tripo refused the request (HTTP '+status+'). Check your API key, credits, and plan or model access.'))
}

function checkTripo(env,multi){
  const flags=env.integrations
  check(flags?.tripoEnabled!==false,'Enable Tripo in Settings.')
  if(multi!==undefined)check((multi?flags?.tripoMulti:flags?.tripoSingle)!==false,
    'Enable '+(multi?'multi-view':'single-image')+' jobs in Settings → Tripo.')
  check(env.TRIPO_API_KEY,'Add your Tripo key in Settings → Tripo.')
  return env.TRIPO_API_KEY
}
const tripoApi='https://openapi.tripo3d.ai/v3'
const tripo={
  authorize:(env,model,views)=>checkTripo(env,views&&views>1),
  async submit({env,key,views,detail,fetcher,signal,submit}){
    const headers={Authorization:'Bearer '+key},multi=views.length>1
    const tokens=await Promise.all(views.map(async({view,mimeType,data})=>{
      const body=new FormData()
      body.append('file',new Blob([Buffer.from(data,'base64')],{type:mimeType}),view+'.'+mimeType.slice(6))
      const uploaded=await request(fetcher,'Tripo',tripoApi+'/files',{method:'POST',headers,body,signal},1e6,{refusal:tripoRefusal})
      check(nativeId(uploaded.file_token),'Missing Tripo upload token.')
      return {[view]:uploaded.file_token}
    }))
    check(checkTripo(env,multi)===key,'Tripo settings changed during upload.')
    const geometry=detail==='high'?{geometry_quality:'detailed',face_limit:5000000,export_uv:false}:
      {geometry_quality:'standard',face_limit:100000}
    const body={model:env.FORMA_TRIPO_MODEL||'v3.5-20261108',...geometry,texture:false,pbr:false,
      ...(multi?{inputs:tokens}:{input:tokens[0].front})}
    const result=await request(fetcher,'Tripo',tripoApi+'/generation/'+(multi?'multiview':'image')+'-to-model',
      {method:'POST',signal:submit(),headers:{...headers,...json},body:JSON.stringify(body)},1e6,{refusal:tripoRefusal})
    return result.task_id
  },
  async status({key,id,fetcher,signal}){
    const data=await request(fetcher,'Tripo',tripoApi+'/tasks/'+id,{headers:{Authorization:'Bearer '+key},signal},1e6,{refusal:tripoRefusal})
    if(data.status==='success')return {url:data.output?.model_url}
    if(['failed','cancelled','canceled','expired','banned'].includes(data.status))return {failed:data.status}
    check(['queued','running','pending','processing','waiting','submitted'].includes(data.status),'Tripo returned an unknown task status. Resume this saved task.')
    return progress(data.progress)
  },
  // H3.5 returns a signed .com CDN URL even when the API is on .ai.
  hosts:['openapi-dl.data.tripo3d.com','.tripo3d.ai']
}

// Each entry returns [endpoint, body]. Humanoit fits only the surface, so no
// request asks for a texture when the model has that option.
const falRequests={
  'tripo3d/h3.5'(images,high){
    const options={geometry_quality:high?'detailed':'standard',face_limit:high?5000000:100000,texture:false,pbr:false}
    return images.length>1?['multiview-to-3d',{image_urls:images,...options}]:['image-to-3d',{image_url:images[0],...options}]
  },
  'meshy/v7.5'(images,high){
    const options={should_texture:false,image_enhancement:false,target_formats:['glb'],
      ...(high?{should_remesh:false}:{should_remesh:true,target_polycount:100000})}
    return images.length>1?['multi-image-to-3d',{image_urls:images,...options}]:['image-to-3d',{image_url:images[0],...options}]
  },
  'hunyuan-3d/v3.6':(images,high)=>['image-to-3d',{image_url:images[0],generate_type:'Geometry',face_count:high?2000000:100000,
    ...(images.length>1?{view_images:images.slice(1).map((image_url,i)=>({view:order[i+1],image_url}))}:{})}]
}
// The queue uses only the first two parts of the model name in job URLs.
const falQueue='https://queue.fal.run/'
const falJob=(model,id)=>falQueue+model.model.split('/').slice(0,2).join('/')+'/requests/'+id
const fal={
  async submit({model,key,views,detail,fetcher,submit}){
    const [endpoint,body]=falRequests[model.model](views.map(uri),detail==='high')
    const result=await request(fetcher,'FAL',falQueue+model.model+'/'+endpoint,
      {method:'POST',signal:submit(),headers:{...json,Authorization:'Key '+key},body:JSON.stringify(body)},1e6,{refusal:refusal('FAL')})
    return result.request_id
  },
  async status({model,key,id,fetcher,signal}){
    const headers={Authorization:'Key '+key}
    const state=await request(fetcher,'FAL',falJob(model,id)+'/status',{headers,signal},4e6)
    if(['IN_QUEUE','IN_PROGRESS'].includes(state.status))return progress(state.status==='IN_PROGRESS'?50:0)
    check(state.status==='COMPLETED','FAL returned an unknown task status. Resume this saved task.')
    // A failed request also has the status COMPLETED.
    if(state.error||state.error_type)return {failed:'failed'}
    const result=await request(fetcher,'FAL',falJob(model,id),{headers,signal},4e6)
    return {url:(result.model_urls?.glb??result.model_glb??result.model_mesh)?.url}
  },
  hosts:['fal.media','.fal.media']
}

const replicateRequests={
  'hyper3d/rodin':(images,high)=>({images,prompt:'Match the subject in the images exactly.',tier:'Gen-2',mesh_mode:'Raw',
    quality_override:high?1000000:100000,geometry_file_format:'glb'}),
  'tencent/hunyuan-3d-3.6':images=>({image:images[0],generate_type:'Geometry',face_count:100000})
}
const replicateMesh={
  async submit({model,key,views,detail,fetcher,signal,submit}){
    const images=await Promise.all(views.map(view=>replicateInput(fetcher,key,uri(view),signal)))
    const job=await replicate(fetcher,key,'models/'+model.model+'/predictions',submit(),
      {input:replicateRequests[model.model](images,detail==='high')})
    return job.id
  },
  async status({key,id,fetcher,signal}){
    const job=await replicate(fetcher,key,'predictions/'+id,signal)
    if(['starting','processing'].includes(job.status))return progress(job.status==='processing'?50:0)
    if(['failed','canceled','aborted'].includes(job.status))return {failed:job.status}
    check(job.status==='succeeded','Replicate returned an unknown task status. Resume this saved task.')
    return {url:Array.isArray(job.output)?job.output[0]:job.output}
  },
  hosts:['replicate.delivery','.replicate.delivery']
}

const byteplusTasks='https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks'
const byteplus={
  async submit({model,key,views,detail,fetcher,submit}){
    const text='--mesh_mode Raw --quality_override '+(detail==='high'?1000000:100000)+' --material None --fileformat glb'
    const result=await request(fetcher,'BytePlus',byteplusTasks,{
      method:'POST',signal:submit(),headers:{...json,Authorization:'Bearer '+key},
      body:JSON.stringify({model:model.model,content:[{type:'text',text},...views.map(view=>({type:'image_url',image_url:{url:uri(view)}}))]})
    },1e6,{refusal:refusal('BytePlus')})
    return result.id
  },
  async status({key,id,fetcher,signal}){
    const job=await request(fetcher,'BytePlus',byteplusTasks+'/'+id,{headers:{Authorization:'Bearer '+key},signal},1e6)
    if(['queued','running'].includes(job.status))return progress(job.status==='running'?50:0)
    if(['failed','cancelled','expired'].includes(job.status))return {failed:job.status}
    check(job.status==='succeeded','BytePlus returned an unknown task status. Resume this saved task.')
    return {url:job.content?.file_url}
  },
  hosts:['.volces.com','.bytepluses.com']
}

const alibaba={
  // This model accepts only URLs. The temporary store keeps a file for 48 hours
  // and only the same account and model can read it.
  async submit({env,model,key,views,detail,fetcher,signal,submit}){
    const headers={Authorization:'Bearer '+key},base=alibabaBase(env)
    const policy=await request(fetcher,'Alibaba',base+'/uploads?action=getPolicy&model='+encodeURIComponent(model.model),
      {headers,signal},1e6,{refusal:refusal('Alibaba')})
    const host=trustedUrl(policy.upload_host,['.aliyuncs.com'])
    check(host&&typeof policy.upload_dir==='string','Missing Alibaba upload link.')
    const images=await Promise.all(views.map(async({view,mimeType,data})=>{
      const type=mimeType.slice(6),path=policy.upload_dir+'/'+view+'.'+type
      const body=new FormData()
      for(const [name,value] of Object.entries({OSSAccessKeyId:policy.oss_access_key_id,Signature:policy.signature,policy:policy.policy,
        'x-oss-object-acl':policy.x_oss_object_acl,'x-oss-forbid-overwrite':policy.x_oss_forbid_overwrite,key:path,success_action_status:'200'}))
        body.append(name,String(value))
      body.append('file',new Blob([Buffer.from(data,'base64')],{type:mimeType}),view+'.'+type)
      // The store returns an empty reply, so request() cannot read it.
      const response=await fetcher(host.href,{method:'POST',body,signal,redirect:'error'}).catch(()=>null)
      check(response?.ok,'Alibaba did not accept an image upload. Try again.')
      return {view,type,url:'oss://'+path}
    }))
    const slot=name=>{
      const image=images.find(({view})=>view===name)
      return image?{type:image.type,file_token:image.url}:{}
    }
    const result=await request(fetcher,'Alibaba',base+'/services/aigc/video-generation/3d-generation',{
      method:'POST',signal:submit(),headers:{...headers,...json,'X-DashScope-Async':'enable','X-DashScope-OssResourceResolve':'enable'},
      body:JSON.stringify({model:model.model,input:images.length>1?{images:order.map(slot)}:{image:images[0].url},
        parameters:{texture:false,pbr:false,geometry_quality:detail==='high'?'ultra':'standard',face_limit:detail==='high'?2000000:100000}})
    },1e6,{refusal:refusal('Alibaba')})
    return result.output?.task_id
  },
  async status({env,key,id,fetcher,signal}){
    const {output}=await request(fetcher,'Alibaba',alibabaBase(env)+'/tasks/'+id,{headers:{Authorization:'Bearer '+key},signal},1e6)
    if(['PENDING','RUNNING'].includes(output?.task_status))return progress(output.task_status==='RUNNING'?50:0)
    if(['FAILED','CANCELED'].includes(output?.task_status))return {failed:output.task_status.toLowerCase()}
    // UNKNOWN can mean that the 24-hour record expired. The job can be billed.
    check(output?.task_status==='SUCCEEDED','Alibaba has no result for this task. Check the job in Alibaba before you start another.')
    const file=output.results?.[0]
    return {url:file?.base_model_url??file?.model_url}
  },
  hosts:['.tripo3d.com','.aliyuncs.com']
}

const adapters={tripo,fal,replicate:replicateMesh,byteplus,alibaba}
const authorizeMesh=(env,model,views)=>adapters[model.provider].authorize?.(env,model,views)??authorize(env,model)

// A saved task must go back to the provider that made it, although the user
// selected a different provider later. Tripo tasks from earlier versions have
// no prefix.
export function splitTask(task){
  check(nativeId(task),'Invalid 3D task.')
  const at=task.indexOf('--'),model=at>0&&meshModels.find(m=>m.id===task.slice(0,at))
  return model?{model,id:task.slice(at+2)}:{model:meshModels[0],id:task}
}
const joinTask=(model,id)=>model.provider==='tripo'?id:model.id+'--'+id

export function prepareMesh({env,modelId='tripo',task,views,detail='standard'}){
  const model=meshModel(modelId,task)
  check(views.length<=model.views,model.name+' accepts up to '+model.views+' images.')
  const key=authorizeMesh(env,model,views.length)
  views=[...views].sort((a,b)=>order.indexOf(a.view)-order.indexOf(b.view))
  // FAL identifies some views only by their position.
  check(model.provider!=='fal'||views.every(({view},i)=>view===order[i]),model.name+' needs the views in the order front, left, back, right without a gap.')
  return {model,async run({fetcher,signal,submit=()=>{}}){
    const id=await adapters[model.provider].submit({env,model,key,views,detail,fetcher,signal,submit(){
      // Once sent, a disconnect cannot cancel billing. Finish reading the
      // task ID for later recovery, even if the browser stopped polling.
      submit()
      return AbortSignal.timeout(90000)
    }})
    const saved=joinTask(model,id)
    check(nativeId(id)&&nativeId(saved),'Missing '+model.name+' task ID. Check the job before trying again.')
    return {task:saved}
  }}
}

// Return {progress}, or a Buffer with the GLB.
export async function pollMesh({env,task,fetcher,signal,limit=256e6}){
  const {model,id}=splitTask(task)
  check(nativeId(id),'Invalid 3D task.')
  const {status,hosts}=adapters[model.provider]
  const state=await status({env,model,id,fetcher,signal,key:authorizeMesh(env,model)})
  if(state.failed)throw Object.assign(new ProviderError(model.name+' task '+state.failed+'. The receipt is saved. Check the existing task before starting another.'),{failed:true})
  if(state.progress!==undefined)return state
  check(URL.canParse(state.url),'Missing '+model.name+' model URL.')
  // Download the exact provider link without forwarding the API key.
  const url=trustedUrl(state.url,hosts)
  check(url,'Invalid '+model.name+' download host. The scan finished and the task is saved. Resume the download after updating Humanoit.')
  const bytes=await request(fetcher,model.name,url.href,{signal},limit,{failure:model.name+' completed the scan but its download failed'})
  check(bytes.length>=20&&bytes.toString('latin1',0,4)==='glTF'&&bytes.readUInt32LE(4)===2&&bytes.readUInt32LE(8)===bytes.length,
    'Expected a complete GLB from '+model.name+'.')
  return bytes
}
