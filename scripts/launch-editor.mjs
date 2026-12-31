// The launcher starts with just Node. Load Vite only after first-run setup.
import {spawn,spawnSync} from 'node:child_process'
import {existsSync,lstatSync} from 'node:fs'
import {resolve} from 'node:path'
import {createInterface} from 'node:readline/promises'
import {fileURLToPath} from 'node:url'

function run(program,args){
  const {error,status}=spawnSync(program,args,{stdio:'inherit'})
  if(error)throw error
  if(status!==0)throw Error('Setup did not finish. Check the message above and open Humanoit again.')
}

async function dependencies(){
  if(existsSync('node_modules/vite/package.json')&&existsSync('node_modules/.package-lock.json'))return
  const modules=lstatSync('node_modules',{throwIfNoEntry:false})
  if(modules&&!modules.isDirectory())throw Error('Choose a fresh checkout without a linked node_modules folder.')
  if(!process.stdin.isTTY)throw Error('Open the launcher in a terminal to approve setup.')
  const input=createInterface({input:process.stdin,output:process.stdout})
  const action=modules?'Replace node_modules and download':'Download'
  try{
    const closed=new Promise(done=>input.once('close',()=>done('')))
    const answer=await Promise.race([input.question(action+' editor dependencies from npm? [y/N] '),closed])
    if(!/^y(es)?$/i.test(answer.trim()))throw Error('Setup cancelled.')
  }finally{input.close()}
  const args=['ci','--include=dev','--ignore-scripts','--no-audit','--no-fund']
  if(process.platform==='win32')run('cmd.exe',['/d','/c','npm.cmd',...args])
  else run('npm',args)
}

function openBrowser(url){
  const [program,...args]=process.platform==='win32'?['cmd.exe','/d','/c','start',url]:
    [process.platform==='darwin'?'open':'xdg-open',url]
  const child=spawn(program,args,{stdio:'ignore'})
  const manual=()=>console.log('Open '+url+' in Chrome or Edge.')
  child.on('error',manual)
  child.on('exit',code=>{if(code!==0)manual()})
  child.unref()
}

export async function launch({open=openBrowser}={}){
  const [major,minor]=process.versions.node.split('.').map(Number)
  if(major<22||major===22&&minor<12)throw Error('Please install Node.js 22.12 or newer from https://nodejs.org/.')
  await dependencies()
  const {editorHome,startEditor}=await import('./start-editor.mjs')
  // --yes only selects the default private folder. The user must accept the
  // publisher's terms in local-setup before any character data is fetched.
  if(!editorHome())run(process.execPath,['scripts/local-setup.mjs','--yes'])
  console.log('Building the local editor. This may take a minute. Keep this window open while editing. Press Ctrl+C to stop.')
  const url=await startEditor([],{logLevel:'error'})
  open(url)
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  process.chdir(fileURLToPath(new URL('../',import.meta.url)))
  launch().catch(error=>{
    console.error(error.message)
    console.error('For setup and repair instructions see docs/local-setup.md.')
    process.exitCode=1
  })
}
