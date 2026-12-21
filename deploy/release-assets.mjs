import {mkdirSync,chownSync,realpathSync} from 'node:fs'
import {readFile,readdir,realpath,rename,unlink,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

const asset=/^[\w.-]+-[\w-]{8}\.(?:js|css)$/
const lifetime=14*86400000

// Called before hostedUsage drops privileges. Never use the database, a
// private pack or a bucket as a fallback origin.
export function releaseDirectory(){
  if(process.env.RAILWAY_VOLUME_MOUNT_PATH!=='/data')return
  const dir='/data/editor-assets'
  try{
    mkdirSync(dir,{recursive:true,mode:0o700})
    if(realpathSync(dir)!==dir)throw Error()
    if(process.getuid?.()===0)chownSync(dir,1000,1000)
    return dir
  }catch{console.warn('Editor asset volume unavailable')}
}

async function publish(dir,name,data){
  const temporary=join(dir,'.'+randomUUID())
  try{
    await writeFile(temporary,data,{flag:'wx',mode:0o600})
    if(!data.equals(await readFile(temporary)))throw Error('Release asset verification failed')
    await rename(temporary,join(dir,name))
  }finally{await unlink(temporary).catch(()=>{})}
}

// The private index records null while a file is active, then the time of
// the first cutover without it. Only regular public files can enter the map.
export async function retainAssets(root,dir,now=Date.now()){
  const previous=new Map()
  if(!dir)return previous
  const source=join(root,'assets')
  if(await realpath(source)!==source||await realpath(dir)!==dir)throw Error('Invalid asset directory')
  const eligible=item=>item.isFile()&&!item.name.startsWith('.')&&asset.test(item.name)
  const current=new Set((await readdir(source,{withFileTypes:true})).filter(eligible).map(item=>item.name))
  const index='.releases.json'
  const entries=await readdir(dir,{withFileTypes:true})
  const last=entries.some(item=>item.name===index&&item.isFile())?
    JSON.parse(await readFile(join(dir,index),'utf8')):{}
  const next=Object.create(null)
  let failed=0
  function degraded(error){
    if(!failed++)console.warn('Editor asset retention degraded',error.code??'verification failed')
  }
  for(const item of entries.filter(eligible)){
    const file=join(dir,item.name)
    if(current.has(item.name)||!Object.hasOwn(last,item.name))continue
    const retired=last[item.name]??now
    if(now-retired>lifetime)await unlink(file).catch(degraded)
    else{
      next[item.name]=retired
      previous.set('assets/'+item.name,file)
    }
  }
  for(const name of current){
    try{
      const data=await readFile(join(source,name))
      await publish(dir,name,data)
      next[name]=null
    }catch(error){
      degraded(error)
      if(Object.hasOwn(last,name))next[name]=null
    }
  }
  await publish(dir,index,Buffer.from(JSON.stringify(next))).catch(degraded)
  console.log('Editor assets in build:',current.size,'retained:',previous.size,'storage errors:',failed)
  return previous
}
