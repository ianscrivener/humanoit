import {createHash} from 'node:crypto'
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {providerConfig} from './api-keys.mjs'
import {defaultImageModelsPath,loadImageModels,seedreamImage,seedreamRequest} from './image-models.mjs'

const gemini='https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent'
// The browser sends this ID when the user selects the built-in model.
const nanoBanana='nano-banana'
const tripo='https://openapi.tripo3d.ai/v3'
const requests={generate:19e6,scan:68e6,poll:512}
const taskId=id=>typeof id==='string'&&/^[\w-]{6,120}$/.test(id)
class WizardError extends Error {}
function check(valid,message){
  if(!valid)throw new WizardError(message)
}

function picture(value,scan=false){
  const problem='Choose a valid PNG or JPEG'+(scan?' under 12 MiB.':' or WebP.')
  const prefix=typeof value==='string'&&/^data:(image\/(png|jpeg|webp));base64,/.exec(value)
  check(prefix&&(!scan||prefix[2]!=='webp'),problem)
  const data=value.slice(prefix[0].length),bytes=Buffer.from(data,'base64')
  check(data===bytes.toString('base64')&&bytes.length>=12&&(!scan||bytes.length<=12*1024*1024),problem)
  const type=prefix[2]
  check(type==='png'?bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a':
    type==='jpeg'?bytes.subarray(0,3).toString('hex')==='ffd8ff':
    bytes.toString('latin1',0,4)==='RIFF'&&bytes.toString('latin1',8,12)==='WEBP',problem)
  return {mimeType:prefix[1],data}
}

// Return only a short error code, for example ModelNotOpen. Provider messages
// can contain private data.
async function errorCode(response){
  try{
    const code=JSON.parse((await response.text()).slice(0,65536))?.error?.code
    return typeof code==='string'&&/^[A-Za-z][A-Za-z.]{2,80}$/.test(code)?', '+code:''
  }catch{return ''}
}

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
// These statuses mean no task was created. Anything else may be billed.
const refusals=[400,401,402,403,422,429]

async function read(response,provider,limit){
  const chunks=[]
  let size=0
  for await(const chunk of response.body){
    size+=chunk.length
    check(size<=limit,provider+' response is too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

// The status alone decides the refusal. The body only selects a fixed message.
async function tripoRefusal(response){
  const {status}=response
  let code
  try{code=JSON.parse(await read(response,'Tripo',64e3)).code}catch{}
  const error=new WizardError(tripoCodes.get(code)||(status===401?badKey:
    status===429?'Tripo quota reached. Check billing and rate limits.':
    'Tripo refused the request (HTTP '+status+'). Check your API key, credits, and plan or model access.'))
  error.refused=true
  return error
}

// Never forward provider errors, signed URLs or raw transport errors. They may
// echo submitted images, local paths or credentials.
async function request(fetcher,provider,url,init,limit,binary=false){
  try{
    const response=await fetcher(url,{...init,redirect:'error'})
    const status=response.status
    if(binary)check(response.ok,'Tripo completed the scan but its download failed (HTTP '+status+'). Resume the saved job for a fresh download link.')
    if(provider==='Tripo'&&refusals.includes(status))throw await tripoRefusal(response)
    check(status!==429,provider+' quota reached. Check billing and rate limits.')
    check(![401,403].includes(status),'Check your '+provider+' key and provider access.')
    if(!response.ok)throw new WizardError(provider+' request failed (HTTP '+status+await errorCode(response)+'). Check the job before retrying.')
    const bytes=await read(response,provider,limit)
    if(binary)return bytes
    const data=JSON.parse(bytes)
    check(data&&!data.code,provider+' rejected the request. Check the job before retrying.')
    return data.data??data
  }catch(e){
    if(e instanceof WizardError)throw e
    throw new WizardError('No usable reply from '+provider+'. Check the previous job before trying again.')
  }
}

export function createWizardService(env,dir,fetcher=fetch,modelsPath=defaultImageModelsPath){
  // Reserve before the first upload. An interrupted job may already be paid.
  // Keep only a request digest and (for scans) the task ID needed to resume.
  async function once(input,signal,run){
    const {requestId}=input
    check(typeof requestId==='string'&&/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(requestId),'Invalid operation ID.')
    const digest=createHash('sha256').update(JSON.stringify(input)).digest('hex')
    const path=join(dir,requestId.toLowerCase()+'.json')
    signal.throwIfAborted()
    await mkdir(dir,{recursive:true,mode:0o700})
    try{await writeFile(path,JSON.stringify({digest}),{flag:'wx',mode:0o600})}
    catch(e){
      if(e.code!=='EEXIST')throw e
      const previous=JSON.parse(await readFile(path,'utf8'))
      check(previous.digest===digest,'Operation ID already used for a different request.')
      check(taskId(previous.task),'Already submitted. Check the previous job before trying again.')
      return {task:previous.task}
    }
    // A failed file upload precedes the billable task, and a refused request
    // never creates one. Only these cases are safe to retry when an operation
    // ID is derived from unchanged inputs.
    let submitted=false,result
    try{result=await run(()=>{signal.throwIfAborted();submitted=true})}
    catch(error){
      if(!submitted||error.refused)await rm(path)
      throw error
    }
    if(result.task){
      await writeFile(path+'.tmp',JSON.stringify({digest,task:result.task}),{mode:0o600})
      await rename(path+'.tmp',path)
    }
    return result
  }
  // Image models listed in wizard_image_apis.yaml. Nano Banana is built in.
  async function generateWithModel(input,signal){
    const {modelId,images,prompt,aspectRatio}=input
    check(typeof modelId==='string','Choose an image model.')
    const model=(await loadImageModels(modelsPath)).find(m=>m.id===modelId)
    check(model,'Unknown image model. Check wizard_image_apis.yaml.')
    check(model.adapter,'This provider is not supported yet.')
    const key=model.apiKeyRef&&env.keyFor?.(model.apiKeyRef)
    check(key,'Add the API key for '+model.shortName+' in Settings.')
    check(images.length<=model.maxReferences,model.shortName+' accepts up to '+model.maxReferences+' references.')
    images.forEach(image=>picture(image))
    const body=seedreamRequest({modelName:model.modelName,prompt,images,aspectRatio})
    return once(input,signal,async submit=>{
      submit()
      const result=await request(fetcher,model.shortName,model.url+'/images/generations',{
        method:'POST',signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
        body:JSON.stringify(body)
      },64e6)
      const image=seedreamImage(result)
      check(image,model.shortName+' returned no image. Review the references and prompt.')
      picture(image)
      return {image}
    })
  }
  async function generate(input,signal){
    const {images,prompt,aspectRatio,imageSize='2K'}=input
    check(typeof prompt==='string'&&prompt.trim()&&prompt.length<=16000,'Provide a prompt up to 16,000 characters.')
    check(['9:16','16:9','1:1','3:4','4:3','2:3','3:2'].includes(aspectRatio)&&['1K','2K','4K'].includes(imageSize),'Unsupported image dimensions.')
    check(Array.isArray(images)&&images.length>=1&&images.length<=14,'Choose between 1 and 14 references.')
    if(input.modelId!==undefined&&input.modelId!==nanoBanana)return generateWithModel(input,signal)
    check(env.integrations?.geminiEnabled!==false,'Enable Nano Banana in Settings.')
    const key=env.GEMINI_API_KEY
    check(key,'Add your Gemini key in Settings → Nano Banana.')
    const parts=images.map(image=>({inlineData:picture(image)}))
    parts.push({text:prompt})
    return once(input,signal,async submit=>{
      submit()
      const result=await request(fetcher,'Gemini',gemini,{
        method:'POST',signal,headers:{'Content-Type':'application/json','x-goog-api-key':key},
        body:JSON.stringify({contents:[{role:'user',parts}],
          generationConfig:{responseModalities:['TEXT','IMAGE'],imageConfig:{aspectRatio,imageSize}}})
      },64e6)
      const pic=result.candidates?.[0]?.content?.parts?.find(p=>p?.inlineData&&!p.thought)?.inlineData
      check(pic&&typeof pic.data==='string','Nano Banana returned no image. Review the references and prompt.')
      const image='data:'+pic.mimeType+';base64,'+pic.data
      picture(image)
      return {image}
    })
  }
  function authorize(multi){
    const flags=env.integrations
    check(flags?.tripoEnabled!==false,'Enable Tripo in Settings.')
    if(multi!==undefined)check((multi?flags?.tripoMulti:flags?.tripoSingle)!==false,
      'Enable '+(multi?'multi-view':'single-image')+' jobs in Settings → Tripo.')
    const key=env.TRIPO_API_KEY
    check(key,'Add your Tripo key in Settings → Tripo.')
    return {Authorization:'Bearer '+key}
  }
  async function scan(input,signal){
    const {requestId,images,nodeId}=input
    check(nodeId===undefined||nodeId==='head'||nodeId==='body','Choose a head or body scan.')
    check(images?.front&&Object.keys(images).every(k=>['front','left','back','right'].includes(k)),'Include a front view and optional side and back views.')
    const views=Object.entries(images)
    check(new Set(Object.values(images)).size===views.length,'Use a different image for each view.')
    const multi=views.length>1
    const headers=authorize(multi)
    const files=views.map(([view,image])=>({view,...picture(image,true)}))
    if(nodeId==='head')check(views.length===2&&images.left,'Head scans need the approved front and side views.')
    // The operation ID already includes the node. Keep the exact original
    // receipt digest when an older browser resumes a paid standard scan.
    return once({requestId,images},signal,async submit=>{
      const tokens=await Promise.all(files.map(async({view,mimeType,data})=>{
        const body=new FormData()
        body.append('file',new Blob([Buffer.from(data,'base64')],{type:mimeType}),view+'.'+mimeType.slice(6))
        const uploaded=await request(fetcher,'Tripo',tripo+'/files',{method:'POST',headers,body,signal},1e6)
        check(taskId(uploaded.file_token),'Missing Tripo upload token.')
        return {[view]:uploaded.file_token}
      }))
      check(authorize(multi).Authorization===headers.Authorization,'Tripo settings changed during upload.')
      const geometry=nodeId==='head'?{geometry_quality:'detailed',face_limit:5000000,export_uv:false}:
        {geometry_quality:'standard',face_limit:100000}
      const body={model:env.FORMA_TRIPO_MODEL||'v3.5-20261108',...geometry,texture:false,pbr:false,
        ...(multi?{inputs:tokens}:{input:tokens[0].front})}
      const url=tripo+'/generation/'+(multi?'multiview':'image')+'-to-model'
      // Once sent, a disconnect cannot cancel billing. Finish reading the
      // task ID for later recovery, even if the browser stopped polling.
      submit()
      const result=await request(fetcher,'Tripo',url,{method:'POST',signal:AbortSignal.timeout(90000),headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)},1e6)
      check(taskId(result.task_id),'Missing Tripo task ID. Check the job before trying again.')
      return {task:result.task_id}
    })
  }
  async function poll({task},signal){
    check(taskId(task),'Invalid Tripo task.')
    const data=await request(fetcher,'Tripo',tripo+'/tasks/'+task,{headers:authorize(),signal},1e6)
    if(data.status!=='success'){
      if(['failed','cancelled','canceled','expired','banned'].includes(data.status))
        throw new WizardError('Tripo task '+data.status+'. The receipt is saved. Check the existing task before starting another.')
      check(['queued','running','pending','processing','waiting','submitted'].includes(data.status),'Tripo returned an unknown task status. Resume this saved task.')
      return {progress:Number.isFinite(data.progress)?Math.max(0,Math.min(100,data.progress)):0}
    }
    const path=data.output?.model_url
    check(URL.canParse(path),'Missing Tripo model URL.')
    const url=new URL(path)
    // H3.5 returns a signed .com CDN URL even when the API is on .ai.
    // Download the exact provider link without forwarding the API key.
    const trusted=url.hostname==='openapi-dl.data.tripo3d.com'||url.hostname.endsWith('.tripo3d.ai')
    check(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&trusted,
      'Invalid Tripo download host. The scan finished and the task is saved. Resume the download after updating Humanoit.')
    // Detailed heads can exceed the former 96 MB cap. Match the Projects GLB limit.
    const bytes=await request(fetcher,'Tripo',url.href,{signal},256e6,true)
    check(bytes.length>=20&&bytes.toString('latin1',0,4)==='glTF'&&bytes.readUInt32LE(4)===2&&bytes.readUInt32LE(8)===bytes.length,
      'Expected a complete GLB from Tripo.')
    return bytes
  }
  // Never return URLs or key values. The browser only needs names and status.
  async function models(){
    const listed=(await loadImageModels(modelsPath)).map(({id,shortName,provider,adapter,apiKeyRef})=>({
      id,shortName,provider,settings:adapter?apiKeyRef:null,
      status:!adapter||!apiKeyRef?'unsupported':env.keyFor?.(apiKeyRef)?'ready':'key'
    }))
    return [{id:nanoBanana,shortName:'Nano Banana',provider:'Google',settings:'gemini',
      status:!env.GEMINI_API_KEY?'key':env.integrations?.geminiEnabled===false?'disabled':'ready'},...listed]
  }
  return {generate,scan,poll,models}
}

export function wizardMiddleware(service){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Type','application/json')
    function fail(status,error){res.statusCode=status;res.end(JSON.stringify({error}))}
    const {host,origin}=req.headers
    if(!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)||
      !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||
      // Browsers omit Origin on a same-origin GET.
      origin!==(req.socket.encrypted?'https://':'http://')+host&&(origin||req.method!=='GET')||req.headers['x-humanoit']!=='wizard')
      return fail(403,'Local editor access only.')
    const route=req.url.slice(1)
    if(req.method==='GET'&&route==='models'){
      try{return res.end(JSON.stringify({models:await service.models()}))}
      catch{return fail(500,'Cannot read wizard_image_apis.yaml. Check the file format.')}
    }
    if(req.method!=='POST'||!Object.hasOwn(requests,route)||!/^application\/json(?:;|$)/i.test(req.headers['content-type']))
      return fail(400,'Unknown wizard request.')
    const abort=new AbortController()
    res.once('close',()=>{if(!res.writableEnded)abort.abort()})
    try{
      const chunks=[]
      let size=0
      for await(const chunk of req){
        size+=chunk.length
        if(size>requests[route])return fail(413,'Request too large. Use smaller images or fewer references.')
        chunks.push(chunk)
      }
      let input
      try{input=JSON.parse(Buffer.concat(chunks))}catch{return fail(400,'Invalid wizard request.')}
      check(input&&typeof input==='object'&&!Array.isArray(input),'Invalid wizard request.')
      const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(180000)])
      const result=await service[route](input,signal)
      if(Buffer.isBuffer(result)){
        res.setHeader('Content-Type','model/gltf-binary')
        return res.end(result)
      }
      res.end(JSON.stringify(result))
    }catch(e){
      if(res.destroyed)return
      if(e instanceof WizardError)return fail(400,e.message)
      fail(500,'Cannot complete this request. Check the job and local settings before trying again.')
    }
  }
}

function setup(server){
  const dir=join(homedir(),'Humanoit','PrivateAssets','Wizard','jobs')
  server.middlewares.use('/api/humanoit/wizard',wizardMiddleware(createWizardService(providerConfig(server),dir)))
}
export const wizardService={name:'humanoit-wizard',configureServer:setup,configurePreviewServer:setup}
