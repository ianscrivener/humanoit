import {createHash} from 'node:crypto'
import {access,mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {providerConfig} from './api-keys.mjs'
import {ProviderError,check,picture} from './providers/http.mjs'
import {listImageModels,listMeshModels} from './providers/models.mjs'
import {prepareImage} from './providers/images.mjs'
import {pollMesh,prepareMesh,splitTask} from './providers/meshes.mjs'

const requests={generate:19e6,scan:68e6,poll:512}
const taskId=id=>typeof id==='string'&&/^[\w-]{6,120}$/.test(id)

export function createWizardService(env,dir,fetcher=fetch){
  // Reserve before the first upload. An interrupted job may already be paid.
  // Keep only a request digest and (for scans) the task ID needed to resume.
  async function once(input,signal,run,modelId){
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
      if(!await replaces(previous.task,modelId))return {task:previous.task}
      // Keep the old receipt. Only one caller can move it, so two requests
      // cannot both start a job.
      await rename(path,join(dir,'failed-'+previous.task+'.receipt'))
      await writeFile(path,JSON.stringify({digest}),{flag:'wx',mode:0o600})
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
  // A different provider can start a new job only after the provider of the
  // saved job reported that it failed.
  const failure=task=>join(dir,'failed-'+task)
  async function replaces(task,modelId){
    if(!modelId||splitTask(task).model.id===modelId)return false
    return access(failure(task)).then(()=>true,()=>false)
  }
  async function generate(input,signal){
    const {images,prompt,aspectRatio,imageSize='2K'}=input
    check(typeof prompt==='string'&&prompt.trim()&&prompt.length<=16000,'Provide a prompt up to 16,000 characters.')
    check(['9:16','16:9','1:1','3:4','4:3','2:3','3:2'].includes(aspectRatio)&&['1K','2K','4K'].includes(imageSize),'Unsupported image dimensions.')
    check(Array.isArray(images)&&images.length>=1&&images.length<=14,'Choose between 1 and 14 references.')
    const job=prepareImage({env,modelId:input.modelId,task:'wizard',prompt,images,aspectRatio,imageSize})
    return once(input,signal,submit=>job.run({fetcher,signal,submit}))
  }
  async function scan(input,signal){
    const {requestId,images,nodeId,modelId='tripo'}=input
    check(nodeId===undefined||nodeId==='head'||nodeId==='body','Choose a head or body scan.')
    check(images?.front&&Object.keys(images).every(k=>['front','left','back','right'].includes(k)),'Include a front view and optional side and back views.')
    const views=Object.entries(images)
    check(new Set(Object.values(images)).size===views.length,'Use a different image for each view.')
    const prepare=files=>prepareMesh({env,modelId,task:'wizard',views:files,detail:nodeId==='head'?'high':'standard'})
    // Check permissions before the images.
    prepare(views.map(([view])=>({view})))
    const job=prepare(views.map(([view,image])=>({view,...picture(image,true)})))
    if(nodeId==='head')check(views.length===2&&images.left,'Head scans need the approved front and side views.')
    // The operation ID already includes the node. Keep the exact original
    // receipt digest when an older browser resumes a paid standard scan.
    return once({requestId,images},signal,submit=>job.run({fetcher,signal,submit}),modelId)
  }
  async function poll({task},signal){
    try{return await pollMesh({env,task,fetcher,signal})}
    catch(error){
      if(error.failed){
        await mkdir(dir,{recursive:true,mode:0o700})
        await writeFile(failure(task),'',{mode:0o600})
      }
      throw error
    }
  }
  const models=()=>({models:listImageModels(env,'wizard'),meshes:listMeshModels(env,'wizard')})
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
      try{return res.end(JSON.stringify(service.models()))}
      catch{return fail(500,'Cannot read your local Humanoit settings. Check file permissions.')}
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
      if(e instanceof ProviderError)return fail(400,e.message)
      fail(500,'Cannot complete this request. Check the job and local settings before trying again.')
    }
  }
}

function setup(server){
  const dir=join(homedir(),'Humanoit','PrivateAssets','Wizard','jobs')
  server.middlewares.use('/api/humanoit/wizard',wizardMiddleware(createWizardService(providerConfig(server),dir)))
}
export const wizardService={name:'humanoit-wizard',configureServer:setup,configurePreviewServer:setup}
