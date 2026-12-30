// Offline-only import references. No profile, normal editor request or
// startup scan reads this store. A matching old file requests one slot.
import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {lstat,mkdir,open,readdir,realpath,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {decodeRecord} from '../../src/character/compatibility.js'
import {makeRecord} from '../../src/character/migration-records.js'
import {importPins,importPrefix,rotationKey,schemaPins} from '../../src/character/legacy-pins.js'
import {recoverSurface,splitSurface} from './legacy-surface.mjs'

const split='separate-seams'
const files={
  'layout-combined':[778046,'5b5b56f9cda1a3c3c74717f4c5c1f85d5e2ec7336b8b982f99bb6f320b6f48f2'],
  [split]:[2288,'9c733299502e8b2994e4be04c1e3610d9f805454a4fd3e9b9c5ec9f4880b1940'],
  'layout-eyeLeft':importPins['layout-eyeLeft'],
  'layout-teeth':[65564,'3136892fb3fb13f483a304ac7c84b2a178094c4ab3bcceb1e79566f05ec05e39'],
  [rotationKey]:importPins[rotationKey]
}
const dependencies={
  'layout-eyeRight':['layout-eyeLeft'],
  'layout-body':['layout-combined',split],
  'layout-head':['layout-combined',split]
}
const directory=home=>resolve(home,'PrivateAssets','LegacyImports-v1')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
function check(name,bytes,pin=importPins[name]){
  if(!pin||bytes?.length!==pin[0]||hash(bytes)!==pin[1])throw Error('Invalid private import record '+name)
  return bytes
}

async function inventory(home){
  const dir=directory(home)
  let info
  try{info=await lstat(dir)}catch(e){if(e.code==='ENOENT')return [];throw e}
  if(!info.isDirectory()||await realpath(dir)!==dir)throw Error('Invalid private import directory.')
  const names=await readdir(dir)
  if(names.some(name=>!Object.hasOwn(files,name)))throw Error('Unexpected private import file.')
  return names
}

async function read(home,name){
  const file=await open(join(directory(home),name),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const info=await file.stat()
    if(!info.isFile()||info.nlink!==1||info.size!==files[name][0])throw Error('Invalid private import file.')
    return check(name,await file.readFile(),files[name])
  }finally{await file.close()}
}

async function save(home,records){
  if(!Object.keys(records).length)return
  const dir=directory(home),base=resolve(home,'PrivateAssets')
  if(await realpath(base)!==base)throw Error('Invalid private assets directory.')
  try{await mkdir(dir,{mode:0o700})}catch(error){if(error.code!=='EEXIST')throw error}
  await inventory(home)
  for(const [name,bytes] of Object.entries(records)){
    check(name,bytes,files[name])
    try{await writeFile(join(dir,name),bytes,{flag:'wx',mode:0o400})}
    catch(error){
      if(error.code!=='EEXIST')throw error
      await read(home,name)
    }
  }
}

// The welded and dental charts have one UV per split row. The original
// texture index lists were exactly 0,1,...,n-1. Eyes use a real permutation.
function implicitTexture(key){
  return key==='layout-combined'||key==='layout-teeth'
}
function completeChart({slot,count,name,ids,uv,vertex,faces,triangleCount}){
  return {slot,count,name,ids,uv,vertex,tex:Uint32Array.from(vertex.keys()),faces,triangleCount}
}

function otherEye(left){
  return {...left,slot:'eyeRight',name:'eyeRight_lod0_mesh'}
}

// Verify both input and reconstruction, including row order and UV roundoff.
// A new or incomplete chart revision must never silently lose correspondence.
export async function writeLegacyImports(home,layouts,rotation){
  const records={}
  if(rotation)records[rotationKey]=check(rotationKey,makeRecord({rotation}))
  for(const [slot,layout] of Object.entries(layouts)){
    const key='layout-'+slot
    const bytes=check(key,makeRecord(layout))
    if(implicitTexture(key)){
      const {tex,...chart}=layout
      check(key,makeRecord(completeChart(chart)))
      records[key]=check(key,makeRecord(chart),files[key])
    }else if(Object.hasOwn(files,key))records[key]=bytes
  }
  const {combined,head,body,eyeLeft,eyeRight}=layouts
  if(head||body){
    if(!head||!body||!combined)throw Error('Incomplete private surface import data.')
    const seams=splitSurface(combined,head,body)
    for(const slot of ['head','body'])check('layout-'+slot,makeRecord(recoverSurface(combined,seams,slot)))
    records[split]=check(split,makeRecord(seams),files[split])
  }
  if(eyeRight){
    if(!eyeLeft)throw Error('Incomplete private eye import data.')
    check('layout-eyeRight',makeRecord(otherEye(eyeLeft)))
  }
  await save(home,records)
}

// Legacy profile ZIP timestamps vary. Verify their canonical contents before
// carrying forward the minimum needed for a future import. Projects retain
// their original attachments and are never read or written by this converter.
export async function separateLegacyImports(home,destination,pins,readPin,upgrade=false){
  const existing={}
  for(const key of await inventory(home))existing[key]=await read(home,key)
  await save(destination,existing)
  if(!upgrade)return
  const layouts={},consumed=[]
  let rotation
  for(const name of Object.keys(pins)){
    if(!(Object.hasOwn(schemaPins,name)||Object.hasOwn(importPins,name)))continue
    const value=await decodeRecord(await readPin(pins[name]))
    if(Object.hasOwn(schemaPins,name)){
      check(name,makeRecord(value),schemaPins[name])
      if(name!=='body-schema')rotation=value.rotation
    }else layouts[name.slice('layout-'.length)]=value
    consumed.push(name)
  }
  await writeLegacyImports(destination,layouts,rotation)
  for(const name of consumed)delete pins[name]
}

const byHash=new Map(Object.entries(importPins).map(([key,[,digest]])=>[digest,key]))
export function legacyImports(home){
  return async path=>{
    if(!path.startsWith(importPrefix))return null
    const name=path.slice(importPrefix.length)
    const key=byHash.get(name)
    if(!key&&name!=='manifest.json')return null
    const available=new Set(await inventory(home))
    if(!available.size)return null
    const has=k=>(dependencies[k]??[k]).every(item=>available.has(item))
    if(!key){
      const pins={}
      for(const [k,[bytes,sha256]] of Object.entries(importPins))if(has(k))pins[k]={bytes,sha256}
      return Buffer.from(JSON.stringify(pins))
    }
    if(!has(key))return null
    const load=async k=>decodeRecord(await read(home,k))
    if(implicitTexture(key))return check(key,makeRecord(completeChart(await load(key))))
    if(Object.hasOwn(files,key))return read(home,key)
    const layout=key==='layout-eyeRight'?otherEye(await load('layout-eyeLeft')):
      recoverSurface(completeChart(await load('layout-combined')),await load(split),key.slice('layout-'.length))
    return check(key,makeRecord(layout))
  }
}
