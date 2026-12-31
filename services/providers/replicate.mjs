import {check,picture,refusal,request,trustedUrl} from './http.mjs'

const api='https://api.replicate.com/v1/'

export function replicate(fetcher,key,path,signal,body,headers={}){
  return request(fetcher,'Replicate',api+path,{
    signal,headers:{Authorization:'Bearer '+key,...(body?{'Content-Type':'application/json',...headers}:{})},
    ...(body?{method:'POST',body:JSON.stringify(body)}:{})
  },4e6,body?{refusal:refusal('Replicate')}:{})
}

// Replicate accepts a data URI up to 256 KB. Upload larger files first. An
// upload does not start a paid job.
export async function replicateInput(fetcher,key,image,signal){
  if(image.length<=256e3)return image
  const {mimeType,data}=picture(image)
  const body=new FormData()
  body.append('content',new Blob([Buffer.from(data,'base64')],{type:mimeType}),'reference.'+mimeType.slice(6))
  const file=await request(fetcher,'Replicate',api+'files',{
    method:'POST',signal,headers:{Authorization:'Bearer '+key},body
  },1e6,{refusal:refusal('Replicate')})
  const url=trustedUrl(file.urls?.get,['api.replicate.com'])
  check(url,'Missing Replicate upload link.')
  return url.href
}
