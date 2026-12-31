import {web} from '../platform/host.js'
import {localFetch} from '../platform/companion.js'
const offline=web?'Connect Humanoit Companion to use Nano Banana.':'Open the editor on the local Humanoit server to use Nano Banana.'
async function request(route,body,signal){
  let response
  try{
    response=await localFetch('lips','/api/forma-lips/'+route,{
      method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Forma':'lips'},
      body:body&&JSON.stringify(body),cache:'no-store',signal
    },{interactive:false})
  }catch{
    signal?.throwIfAborted()
    throw Error(body?'Lost contact with the local server. Check the request before trying again.':offline)
  }
  if(!response.headers.get('Content-Type')?.includes('application/json'))throw Error(offline)
  const result=await response.json()
  if(!response.ok)throw Error(result.error||offline)
  return result
}

export async function lipServiceStatus(signal){
  try{
    const timeout=AbortSignal.timeout(5000)
    const result=await request('status',null,signal?AbortSignal.any([signal,timeout]):timeout)
    return {...(result.available===true?{available:true}:{available:false,message:result.message||offline}),
      ...(Array.isArray(result.models)?{models:result.models}:{})}
  }catch{return {available:false,message:offline}}
}

// Google has no 2:1 image setting. Rescale the full UV rectangle in both
// directions, without padding or cropping either lip. The outgoing canvas
// contains only the chart pixels and strips source metadata.
async function scaleChart(url,outgoing,signal){
  signal?.throwIfAborted()
  if(typeof url!=='string'||!(outgoing?url.startsWith('data:image/png;base64,'):/^data:image\/(png|jpeg|webp);base64,/.test(url)))throw Error('Invalid lip image.')
  const image=new Image()
  image.src=url
  await image.decode().catch(()=>{throw Error('Cannot read the lip texture.')})
  signal?.throwIfAborted()
  const {naturalWidth:w,naturalHeight:h}=image
  if(outgoing?(w!==512||h!==256):(w<512||w>4096||Math.abs(w/h-16/9)>.02))throw Error('Unexpected lip atlas dimensions.')
  const canvas=document.createElement('canvas')
  canvas.width=512
  canvas.height=outgoing?288:256
  const g=canvas.getContext('2d')
  g.imageSmoothingQuality='high'
  g.drawImage(image,0,0,canvas.width,canvas.height)
  return canvas.toDataURL('image/png')
}

export async function generateLipHeight(chart,signal,modelId){
  const input=await scaleChart(chart,true,signal)
  signal?.throwIfAborted()
  const {image}=await request('height',{requestId:crypto.randomUUID(),chart:input,...(modelId?{modelId}:{})},signal)
  return scaleChart(image,false,signal)
}
