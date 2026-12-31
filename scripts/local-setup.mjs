// Prepare the private asset directory for the local browser preview.
// It downloads the character files, checks every SHA-256 hash, writes the two
// hash files the loader needs and sets HUMANOIT_PREVIEW_HOME in .env.local.
import {createHash} from 'node:crypto'
import {mkdir,readFile,readdir,realpath,rename,stat,writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {basename,join,resolve,sep} from 'node:path'
import {createInterface} from 'node:readline/promises'
import {fileURLToPath} from 'node:url'
import {contentOrigin,libraryItems,manifestRecord} from '../services/content-catalog.mjs'
import {downloadVerified} from '../services/package-download.mjs'
import {readVerified} from '../services/package-store.mjs'
import files from '../services/pack-files.json' with {type:'json'}

const root=fileURLToPath(new URL('../',import.meta.url))
const defaultSource='https://humanoit.dev/character'
const terms='https://www.unrealengine.com/eula/unrealengine'
const models=['model.json','calibration.bin','body.student','face.student','skinning.student','pose.student','detail.student']
const isMaterial=name=>name==='foot.gz'||name==='lining.bin'||/^makeup-[A-Za-z0-9]+\.gz$/.test(name)
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex')

export function parseArgs(args){
  const out={}
  for(let i=0;i<args.length;i++){
    const arg=args[i]
    if(arg==='--yes')out.yes=true
    else if(arg==='--faces-only')out.facesOnly=true
    else if(arg==='--accept-terms')out.acceptTerms=true
    else if(arg==='--home'||arg==='--source')out[arg.slice(2)]=args[++i]
    else if(arg.startsWith('--home=')||arg.startsWith('--source='))out[arg.slice(2,arg.indexOf('='))]=arg.slice(arg.indexOf('=')+1)
    else throw Error('Unknown option '+arg+'. Use --faces-only, --home <directory>, --source <url>, --yes or --accept-terms.')
  }
  return out
}

// Choosing a directory is not agreement. Only a typed answer or the explicit
// flag lets the first request leave this computer.
export async function confirmTerms({accepted=false,ask,log=console.log,facesOnly=false}){
  if(facesOnly)log('Review the Humanoit content terms for Sora 05 and Lexi before downloading:\nhttps://humanoit.dev/licenses/index.html#library')
  else log('The character files include MetaHuman data from Epic Games. Review the publisher terms before downloading:\n'+terms)
  if(accepted)return
  if(!ask)throw Error('Review the terms, then run again with --accept-terms. Nothing was downloaded.')
  const answer=await ask('Type "I agree" to accept these terms and download: ')
  if(answer.trim().toLowerCase()!=='i agree')throw Error('The terms were not accepted. Nothing was downloaded.')
}

export function setEnvValue(text,key,value){
  const line=key+'='+value
  const lines=text.split('\n')
  const at=lines.findIndex(l=>l.startsWith(key+'='))
  if(at>=0)lines[at]=line
  else{
    if(lines.at(-1)==='')lines.pop()
    lines.push(line)
  }
  return lines.join('\n').replace(/\n*$/,'\n')
}

export function insideCheckout(home,checkout){
  return home===checkout||home.startsWith(checkout+sep)
}

// The loader compares paths exactly, so return the path as the disk spells it.
// An existing folder can be a link, or differ in case from the path typed.
export async function realHome(home){
  return realpath(home).catch(async()=>join(await realpath(resolve(home,'..')),basename(home)))
}

// ~/Humanoit is the checkout itself when the repository was cloned to
// ~/humanoit and the disk ignores case.
export async function defaultHome(candidates,checkout){
  for(const home of candidates){
    if(home&&!insideCheckout(await realHome(home).catch(()=>home),checkout))return home
  }
  return candidates.at(-1)
}

export function plan(manifest){
  const files=manifest?.files
  if(manifest?.version!==1||!files||typeof files!=='object')throw Error('The manifest has an unexpected format.')
  const pick=names=>names.map(name=>{
    const entry=files[name]
    if(!entry||!/^[0-9a-f]{64}$/.test(entry.sha256)||!Number.isInteger(entry.bytes))
      throw Error('The manifest has no valid entry for '+name+'.')
    return {name,bytes:entry.bytes,sha256:entry.sha256}
  })
  return {
    CharacterRuntime:pick(models),
    Materials:pick(Object.keys(files).filter(isMaterial))
  }
}

async function current(path,entry){
  try{
    const bytes=await readFile(path)
    return bytes.length===entry.bytes&&sha256(bytes)===entry.sha256
  }catch{return false}
}

async function fetchBytes(source,entry,request){
  const response=await request(source+'/'+entry.sha256)
  if(!response.ok)throw Error('Download failed for '+entry.name+': HTTP '+response.status)
  const bytes=Buffer.from(await response.arrayBuffer())
  if(bytes.length!==entry.bytes||sha256(bytes)!==entry.sha256)
    throw Error('Hash check failed for '+entry.name+'. The file was not saved.')
  return bytes
}

export async function install({home,source=defaultSource,request=fetch,log=console.log}){
  const manifest=await (async()=>{
    const response=await request(source+'/manifest.json')
    if(!response.ok)throw Error('Manifest download failed: HTTP '+response.status)
    return response.json()
  })()
  const groups=plan(manifest)
  for(const [folder,entries] of Object.entries(groups)){
    const dir=join(home,'PrivateAssets',folder)
    await mkdir(dir,{recursive:true})
    for(const entry of entries){
      const path=join(dir,entry.name)
      if(await current(path,entry)){log('Kept     '+folder+'/'+entry.name);continue}
      const bytes=await fetchBytes(source,entry,request)
      await writeFile(path+'.part',bytes)
      await rename(path+'.part',path)
      log('Saved    '+folder+'/'+entry.name)
    }
    // The loader reads these files and rejects a folder with an extra file.
    const hashes=Object.fromEntries(entries.map(e=>[e.name,e.sha256]))
    await writeFile(join(dir,folder==='Materials'?'manifest.json':'sha256.json'),JSON.stringify(hashes))
    const expected=new Set([...entries.map(e=>e.name),folder==='Materials'?'manifest.json':'sha256.json'])
    const extra=(await readdir(dir)).filter(n=>!expected.has(n))
    if(extra.length)log('Warning  '+folder+' has extra files that the editor rejects: '+extra.join(', '))
  }
  // The Library folder is optional. The editor starts when it is empty.
  await mkdir(join(home,'PrivateAssets','Library'),{recursive:true})
}

// The local browser serves pinned objects by digest, independently of Companion.
export const facePins=libraryItems.filter(item=>['sora-05','lexi'].includes(item.id))
  .flatMap(item=>[manifestRecord(item.revision),...item.keys.map(key=>files[key]),...(item.preview?[item.preview]:[])])

export async function installFaces({home,pins=facePins}){
  const dir=join(home,'PrivateAssets','Library')
  if(await realpath(dir).catch(()=>null)!==dir)
    throw Error('Expected the private Library directory. Run npm run setup:local first and check for linked folders.')
  for(const {bytes,sha256} of pins){
    const pin={bytes,sha256}
    try{await readVerified(dir,sha256,pin);continue}
    catch{/* Repair missing or damaged objects without touching the rest of the library. */}
    await downloadVerified(join(dir,sha256),{...pin,url:contentOrigin+sha256},()=>{})
  }
}

export async function writeEnv(home,envPath=join(root,'.env.local')){
  const old=await readFile(envPath,'utf8').catch(()=>'')
  await writeFile(envPath,setEnvValue(old,'HUMANOIT_PREVIEW_HOME',home))
}

async function currentHome(){
  const text=await readFile(join(root,'.env.local'),'utf8').catch(()=>'')
  return text.match(/^HUMANOIT_PREVIEW_HOME=(.+)$/m)?.[1]
}

async function question(text){
  const rl=createInterface({input:process.stdin,output:process.stdout})
  // Closing the input is a refusal, not a silent exit.
  const closed=new Promise(done=>rl.once('close',()=>done('')))
  try{return await Promise.race([rl.question(text),closed])}
  finally{rl.close()}
}

async function main(){
  const args=parseArgs(process.argv.slice(2))
  const source=(args.source||defaultSource).replace(/\/$/,'')
  const checkout=await realpath(root)
  let home=args.home
  if(args.facesOnly){
    if(args.source)throw Error('Face presets use the Humanoit content library. Omit --source.')
    home||=process.env.HUMANOIT_HOME||process.env.HUMANOIT_PREVIEW_HOME||await currentHome()
    if(!home)throw Error('Run npm run setup:local first.')
  }
  if(!home){
    const folders=['Humanoit','HumanoitAssets'].map(name=>join(homedir(),name))
    const fallback=await defaultHome([await currentHome(),...folders],checkout)
    if(args.yes)home=fallback
    else home=(await question('Private asset directory ['+fallback+']: ')).trim()||fallback
  }
  home=resolve(home.replace(/^~(?=\/|$)/,homedir()))
  const parent=await stat(resolve(home,'..')).catch(()=>null)
  if(!parent?.isDirectory())throw Error('The parent directory does not exist: '+resolve(home,'..'))
  home=await realHome(home)
  if(insideCheckout(home,checkout))throw Error('Choose a directory outside the checkout: '+home)
  console.log('Source: '+(args.facesOnly?contentOrigin:source)+'\nTarget: '+home)
  await confirmTerms({facesOnly:args.facesOnly,accepted:args.acceptTerms,ask:process.stdin.isTTY?question:null})
  if(args.facesOnly){
    await installFaces({home})
    console.log('Sora 05 and Lexi are ready. Reload the local editor.')
    return
  }
  await install({home,source})
  await writeEnv(home)
  console.log('\nSet HUMANOIT_PREVIEW_HOME in .env.local.\nDONE. Run: npm run dev')
}

if(process.argv[1]===fileURLToPath(import.meta.url))main().catch(error=>{
  console.error('Setup failed: '+error.message)
  process.exitCode=1
})
