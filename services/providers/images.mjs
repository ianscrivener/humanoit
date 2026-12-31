import {authorize,imageModel} from './models.mjs'
import {check,dataUri,imageType,picture,refusal,request,trustedUrl,wait} from './http.mjs'
import {replicate,replicateInput} from './replicate.mjs'

// Image contract: a prompt and reference images in, one image out, in one
// request. References are PNG, JPEG or WebP data URIs. The result is a data
// URI. Each adapter gets {model,key,prompt,images,aspectRatio,imageSize,env,
// fetcher,signal,submit} and calls submit() immediately before the paid request.

// Sizes in pixels for providers that do not accept an aspect ratio. All sizes
// are inside the documented limits of the listed models.
const sizes={
  '1K':{'9:16':[720,1280],'16:9':[1280,720],'1:1':[1024,1024]},
  '2K':{'9:16':[1440,2560],'16:9':[2560,1440],'1:1':[2048,2048]}
}
const pixels=(ratio,tier)=>sizes[tier==='1K'?'1K':'2K'][ratio]
const limit=64e6
const json={'Content-Type':'application/json'}

// Gemini API and Vertex AI use the same body. Hair Studio and the lip editor
// also use this request.
export function geminiRequest({key,token,project,images,prompt,aspectRatio,imageSize}){
  const model='models/gemini-nano-banana-3:generateContent'
  return {
    url:key?'https://generativelanguage.googleapis.com/v1beta/'+model:
      'https://aiplatform.googleapis.com/v1/projects/'+encodeURIComponent(project)+'/locations/global/publishers/google/'+model,
    headers:{...json,...(key?{'x-goog-api-key':key}:{Authorization:'Bearer '+token})},
    body:JSON.stringify({
      contents:[{role:'user',parts:[...images.map(inlineData=>({inlineData})),{text:prompt}]}],
      generationConfig:{responseModalities:['TEXT','IMAGE'],imageConfig:{aspectRatio,imageSize}}
    })
  }
}
export function geminiImage(result){
  const parts=result?.candidates?.[0]?.content?.parts
  return Array.isArray(parts)?parts.find(p=>p?.inlineData&&!p.thought)?.inlineData:undefined
}

async function google({key,prompt,images,aspectRatio,imageSize,fetcher,signal,submit}){
  const {url,...init}=geminiRequest({key,prompt,aspectRatio,imageSize,images:images.map(image=>picture(image))})
  submit()
  const pic=geminiImage(await request(fetcher,'Gemini',url,{method:'POST',signal,...init},limit))
  return typeof pic?.data==='string'?'data:'+pic.mimeType+';base64,'+pic.data:null
}

// Seedream 5.5, 5.0 Pro and 5.0 Flash have a background mode. The other models
// have the sequential option.
async function byteplus({model,key,prompt,images,aspectRatio,fetcher,signal,submit}){
  const recent=/seedream-5-(5|0-pro|0-flash)/.test(model.model)
  const body={
    model:model.model,prompt,...(images.length?{image:images}:{}),
    // Some Seedream models have a minimum size near 2K.
    size:pixels(aspectRatio,'2K').join('x'),
    response_format:'b64_json',watermark:false,
    ...(/seedream-5-/.test(model.model)?{output_format:'png'}:{}),
    ...(recent?{background:'opaque'}:{sequential_image_generation:'disabled'})
  }
  submit()
  const result=await request(fetcher,'BytePlus','https://ark.ap-southeast.bytepluses.com/api/v3/images/generations',{
    method:'POST',signal,headers:{...json,Authorization:'Bearer '+key},body:JSON.stringify(body)
  },limit,{refusal:refusal('BytePlus')})
  const data=Array.isArray(result)?result[0]?.b64_json:undefined
  return typeof data==='string'?dataUri(Buffer.from(data,'base64')):null
}

// sync_mode returns the image in the reply. FAL then keeps no output file, and
// it does not repeat a synchronous request.
async function fal({model,key,prompt,images,aspectRatio,imageSize,fetcher,signal,submit}){
  const [width,height]=model.shape==='ratio'?[]:pixels(aspectRatio,imageSize)
  const body={
    prompt,...(images.length?{image_urls:images}:{}),num_images:1,output_format:'png',sync_mode:true,
    ...(model.shape==='ratio'?{aspect_ratio:aspectRatio,resolution:imageSize}:{image_size:{width,height}}),
    ...(model.verbatim?{enable_prompt_expansion:false}:{background:'opaque'})
  }
  submit()
  const result=await request(fetcher,'FAL','https://fal.run/'+(images.length?model.model:model.textModel),{
    method:'POST',signal,headers:{...json,Authorization:'Key '+key},body:JSON.stringify(body)
  },limit,{refusal:refusal('FAL')})
  const url=result.images?.[0]?.url
  return typeof url==='string'&&url.startsWith('data:')?url:
    download(fetcher,'FAL',url,['fal.media','.fal.media'],signal)
}

const replicateOptions={
  'google/nano-banana-3':({images,aspectRatio,imageSize})=>
    ({image_input:images,aspect_ratio:aspectRatio,resolution:imageSize,output_format:'png'}),
  'bytedance/seedream-5-pro':({images,aspectRatio,imageSize})=>
    ({image_input:images,aspect_ratio:aspectRatio,size:imageSize==='1K'?'1K':'2K',output_format:'png'}),
  'alibaba/qwen-image-3-pro':({images,aspectRatio})=>
    ({...(images.length?{image:images[0]}:{}),aspect_ratio:aspectRatio,enable_prompt_expansion:false})
}
async function replicateImage({model,key,prompt,images,aspectRatio,imageSize,fetcher,signal,submit}){
  const files=await Promise.all(images.map(image=>replicateInput(fetcher,key,image,signal)))
  const input={prompt,...replicateOptions[model.model]({images:files,aspectRatio,imageSize})}
  submit()
  // Stop the job at the provider when Humanoit no longer waits for it.
  let job=await replicate(fetcher,key,'models/'+model.model+'/predictions',signal,{input},
    {Prefer:'wait=60','Cancel-After':'170s'})
  check(/^\w{6,64}$/.test(job.id),'Missing Replicate job ID. Check the job before trying again.')
  while(['starting','processing'].includes(job.status)){
    await wait(2000,signal)
    job=await replicate(fetcher,key,'predictions/'+job.id,signal)
  }
  check(job.status==='succeeded','Replicate did not complete the image. Check the job in Replicate before trying again.')
  return download(fetcher,'Replicate',Array.isArray(job.output)?job.output[0]:job.output,
    ['replicate.delivery','.replicate.delivery'],signal)
}

async function alibaba({model,key,prompt,images,aspectRatio,imageSize,env,fetcher,signal,submit}){
  submit()
  const result=await request(fetcher,'Alibaba',alibabaBase(env)+'/services/aigc/multimodal-generation/generation',{
    method:'POST',signal,headers:{...json,Authorization:'Bearer '+key},
    body:JSON.stringify({
      model:model.model,
      input:{messages:[{role:'user',content:[...images.map(image=>({image})),{text:prompt}]}]},
      parameters:{n:1,size:pixels(aspectRatio,imageSize).join('*'),response_format:'b64_json',prompt_extend:false,watermark:false}
    })
  },limit,{refusal:refusal('Alibaba')})
  const content=result.output?.choices?.[0]?.message?.content
  return Array.isArray(content)?content.find(part=>typeof part?.image==='string')?.image:null
}
// Keys belong to one region. The user selects it in Settings.
export const alibabaBase=env=>(env.integrations?.alibabaChina===true?'https://dashscope.aliyuncs.com':'https://dashscope-intl.aliyuncs.com')+'/api/v1'

async function download(fetcher,name,value,hosts,signal){
  const url=trustedUrl(value,hosts)
  if(!url)return null
  // Do not send the API key to the file host.
  const bytes=await request(fetcher,name,url.href,{signal},limit,{failure:name+' made the image but its download failed'})
  return imageType(bytes)?dataUri(bytes):null
}

const adapters={google,byteplus,fal,replicate:replicateImage,alibaba}

// Check the request before a receipt is reserved. run() then sends it one time.
export function prepareImage({env,modelId='nano-banana',task,prompt,images,aspectRatio,imageSize}){
  const model=imageModel(modelId,task)
  const key=authorize(env,model)
  check(model.ratios.includes(aspectRatio),model.name+' does not support this aspect ratio. Select a different image model.')
  check(images.length<=model.references,model.name+' accepts up to '+model.references+' references.')
  check(!model.prompt||prompt.length<=model.prompt,model.name+' accepts a prompt up to '+model.prompt+' characters.')
  images.forEach(image=>picture(image))
  return {model,async run({fetcher,signal,submit=()=>{}}){
    const image=await adapters[model.provider]({env,model,key,prompt,images,aspectRatio,imageSize,fetcher,signal,submit})
    check(image,model.name+' returned no image. Review the references and prompt.')
    picture(image)
    return {image}
  }}
}
