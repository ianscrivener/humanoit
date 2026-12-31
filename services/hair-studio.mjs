import {join} from 'node:path'
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {turnaround} from '../scripts/hair-studio/turnaround.mjs'
import {providerConfig} from './api-keys.mjs'
import {gcloudToken} from './gcloud.mjs'
import {humanoitPaths} from './humanoit-home.mjs'
import {safeHairService} from './safe-hair.mjs'
import {geminiImage,geminiRequest,prepareImage} from './providers/images.mjs'
import {pollMesh as pollProviderMesh,prepareMesh} from './providers/meshes.mjs'
import {listImageModels,listMeshModels} from './providers/models.mjs'
import {picture} from './providers/http.mjs'
import packageInfo from '../package.json' with {type:'json'}

const tripo='https://openapi.tripo3d.ai/v3'
const meshy='https://api.meshy.ai/openapi/v2'
const userAgent='humanoit/'+packageInfo.version
const taskId=/^[\w-]{6,120}$/
const hash=x=>createHash('sha256').update(x).digest('hex')
const imageData=x=>{
  const m=typeof x==='string'&&x.match(/^data:image\/(png|jpeg);base64,([\w+/=]+)$/)
  if(!m||m[2].length>26e6)throw Error('Choose a PNG or JPEG under 19 MB.')
  return {mimeType:'image/'+m[1],data:m[2]}
}
async function jsonResponse(fetcher,url,opts){
  const response=await fetcher(url,{...opts,signal:AbortSignal.timeout(150000)})
  const body=await response.json()
  if(!response.ok||body.code){
    let reason=String(body.error?.message||body.message||'Provider returned HTTP '+response.status)
    for(const value of Object.values(opts.headers||{})){
      const secret=value.replace(/^Bearer /,'')
      if(secret)reason=reason.replaceAll(secret,'[redacted]')
    }
    if(response.status===429&&url.includes('googleapis.com')&&/limit:\s*0\b/.test(reason)){
      throw Error('Google reports zero Nano Banana 3 quota. Check Gemini API billing and rate limits, or use an existing portrait directly.')
    }
    throw Error(reason.slice(0,350))
  }
  return {data:body.data??body,headers:response.headers}
}
async function json(fetcher,url,opts){
  return (await jsonResponse(fetcher,url,opts)).data
}
function retryAfter(headers){
  const seconds=parseInt(headers.get('Retry-After'),10)
  return seconds>0?seconds:5
}
export function createService(env,dir,fetcher=fetch){
  const project=env.FORMA_GOOGLE_PROJECT
  const model=env.FORMA_TRIPO_MODEL||'v3.5-20261108'
  const pending=new Map()
  async function concept({prompt,variant,reference,key,view='front',portrait=false,modelId='nano-banana'}){
    const googleKey=env.GEMINI_API_KEY,google=modelId==='nano-banana'
    if(google&&!googleKey&&!project)throw Error('Add your Gemini key in Settings → Nano Banana.')
    if(!prompt?.trim()||prompt.length>1200||!Number.isInteger(variant)||variant<0||variant>3)throw Error('Invalid design request')
    const directions=['Match the description closely.','Explore the sweep of the fringe.','Explore the crown volume and outline.','Explore the layering of the ends.']
    const text='Design a single realistic wearable wig. '+prompt+'. '+directions[variant]+' Preserve every explicit constraint. '+(reference?'Use the reference hairstyle as a starting point. ':'')+'Isolated wig only on an invisible head form. Front view, natural broad studio light, distinct locks, transparent background, full silhouette, square crop with margins. Absolutely no person, skin, face, ears, stand, neck, text, accessories or contact sheet.'
    const images=reference?[imageData(reference)]:[]
    let request=text
    if(portrait){
      request=[
        'Make one square photorealistic studio portrait of a fictional adult. Single centered front view, level head, shoulders square, neutral expression, camera at eye level.',
        'Keep both eyes, nose, mouth and chin clearly visible. Frame the whole hairstyle, from the crown to every tip, with clean margins around it. Include the shoulders and enough torso for the full hair length.',
        'Soft even daylight, fine strand detail, distinct locks. Use a plain background and shirt that contrast with the ends of the hair. No mannequin, wig stand, hat, text, accessories, collage or additional views.',
        reference?'Use the reference for the hairstyle only. Preserve the cut, texture, color and part except where the requested changes say otherwise.':'',
        'Hairstyle request: '+prompt,
        directions[variant]+' Preserve explicit hairstyle constraints.'
      ].filter(Boolean).join(' ')
    }else if(key){
      const plan=turnaround({style:prompt,key,views:view==='front'?['front']:['front',view],sideSlot:'left'})
      if(!reference&&view!=='front')throw Error('Choose a front first.')
      const blank=await readFile(new URL('../public/hair-bust/'+key+'-'+view+'.png',import.meta.url))
      images.push({mimeType:'image/png',data:blank.toString('base64')})
      request=(reference&&view==='front'?'Image 1 is the style reference. Use image 2 for the blank bust. ':'')+
        plan.prompts.at(-1).prompt+(view==='front'?' '+directions[variant]+' Preserve every explicit constraint.':'')
    }
    const options={prompt:request,aspectRatio:'1:1',imageSize:'1K'}
    if(!google){
      const job=prepareImage({env,modelId,task:'hair',...options,images:images.map(({mimeType,data})=>'data:'+mimeType+';base64,'+data)})
      return job.run({fetcher,signal:AbortSignal.timeout(180000)})
    }
    const token=googleKey?null:env.FORMA_GOOGLE_TOKEN||await gcloudToken()
    const {url,...init}=geminiRequest({key:googleKey,token,project,images,...options})
    const result=await json(fetcher,url,{method:'POST',...init})
    const pic=geminiImage(result)
    if(!pic)throw Error('Gemini returned no image. Revise the description.')
    return {image:'data:'+pic.mimeType+';base64,'+pic.data}
  }
  async function upload(image,headers){
    const {mimeType,data}=imageData(image)
    const form=new FormData()
    form.append('file',new Blob([Buffer.from(data,'base64')],{type:mimeType}),'wig.'+mimeType.split('/')[1])
    const {file_token}=await json(fetcher,tripo+'/files',{method:'POST',headers,body:form})
    if(!file_token)throw Error('Tripo did not return an upload token.')
    return file_token
  }
  async function shape({image,key,extra={},sideSlot}){
    const token=env.TRIPO_API_KEY
    if(!token)throw Error('Add your Tripo key in Settings → Tripo.')
    const headers={Authorization:'Bearer '+token}
    let route='/generation/image-to-model',body
    if(key){
      const views=['front',...Object.keys(extra)]
      const plan=turnaround({key,views,sideSlot})
      route=plan.endpoint.slice(3)
      body=plan.body
      const images=[image,...Object.values(extra)]
      images.forEach(imageData)
      if(new Set(images).size!==views.length)throw Error('Choose a different image for each camera.')
      const tokens=await Promise.all(images.map(img=>upload(img,headers)))
      if(body.inputs)body.inputs=body.inputs.map((obj,i)=>({[Object.keys(obj)[0]]:tokens[i]}))
      else body.input=tokens[0]
    }else body={model,input:await upload(image,headers),geometry_quality:'standard',face_limit:100000,texture:false,pbr:false}
    const task=await json(fetcher,tripo+route,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)})
    if(!task.task_id)throw Error('Missing Tripo task ID. Check the provider before retrying.')
    return {task:task.task_id}
  }
  function meshyHeaders(){
    if(!permissions().meshy)throw Error('Enable Meshy in Settings → Integrations.')
    const key=env.MESHY_API_KEY
    if(!key)throw Error('Add your Meshy key in Settings → Integrations.')
    return {Authorization:'Bearer '+key,'User-Agent':userAgent}
  }
  async function meshyShape(image,headers){
    const {data,headers:responseHeaders}=await jsonResponse(fetcher,meshy+'/image-to-3d',{
      method:'POST',headers:{...headers,'Content-Type':'application/json'},redirect:'error',
      body:JSON.stringify({image_url:image,ai_model:'latest',should_texture:false,should_remesh:true,target_polycount:100000,target_formats:['glb']})
    })
    if(typeof data.id!=='string'||!taskId.test(data.id))throw Error('Missing Meshy task ID. Check the provider before retrying.')
    return {task:data.id,retryAfter:retryAfter(responseHeaders)}
  }
  async function pollMeshy(task){
    const headers=meshyHeaders()
    if(typeof task!=='string'||!taskId.test(task))throw Error('Invalid Meshy job.')
    const {data,headers:responseHeaders}=await jsonResponse(fetcher,meshy+'/tasks/'+task,{headers,redirect:'error'})
    if(['PENDING','IN_PROGRESS'].includes(data.status))return {progress:data.progress||0,retryAfter:retryAfter(responseHeaders)}
    if(data.status!=='SUCCEEDED')throw Error('Meshy job did not succeed. Check its status in Meshy before resubmitting.')
    const url=new URL(data.output?.model_urls?.glb)
    if(url.protocol!=='https:')throw Error('Invalid Meshy model URL.')
    const response=await fetcher(url,{headers:{'User-Agent':userAgent},redirect:'error',signal:AbortSignal.timeout(90000)})
    if(!response.ok||!response.body||Number(response.headers.get('content-length'))>96e6)
      throw Error('Could not retrieve the Meshy model within the 96 MB budget.')
    const chunks=[]
    let size=0
    for await(const chunk of response.body){
      size+=chunk.length
      if(size>96e6)throw Error('Could not retrieve the Meshy model within the 96 MB budget.')
      chunks.push(chunk)
    }
    const bytes=Buffer.concat(chunks)
    if(bytes.length<12||bytes.toString('ascii',0,4)!=='glTF'||bytes.readUInt32LE(4)!==2||bytes.readUInt32LE(8)!==bytes.length)
      throw Error('Expected a binary GLB from Meshy.')
    return bytes
  }
  function permissions(){
    const flags=env.integrations
    const tripo=flags?.tripoEnabled!==false
    return {hair:flags?.geminiEnabled!==false&&flags?.geminiHair!==false,tripo,meshy:flags?.meshyEnabled===true,
      single:tripo&&flags?.tripoSingle!==false,multi:tripo&&flags?.tripoMulti!==false}
  }
  async function submit(kind,input){
    // Reject disabled requests before reserving a paid operation ID.
    const allowed=permissions()
    const useMeshy=kind==='shape'&&input.provider==='meshy'
    let headers,mesh
    if(kind==='concept'){
      if((input.modelId??'nano-banana')==='nano-banana'&&!allowed.hair)throw Error('Enable hair designs in Settings → Nano Banana.')
    }else if(input.provider&&!['tripo','meshy'].includes(input.provider)){
      if(input.approved!==true)throw Error('Approve the paid 3D job before you submit it.')
      if(input.key||Object.keys(input.extra||{}).length)throw Error('Hair Studio sends one image to this provider.')
      mesh=prepareMesh({env,modelId:input.provider,task:'hair',views:[{view:'front',...picture(input.image,true)}]})
    }else if(useMeshy){
      headers=meshyHeaders()
      if(input.approved!==true)throw Error('Approve the paid Meshy job before submitting.')
      if(input.key||Object.keys(input.extra||{}).length)throw Error('Meshy accepts one image in Hair Studio.')
      imageData(input.image)
    }else{
      if(input.provider!==undefined&&input.provider!=='tripo')throw Error('Unknown hair provider.')
      const multi=input.key&&Object.keys(input.extra||{}).length>0
      if(!(multi?allowed.multi:allowed.single))throw Error('Enable '+(multi?'multi-view':'single-image')+' jobs in Settings → Tripo.')
    }
    if(!/^[a-f0-9-]{36}$/.test(input.requestId))throw Error('Invalid operation ID.')
    const id=hash(mesh?'mesh-shape:'+input.requestId:useMeshy?'meshy-shape:'+input.requestId:kind+JSON.stringify(input))
    if(pending.has(id))return pending.get(id)
    const job=(async()=>{
      await mkdir(dir,{recursive:true,mode:0o700})
      const file=join(dir,id+'.json')
      try{await writeFile(file,'{}',{flag:'wx',mode:0o600})}
      catch(e){
        if(e.code!=='EEXIST')throw e
        const record=JSON.parse(await readFile(file,'utf8'))
        if(record.image||record.task)return record
        throw Error('Previous submission uncertain. Check the provider before creating a new job.')
      }
      const record=await (mesh?mesh.run({fetcher,signal:AbortSignal.timeout(150000)}):useMeshy?meshyShape(input.image,headers):(kind==='concept'?concept:shape)(input))
      await writeFile(file+'.tmp',JSON.stringify(record),{mode:0o600})
      await rename(file+'.tmp',file)
      return record
    })()
    pending.set(id,job)
    try{return await job}finally{pending.delete(id)}
  }
  async function poll(task,provider){
    if(provider==='meshy')return pollMeshy(task)
    // The task ID contains the provider that made it.
    if(typeof task==='string'&&task.includes('--')){
      const result=await pollProviderMesh({env,task,fetcher,signal:AbortSignal.timeout(150000),limit:96e6})
      return Buffer.isBuffer(result)?result:{...result,retryAfter:5}
    }
    if(provider!==undefined&&provider!=='tripo')throw Error('Unknown hair provider.')
    if(!permissions().tripo)throw Error('Enable Tripo in Settings to resume this job.')
    const key=env.TRIPO_API_KEY
    if(!key||!taskId.test(task))throw Error('Invalid Tripo job or missing API key.')
    const data=await json(fetcher,tripo+'/tasks/'+task,{headers:{Authorization:'Bearer '+key}})
    if(['failed','cancelled','canceled','expired','banned','unknown'].includes(data.status))throw Error('Tripo job '+data.status+'. Review your task before resubmitting.')
    if(data.status!=='success')return {progress:data.progress||0}
    const url=new URL(data.output.model_url)
    if(url.protocol!=='https:')throw Error('Invalid model URL')
    const response=await fetcher(url,{signal:AbortSignal.timeout(90000)})
    if(!response.ok||Number(response.headers.get('content-length'))>96e6)throw Error('Could not retrieve the Tripo model within the 96 MB budget.')
    const bytes=Buffer.from(await response.arrayBuffer())
    if(bytes.length>96e6||bytes.toString('ascii',0,4)!=='glTF')throw Error('Expected a binary GLB from Tripo.')
    return bytes
  }
  // Nano Banana also works with a Vertex AI project, without an API key.
  const imageStatus=allowed=>listImageModels(env,'hair').map(model=>model.id!=='nano-banana'?model:
    {...model,status:!allowed.hair?'disabled':env.GEMINI_API_KEY||project?'ready':'key'})
  return {submit,poll,get status(){
    const allowed=permissions()
    return {concept:allowed.hair&&!!(env.GEMINI_API_KEY||project),shape:allowed.tripo&&!!env.TRIPO_API_KEY,
      meshy:allowed.meshy&&!!env.MESHY_API_KEY,images:imageStatus(allowed),meshes:listMeshModels(env,'hair'),
      single:allowed.single,multi:allowed.multi,model,mannequin:'P2-20260801'}
  }}
}
function setup(server){
  const env=providerConfig(server)
  const service=createService(env,humanoitPaths().hairJobs)
  const safe=safeHairService()
  // A closed panel can resume its job. A stopped Companion releases its workers.
  server.httpServer?.once('close',safe.close)
  server.trackBackgroundJob?.(()=>safe.busy)
  server.middlewares.use('/api/forma-hair',async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Type','application/json')
    try{
      if(!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host)||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||req.headers['x-forma']!=='hair'||(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host))throw Error('Local editor access only')
      if(req.method==='GET'&&req.url==='/status'){
        const safeHairSetup=safe.setupStatus
        return res.end(JSON.stringify({...service.status,safeHair:safeHairSetup.state==='ready',safeHairSetup}))
      }
      if(req.method!=='POST'||!['/concept','/shape','/poll','/safe-setup','/safe-start','/safe-poll'].includes(req.url))throw Error('Unknown hair request')
      const chunks=[]
      let size=0
      const limit=['/safe-poll','/safe-setup'].includes(req.url)?1024:req.url==='/shape'?105e6:27e6
      for await(const c of req){size+=c.length;if(size>limit)throw Error('Image too large.');chunks.push(c)}
      const input=JSON.parse(Buffer.concat(chunks))
      if(req.url==='/safe-setup'){
        const safeHairSetup=safe.install(input)
        return res.end(JSON.stringify({safeHair:safeHairSetup.state==='ready',safeHairSetup}))
      }
      if(req.url==='/safe-start')return res.end(JSON.stringify(await safe.start(input)))
      if(req.url==='/safe-poll'){
        const result=await safe.poll(input)
        if(!Buffer.isBuffer(result))return res.end(JSON.stringify(result))
        res.setHeader('Content-Type','application/octet-stream')
        if(Number.isFinite(result.edge))res.setHeader('X-Hair-Edge',String(result.edge))
        return res.end(result)
      }
      const data=req.url==='/poll'?await service.poll(input.task,input.provider):await service.submit(req.url.slice(1),input)
      if(Buffer.isBuffer(data)){res.setHeader('Content-Type','model/gltf-binary');res.end(data)}
      else res.end(JSON.stringify(data))
    }catch(err){res.statusCode=400;res.end(JSON.stringify({error:err.message}))}
  })
}
export const hairService={name:'forma-hair',configureServer:setup,configurePreviewServer:setup,
  config(){const headers={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}
    return {server:{headers},preview:{headers}}}}
