import {parseArgs} from 'node:util'
import {existsSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {prepare} from '../drawing.mjs'
import {attachNormal} from './project.mjs'
import {privatePath,read,save} from './private.mjs'

const text={type:'string'}
const {values:v,positionals}=parseArgs({allowPositionals:true,options:{out:text,strength:text,scatter:text,'verify-url':text}})
const [source,bake]=positionals
if(positionals.length!==2||!source.endsWith('.humanoit')||!v.out)
  throw Error('Usage: node scripts/fit/normal-study/attach.mjs PROJECT.humanoit BAKE_DIR --out NEW_PRIVATE_DIR [--strength 100] [--scatter 100] [--verify-url LOCAL_DEV_URL]')
const path=resolve(v.out)
if(existsSync(path))throw Error('Choose a new output folder.')
const parent=await privatePath(dirname(path))
const sourceBytes=await read(source,256e6)
const png=await read(join(bake,'normal.png'),40e6)
const manifest=JSON.parse(await read(join(bake,'report.json'),4e6))
const number=value=>value===undefined?undefined:value.trim()===''?NaN:Number(value)
const {bytes,report}=attachNormal(sourceBytes,png,manifest,{strength:number(v.strength),scatter:number(v.scatter)})
if(v['verify-url']){
  const {verifyTexture}=await import('./verify.mjs')
  const stage=await mkdtemp(join(parent,'.normal-study-'))
  try{
    const file=join(stage,'trial.humanoit')
    await save(file,bytes)
    report.render=await verifyTexture(v['verify-url'],file,report)
  }finally{await rm(stage,{recursive:true,force:true})}
}
const dest=await prepare(path)
await save(join(dest,'candidate.humanoit'),bytes)
await save(join(dest,'report.json'),JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify(report))
