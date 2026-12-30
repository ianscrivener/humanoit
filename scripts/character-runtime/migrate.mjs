// One-time, local-only conversion. Read verified inputs from the user's
// existing installation. Never serve the source store or modify a project.
import {readMountedFile} from '../../services/package-store.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {createHash} from 'node:crypto'
import {mkdir,readFile,realpath,writeFile,rename} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {readRuntime} from '../../src/epic/package-reader.js'
import {readArchive} from '../../src/dna/face.js'
import {makeRecord} from '../../src/character/migration-records.js'
import {writeLegacyImports} from './legacy-imports.mjs'
import {assembly} from '../../src/dna/archive.js'
import {layout,slots} from '../../src/conform/topology.js'
import {topology} from '../../src/state/normals.js'
import {fitStateNormals} from './state-record.mjs'
import {retainedProfileRecords} from './local-compatibility.mjs'
import {loadIsolated} from './isolated.mjs'

process.umask(0o077)
const {loadEnv}=await import('vite')
const preview=process.argv[2]||process.env.HUMANOIT_HOME||loadEnv('web',process.cwd(),'HUMANOIT_PREVIEW_HOME').HUMANOIT_PREVIEW_HOME
if(!preview)throw Error('Specify your private preview directory or set HUMANOIT_PREVIEW_HOME.')
const home=await realpath(preview)
const parent=await realpath(join(home,'PrivateAssets'))
const repo=await realpath(new URL('../..',import.meta.url))
if(parent===repo||parent.startsWith(repo+'/')||parent!==resolve(home,'PrivateAssets'))throw Error('Choose a private preview outside the checkout.')
const dir=join(parent,'ProjectMigration')
const pins=await retainedProfileRecords(home)
await mkdir(dir,{recursive:true})
if(await realpath(dir)!==dir)throw Error('Invalid conversion directory.')
const {body,scan}=await loadIsolated(home)
const digest=b=>createHash('sha256').update(b).digest('hex')
async function put(name,bytes){
  const sha256=digest(bytes),path=join(dir,sha256)
  try{await writeFile(path,bytes,{flag:'wx'})}
  catch(e){if(e.code!=='EEXIST'||digest(await readFile(path))!==sha256)throw e}
  pins[name]={sha256,bytes:bytes.length}
}
async function record(name,data){
  await put(name,makeRecord(data))
  if(name==='normals'&&data.version===3)pins[name].version=3
}
async function optional(name,fn){
  try{await fn()}catch(error){console.warn('Skipped',name,error.message)}
}
for(const [key,entry] of Object.entries(files)){
  if(['stockings','textiles','momentum'].includes(entry.group))
    await optional(key,async()=>put(key,await readMountedFile(key)))
}
const a=await assembly(),t=await readArchive()
const layouts=Object.fromEntries(await Promise.all(Object.keys(slots).map(async key=>[key,await layout(key)])))
if(!body.surfaceFlow)for(const [key,data] of Object.entries(layouts))await record('layout-'+key,data)
await writeLegacyImports(home,body.surfaceFlow?layouts:{},t.rotation)
if(!scan.program){
  const masks=new Float32Array((await readRuntime('epic/custom-masks.bin')).slice().buffer)
  if(body.skinBalance){
    const {fitScanPasses}=await import('./scan-support.mjs')
    await record('passes',fitScanPasses(body,scan.maskNames,{masks}).record)
  }else await record('passes',{masks})
  const {selection}=await import('../../src/conform/fit-template.js')
  const samples={}
  for(const key of ['body','combined']){
    const known=new Uint8Array(body.vertexCount)
    if(key==='body')for(const i of a.bodyIndex0)known[i]=1
    else known.fill(1)
    samples[key]=selection(a,known,key==='body')
  }
  const {fitTemplateSamples}=await import('./scan-anchors.mjs')
  await record('samples',scan.anchorFit===1?fitTemplateSamples(body,samples).record:samples)
}
const subset=(obj,re)=>Object.fromEntries(Object.entries(obj).filter(([key])=>re.test(key)))
const normals={faces:await topology(),...subset(a,/^(ids|w|delta)[123]$/)}
await record('normals',await fitStateNormals(body,normals))
const tmp=join(dir,'inventory-'+process.pid)
await writeFile(tmp,JSON.stringify(pins),{flag:'wx'})
await rename(tmp,join(dir,'manifest.json'))
console.log('Converted',Object.keys(pins).length,'local resources')
