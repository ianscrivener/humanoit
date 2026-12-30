// Server-side only. Sign one known release, never a path from an HTTP request.
import {characterHost} from './character.mjs'
import {webObjects} from '../services/feature-objects.mjs'
import {AwsClient} from 'aws4fetch'

export function companionObject(config,file){
  if(!/^humanoit-companion-cli-[0-9a-f]{16}\.zip$/.test(file))throw Error('Invalid Companion filename.')
  return bucketObject(config,'companion/'+file)
}

export function libraryObject(config,key){
  if(!webObjects.has(key))throw Error('Unknown library object.')
  return bucketObject(config,key)
}

function bucketObject({endpoint,bucketName,region,urlStyle,accessKeyId,secretAccessKey},key){
  if(endpoint!=='https://t3.storageapi.dev'||!bucketName||!/^[a-z0-9-]{3,63}$/.test(bucketName)||
    !['virtual','virtual-host','path','path-style'].includes(urlStyle)||!region||!accessKeyId||!secretAccessKey)
    throw Error('Incomplete or unexpected Railway bucket configuration.')
  const base=new URL(endpoint)
  if(urlStyle.startsWith('virtual'))base.hostname=bucketName+'.'+base.hostname
  else base.pathname='/'+bucketName+'/'
  const url=new URL(key,base)
  const client=new AwsClient({service:'s3',region,accessKeyId,secretAccessKey,retries:2})
  return {
    key,
    async location(method){
      if(!['GET','HEAD'].includes(method))throw Error('Invalid download method.')
      const request=await client.sign(url+'?X-Amz-Expires=300',{method,aws:{signQuery:true}})
      return request.url
    },
    request(method,options={}){
      return client.fetch(url,{...options,method,redirect:'error',signal:AbortSignal.timeout(60000)})
    }
  }
}

export function hostedDownload(env,manifest){
  if(manifest?.protocol!==1||manifest.downloads?.length!==1)throw Error('Expected a single CLI release.')
  const [item]=manifest.downloads
  if(item?.platform!=='cli'||item.arch!=='any'||!/^[a-f0-9]{64}$/.test(item.sha256)||
     item.file!=='humanoit-companion-cli-'+item.sha256.slice(0,16)+'.zip')throw Error('Invalid CLI release.')
  const config={
    endpoint:env.AWS_ENDPOINT_URL,bucketName:env.AWS_S3_BUCKET_NAME,
    region:env.AWS_DEFAULT_REGION,urlStyle:env.AWS_S3_URL_STYLE||'virtual',
    accessKeyId:env.AWS_ACCESS_KEY_ID,secretAccessKey:env.AWS_SECRET_ACCESS_KEY
  }
  const objects=hostedObjects(config,item.file)
  if(env.HUMANOIT_CHARACTER_MANIFEST){
    // Pre-upgrade tabs can start new workers long after loading the old
    // mesh. Keep their named pose inputs and digest URLs together.
    const original=JSON.parse(env.HUMANOIT_CHARACTER_MANIFEST)
    const current=env.HUMANOIT_FITTED_CHARACTER_MANIFEST?JSON.parse(env.HUMANOIT_FITTED_CHARACTER_MANIFEST):original
    const read=(key,method)=>bucketObject(config,key).request(method)
    const legacy=characterHost(original,read)
    const fitted=characterHost(current,read,'/character/fitted/')
    objects.character=(req,res,next)=>req.url.startsWith('/character/fitted/')?fitted(req,res,next):legacy(req,res,next)
  }
  return objects
}

export function hostedObjects(config,file){
  const {key,location}=companionObject(config,file)
  return {key,location,library(path,method){
    const record=webObjects.get(path)
    if(!record)return
    return {bytes:record.bytes,response:libraryObject(config,path).request(method)}
  }}
}
