// Shared rules for all paid providers. Never forward provider errors, signed
// URLs or raw transport errors. They can echo submitted images, local paths or
// credentials.
export class ProviderError extends Error {}
export function check(valid,message){
  if(!valid)throw new ProviderError(message)
}

// These statuses mean no task was created. Anything else may be billed.
const refusals=[400,401,402,403,422,429]
// The receipt can be removed, because the provider did not accept the job.
export function refused(message){
  return Object.assign(new ProviderError(message),{refused:true})
}

export function picture(value,scan=false){
  const problem='Choose a valid PNG or JPEG'+(scan?' under 12 MiB.':' or WebP.')
  const prefix=typeof value==='string'&&/^data:(image\/(png|jpeg|webp));base64,/.exec(value)
  check(prefix&&(!scan||prefix[2]!=='webp'),problem)
  const data=value.slice(prefix[0].length),bytes=Buffer.from(data,'base64')
  check(data===bytes.toString('base64')&&bytes.length>=12&&(!scan||bytes.length<=12*1024*1024),problem)
  check(imageType(bytes)===prefix[2],problem)
  return {mimeType:prefix[1],data}
}

// Read the type from the first bytes. Some providers give an incorrect type.
export function imageType(bytes){
  if(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return 'png'
  if(bytes.subarray(0,3).toString('hex')==='ffd8ff')return 'jpeg'
  if(bytes.toString('latin1',0,4)==='RIFF'&&bytes.toString('latin1',8,12)==='WEBP')return 'webp'
}
export function dataUri(bytes){
  const type=imageType(bytes)
  return type&&'data:image/'+type+';base64,'+bytes.toString('base64')
}

// Return only a short error code, for example ModelNotOpen. Provider messages
// can contain private data.
async function errorCode(response){
  try{
    const code=JSON.parse((await response.text()).slice(0,65536))?.error?.code
    return typeof code==='string'&&/^[A-Za-z][A-Za-z.]{2,80}$/.test(code)?', '+code:''
  }catch{return ''}
}

export async function read(response,provider,limit){
  const chunks=[]
  let size=0
  for await(const chunk of response.body){
    size+=chunk.length
    check(size<=limit,provider+' response is too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

// refusal builds the error for a job that the provider did not accept. Pass it
// only on a request that creates a paid job or comes before one.
export async function request(fetcher,provider,url,init,limit,{refusal,failure}={}){
  try{
    const response=await fetcher(url,{...init,redirect:'error'})
    const status=response.status
    if(failure)check(response.ok,failure+' (HTTP '+status+'). Resume the saved job for a fresh download link.')
    if(refusal&&refusals.includes(status))throw await refusal(response)
    check(status!==429,provider+' quota reached. Check billing and rate limits.')
    check(![401,403].includes(status),'Check your '+provider+' key and provider access.')
    if(!response.ok)throw new ProviderError(provider+' request failed (HTTP '+status+await errorCode(response)+'). Check the job before retrying.')
    const bytes=await read(response,provider,limit)
    if(failure)return bytes
    const data=JSON.parse(bytes)
    check(data&&!data.code,provider+' rejected the request. Check the job before retrying.')
    return data.data??data
  }catch(e){
    if(e instanceof ProviderError)throw e
    throw new ProviderError('No usable reply from '+provider+'. Check the previous job before trying again.')
  }
}

export function refusal(provider){
  return ({status})=>refused(status===401?provider+' did not accept your API key. Check it in Settings → '+provider+'.':
    status===429?provider+' quota reached. Check billing and rate limits.':
    provider+' refused the request (HTTP '+status+'). Check your API key, credits and model access.')
}

export function wait(ms,signal){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(signal.reason)}
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},ms)
    signal.addEventListener('abort',abort,{once:true})
  })
}

// Return the URL only if the host belongs to the provider. A rule that starts
// with a dot accepts subdomains.
export function trustedUrl(value,hosts){
  if(!URL.canParse(value))return null
  const url=new URL(value)
  const host=hosts.some(rule=>rule.startsWith('.')?url.hostname.endsWith(rule):url.hostname===rule)
  return host&&url.protocol==='https:'&&!url.username&&!url.password&&!url.port?url:null
}
