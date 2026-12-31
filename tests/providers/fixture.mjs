import {tmpdir} from 'node:os'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {createWizardService} from '../../services/wizard.mjs'

export const front='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
export const left='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/ScL1ZAAAAABJRU5ErkJggg=='
export const png=front.split(',')[1]
export const glb=Buffer.from('676c54460200000014000000000000004a534f4e','hex')
export const signal=new AbortController().signal
export const keys={ARK_API_KEY:'fake-ark',FAL_KEY:'fake-fal',REPLICATE_API_TOKEN:'fake-replicate',DASHSCOPE_API_KEY:'fake-alibaba'}
export const enabled=()=>({byteplusEnabled:true,falEnabled:true,replicateEnabled:true,alibabaEnabled:true})

// No test in this folder sends a request to a provider.
export async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'humanoit-providers-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const calls=[],replies=[]
  const env={integrations:enabled(),GEMINI_API_KEY:'fake-google',TRIPO_API_KEY:'fake-tripo',keyFor:id=>keys[id]}
  const fetcher=async(url,opts)=>{
    calls.push({url:String(url),...opts})
    const data=replies.shift()
    if(!data)throw Error('Unexpected provider request '+url)
    if(data instanceof Error)throw data
    return data instanceof Response?data:Response.json(data)
  }
  return {dir,calls,replies,env,fetcher,service:()=>createWizardService(env,dir,fetcher)}
}
