import {chmodSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {humanoitPaths} from './humanoit-home.mjs'
import {join} from 'node:path'
import {createRequire} from 'node:module'

const dataDir=()=>humanoitPaths().settings
// Missing switches preserve the behavior of existing installations.
const switches=['geminiEnabled','geminiHair','geminiLips','tripoEnabled','tripoSingle','tripoMulti','meshyEnabled',
  'byteplusEnabled','falEnabled','replicateEnabled','alibabaEnabled','alibabaChina']
// Other providers use the environment name of their key, for example FAL_KEY.
const keyRef=id=>typeof id==='string'&&/^[A-Z][A-Z0-9_]{2,63}$/.test(id)
const valid=data=>data&&typeof data==='object'&&!Array.isArray(data)&&Object.entries(data).every(([id,key])=>
  switches.includes(id)?typeof key==='boolean':(['gemini','tripo','meshy'].includes(id)||keyRef(id))&&(key===null||typeof key==='string'&&/^[!-~]{1,1024}$/.test(key)))

// Local, infrequent operations. Read on demand so dev, preview and restarted
// servers share changes without rebuilding services or resetting paid job IDs.
export function keyStore(dir=dataDir()){
  const file=join(dir,'api-keys.json')
  function read(){
    try{
      const keys=JSON.parse(readFileSync(file,'utf8'))
      if(!valid(keys))throw Error()
      return keys
    }catch(e){
      if(e.code==='ENOENT')return {}
      throw Error('Could not read Humanoit API keys.')
    }
  }
  function status(){
    const data=read()
    const result={gemini:!!data.gemini,tripo:!!data.tripo}
    for(const key of Object.keys(data))if(keyRef(key))result[key]=true
    if(data.meshy)result.meshy=true
    for(const key of switches)if(typeof data[key]==='boolean')result[key]=data[key]
    return result
  }
  function save(changes){
    if(!valid(changes)||!Object.keys(changes).length)throw Error('Invalid API keys.')
    const keys={...read(),...changes}
    for(const id of Object.keys(keys))if(keys[id]===null)delete keys[id]
    mkdirSync(dir,{recursive:true,mode:0o700})
    chmodSync(dir,0o700)
    const tmp=join(dir,randomUUID()+'.tmp')
    try{
      writeFileSync(tmp,JSON.stringify(keys),{flag:'wx',mode:0o600,flush:true})
      renameSync(tmp,file)
    }finally{rmSync(tmp,{force:true})}
    return status()
  }
  return {read,status,save}
}

export function providerConfig(server,store=keyStore()){
  // Keep the separate Vertex project and model overrides. API keys are
  // sourced exclusively from the user's local Humanoit settings.
  // The standalone companion has neither a Vite dependency nor a project .env.
  const env=server.config?createRequire(import.meta.url)('vite').loadEnv(server.config.mode,server.config.root,'FORMA_'):process.env
  return {
    FORMA_GOOGLE_PROJECT:env.FORMA_GOOGLE_PROJECT,
    FORMA_GOOGLE_TOKEN:env.FORMA_GOOGLE_TOKEN,
    FORMA_TRIPO_MODEL:env.FORMA_TRIPO_MODEL,
    get integrations(){return store.status()},
    get GEMINI_API_KEY(){return store.read().gemini},
    get TRIPO_API_KEY(){return store.read().tripo},
    get MESHY_API_KEY(){return store.read().meshy},
    // services/providers/models.mjs contains the key name for each provider.
    keyFor(ref){return keyRef(ref)?store.read()[ref]:undefined}
  }
}

export function keysMiddleware(store=keyStore()){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Type','application/json')
    const fail=(code,error)=>{res.statusCode=code;res.end(JSON.stringify({error}))}
    const {host,origin}=req.headers
    const local=/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)&&
      ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    const sameOrigin=origin===(req.socket.encrypted?'https://':'http://')+host
    if(!local||req.headers['x-humanoit']!=='settings'||(!sameOrigin&&(origin||req.method!=='GET')))
      return fail(403,'Local editor access only.')
    try{
      if(req.url!=='/')return fail(404,'Unknown settings request.')
      if(req.method==='GET')return res.end(JSON.stringify(store.status()))
      if(req.method!=='POST'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']))return fail(400,'Expected JSON.')
      const chunks=[]
      let size=0
      for await(const chunk of req){
        size+=chunk.length
        if(size>4096)return fail(413,'Request too large.')
        chunks.push(chunk)
      }
      let changes
      try{changes=JSON.parse(Buffer.concat(chunks))}catch{return fail(400,'Invalid settings.')}
      if(!valid(changes)||!Object.keys(changes).length)return fail(400,'Check the integration settings and API keys.')
      res.end(JSON.stringify(store.save(changes)))
    }catch{
      fail(500,'Cannot access your local Humanoit settings. Check file permissions.')
    }
  }
}
function setup(server){
  server.middlewares.use('/api/humanoit/keys',keysMiddleware())
}
export const apiKeys={name:'humanoit-api-keys',configureServer:setup,configurePreviewServer:setup}
