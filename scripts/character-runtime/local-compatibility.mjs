import {lstat,mkdir,readFile,realpath,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'

// The profile upgrade supplies these records. Re-running project migration
// must keep the installed UV atlas and the fitted attachment conversions.
export async function retainedProfileRecords(home){
  const {dir,pins}=await inventory(home,true)
  const records={}
  for(const [name,pin] of Object.entries(pins)){
    if(/^native-relief-[0-8]$/.test(name)){
      if(pin?.bytes!==2048*2048*4)throw Error('Invalid body detail map size.')
    }else if(!['dental-frames','dental-edits','eye-edits','layout-teeth-8050','foot-cover-v1'].includes(name))continue
    await verifiedObject(dir,pin)
    records[name]=pin
  }
  return records
}

// Only carry live, verified compatibility records into the new private home.
// The built-in Petite card already ships with its own thumbnail.
export async function copyProjectRecords(home,destination,refits={},{separateImports=false,proceduralScan=false}={}){
  const {dir,pins}=await inventory(home)
  delete pins['petite.jpg']
  // The new fitter generates these fields from its own surface. Older
  // profiles can upgrade even if these optional records are unavailable.
  if(proceduralScan){
    delete pins.passes
    delete pins.samples
  }
  const objects=new Map()
  for(const pin of Object.values(pins))objects.set(pin?.sha256,await verifiedObject(dir,pin))
  const {separateLegacyImports}=await import('./legacy-imports.mjs')
  await separateLegacyImports(home,destination,pins,pin=>objects.get(pin.sha256),separateImports)
  for(const [name,refit] of Object.entries(refits)){
    if(!Object.hasOwn(pins,name))continue
    const {decodeRecord}=await import('../../src/character/compatibility.js')
    const {makeRecord}=await import('../../src/character/migration-records.js')
    const source=objects.get(pins[name].sha256)
    const result=await refit(await decodeRecord(source))
    if(!result||typeof result!=='object')throw Error('Missing fitted record '+name)
    const data=makeRecord(result),sha256=createHash('sha256').update(data).digest('hex')
    pins[name]={bytes:data.length,sha256}
    if(name==='normals'&&result.version===3)pins[name].version=3
    objects.set(sha256,data)
  }
  const target=resolve(destination,'PrivateAssets/ProjectMigration')
  await mkdir(target)
  for(const hash of new Set(Object.values(pins).map(p=>p.sha256)))
    await writeFile(resolve(target,hash),objects.get(hash),{flag:'wx'})
  await writeFile(resolve(target,'manifest.json'),JSON.stringify(pins),{flag:'wx'})
}

async function inventory(home,allowUnfinished=false){
  const dir=resolve(home,'PrivateAssets/ProjectMigration')
  const file=resolve(dir,'manifest.json')
  let info
  try{
    if(await realpath(dir)!==dir)throw Error('Unexpected migration directory.')
    if(allowUnfinished)info=await lstat(file)
  }catch(error){
    if(error.code!=='ENOENT')throw error
    return {dir,index:Buffer.from('{}'),pins:{}}
  }
  info??=await lstat(file)
  if(!info.isFile()||info.nlink!==1||info.size>4000000)throw Error('Invalid migration inventory.')
  const index=await readFile(file)
  const pins=JSON.parse(index)
  if(pins===null||typeof pins!=='object'||Array.isArray(pins))throw Error('Invalid migration inventory.')
  return {dir,index,pins}
}

async function verifiedObject(dir,pin){
  const {sha256,bytes}=pin??{}
  if(typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256)||!Number.isSafeInteger(bytes)||bytes<=0||bytes>64000000)
    throw Error('Invalid migration entry.')
  const path=resolve(dir,sha256),stat=await lstat(path)
  if(!stat.isFile()||stat.nlink!==1||stat.size!==bytes)throw Error('Invalid migration object.')
  const data=await readFile(path)
  if(createHash('sha256').update(data).digest('hex')!==sha256)throw Error('Damaged migration object.')
  return data
}

export async function mountCompatibility(home,routes){
  const prefix='/character/local/'
  const {dir,index,pins}=await inventory(home)
  for(const pin of Object.values(pins)){
    const data=await verifiedObject(dir,pin)
    const {sha256}=pin
    routes.set(prefix+sha256,data)
    if(pins['Addons/stockings/contact.txt']?.sha256===sha256)routes.set(prefix+'contact',data)
  }
  routes.set(prefix+'manifest.json',index)
}
