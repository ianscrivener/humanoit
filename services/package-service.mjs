import {mkdir,mkdtemp,writeFile,rename,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {availableMountedFiles,modelRoot,readMountedModel,readMountedFile,validate} from './package-store.mjs'
import files from './pack-files.json' with {type:'json'}
import {managed,modelRoute,fileRoute,packageBase,packageRoutes,textileKeys} from './package-catalog.mjs'
import {downloadVerified} from './package-download.mjs'
import {libraryRoute,libraryStatusRoute,manifestRecord} from './content-catalog.mjs'
import {libraryStore} from './content-store.mjs'
import {characterBase,characterPackages,characterRoute} from './character-catalog.mjs'
import {installCharacter,inspectCharacter} from './character-install.mjs'
import {setupCharacterTools} from './character-tools/setup.mjs'
import {SetupError} from './character-download.mjs'

const loopback=new Set(['127.0.0.1','::1','::ffff:127.0.0.1'])
const builds=new Map(Object.keys(characterPackages).map(id=>[characterRoute(id),id]))
const ids=new Map(Object.keys(managed).map(id=>[modelRoute(id),id]))

// Keep generated files separate from user-selected packs. Conversion runs
// only after review, in a private staging directory on the same volume.
async function install(id,root,download,progress,signal){
  const item=managed[id],target=join(root,item.path)
  if(!item.key)return download(target,item,progress,signal)
  if(id!=='anatomy'&&id!=='lowerLeg')throw Error('Unknown converter.')
  const {convertAtlas,convertLeg}=await import('./package-convert.mjs')
  const temp=await mkdtemp(join(root,'.prepare-'))
  try{
    const convert=id==='lowerLeg'?convertLeg:convertAtlas
    const bytes=await convert({progress,signal})
    validate(bytes,files[item.key])
    const path=join(temp,item.path)
    await writeFile(path,bytes,{flag:'wx',mode:0o600,signal})
    signal.throwIfAborted()
    await rename(path,target)
  }finally{await rm(temp,{recursive:true,force:true})}
}

export function packageHandler({root=modelRoot,pack,source,download=downloadVerified,profile}={}){
  const library=libraryStore({root,pack,source,download})
  const busy=new Set()
  let prepared
  async function prepareTools(options){
    if(prepared)return
    prepared=await setupCharacterTools(options)
  }
  const model=id=>readMountedModel(id,pack,root,source)
  return async function handle(req,res,next){
    const methods=packageRoutes.get(req.url)
    if(!methods)return next()
    const {host,origin}=req.headers
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Content-Type-Options','nosniff')
    const json=(status,data)=>res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(data))
    const expected=(req.socket.encrypted?'https://':'http://')+host
    if(!loopback.has(req.socket.remoteAddress)||!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)||
       origin!==undefined&&origin!==expected||req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')
      return json(403,{error:'Local requests only.'})
    if(!methods.includes(req.method))return json(405,{error:'Unsupported method.'})
    const id=ids.get(req.url)
    const group=builds.get(req.url)
    const content=req.url===libraryRoute
    const [revision,index,...extra]=(req.headers['x-humanoit']||'').split(':')
    if(content||req.url===libraryStatusRoute){
      try{manifestRecord(revision)}
      catch{return json(400,{error:'Invalid library revision.'})}
      if(extra.length||(content&&req.method==='GET'?!/^(0|[1-9]\d?)$/.test(index):index!==undefined))
        return json(400,{error:'Invalid library request.'})
    }
    if(req.method==='GET'){
      if(req.url===libraryStatusRoute){
        try{return json(200,{installed:true,bytes:await library.check(revision)})}
        catch{return json(200,{installed:false})}
      }
      if(req.url===characterBase){
        const job=new AbortController()
        res.once('close',()=>job.abort())
        try{
          const state=await inspectCharacter(pack,root,job.signal,source,profile)
          return json(200,state)
        }
        catch{if(!res.destroyed)return json(500,{error:'Could not verify character files.'});return}
      }
      if(req.url===packageBase){
        const installed=await Promise.all(Object.keys(managed).map(async name=>{
          try{await model(name);return name}catch{return null}
        }))
        const present=new Set(await availableMountedFiles(pack,root,source))
        if(profile)for(const key of profile.keys())present.add(key)
        if(profile?.addons)for(const key of profile.addons.keys())present.add(key)
        // The editor uses this inventory to avoid requesting absent or
        // corrupted optional maps from Companion. Recheck on actual use.
        await Promise.all(textileKeys.filter(key=>present.has(key)).map(async key=>{
          try{await readMountedFile(key,pack,root,source)}catch{present.delete(key)}
        }))
        // File discovery checks size only. A damaged conversion is not installed.
        for(const [name,item] of Object.entries(managed))if(item.key){
          if(installed.includes(name))present.add(item.key)
          else if(!profile?.addons?.has(item.key)&&!profile?.has(item.key))present.delete(item.key)
        }
        return json(200,{present:[...present],installed:installed.filter(Boolean)})
      }
      try{
        const key=req.url.slice(fileRoute('').length)
        if(!id&&!content&&profile?.has(key))return json(404,{error:'Use the local character runtime.'})
        const bytes=content?await library.get(revision,Number(index)):
          id?await model(id):profile?.addons?.get(key)??await readMountedFile(key,pack,root,source)
        return res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length}).end(bytes)
      }catch{return json(404,{error:'Missing or incompatible package file.'})}
    }
    const item=content?{revision}:group?characterPackages[group]:managed[id]
    if(!item||origin!==expected||req.headers['x-humanoit']!==item.revision||
       req.headers['transfer-encoding']||Number(req.headers['content-length']||0)!==0)
      return json(400,{error:'Review the current package terms first.'})
    // Serialize assembly across groups that share DNA and source bundles.
    const job=content?'library':group?'character':id
    if(busy.has(job))return json(409,{error:'Already installing. Check again shortly.'})
    busy.add(job)
    const controller=new AbortController()
    res.once('close',()=>{if(!res.writableEnded)controller.abort()})
    res.writeHead(200,{'Content-Type':'application/x-ndjson'})
    const report=event=>res.write(JSON.stringify(event)+'\n')
    try{
      if(content){
        const bytes=await library.install(revision,report,controller.signal)
        report({bytes,verified:true})
        return
      }
      if(group){
        await installCharacter(group,{pack,root,progress:report,signal:controller.signal,prepareTools})
        report({bytes:item.bytes,verified:true})
        return
      }
      report({bytes:0})
      try{await model(id)}
      catch{
        await mkdir(root,{recursive:true,mode:0o700})
        await install(id,root,download,bytes=>report({bytes}),controller.signal)
        await model(id)
      }
      report({bytes:item.bytes,verified:true})
    }catch(error){
      if(group)prepared=undefined
      if(!res.destroyed)report({error:error instanceof SetupError?error.message:'Could not download and verify this package. Check your connection and disk space, then retry.'})
    }finally{busy.delete(job);res.end()}
  }
}
export function localPackages(profile){
  return {
    name:'humanoit-packages',
    configureServer(server){server.middlewares.use(packageHandler({profile}))}
  }
}
export const packageService=localPackages()
