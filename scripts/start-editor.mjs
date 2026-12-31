// Local users get the deployed browser app. Only deploy/web.mjs handles HTTP.
// Companion runs as a separate, explicitly paired process.
import {once} from 'node:events'
import {readFile,realpath} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build,loadEnv} from 'vite'
import {localModelOnly} from './character-runtime/isolated.mjs'
import {localObjects} from '../services/library-preview.mjs'
import {promptedMotion} from '../services/motion-prompt.mjs'
import {webServer} from '../deploy/web.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const host='127.0.0.1'

export function editorPort(args){
  if(!args.length)return 5848
  const value=args.length===2&&args[0]==='--port'?args[1]:
    args.length===1?args[0].match(/^--port=(\d+)$/)?.[1]:null
  if(!['5850','5848','5872'].includes(value))
    throw Error('Run npm run dev or npm run dev -- --port 5850, 5848 or 5872.')
  return Number(value)
}

export async function serveEditor(port,{server=webServer(),request=fetch,read=readFile}={}){
  const url='http://'+host+':'+port+'/'
  try{
    server.listen(port,host)
    await once(server,'listening')
  }catch(error){
    if(error.code!=='EADDRINUSE')throw error
    // A second launch refreshes the existing static editor. Do not mistake
    // an unrelated app or a Vite backend for the same site.
    for(const file of ['editor.html','pack-worker.js']){
      const expected=await read('output/web/'+file)
      const response=await request(url+file,{redirect:'error',signal:AbortSignal.timeout(2500)}).catch(()=>null)
      if(!response?.ok||response.headers.get('content-length')!==String(expected.length)||
         !expected.equals(new Uint8Array(await response.arrayBuffer())))
        throw Error('Port '+port+' is occupied by another server. Choose a different editor port with --port.')
    }
  }
  return url
}

export function editorHome(){
  return process.env.HUMANOIT_HOME||loadEnv('web',root,'HUMANOIT_PREVIEW_HOME').HUMANOIT_PREVIEW_HOME
}

export async function localEditor(){
  const home=editorHome()
  if(!home)throw Error('Set HUMANOIT_HOME to the prepared private preview directory.')
  const {api}=await localModelOnly(home,true)
  return webServer({...api,library:localObjects(home),motion:promptedMotion()})
}

export async function startEditor(argv=[],{logLevel}={}){
  const preview=argv[0]==='--preview'
  const args=preview?argv.slice(1):argv
  const port=preview&&!args.length?5850:editorPort(args)
  process.chdir(root)
  for(const dir of ['output','output/web']){
    try{if(await realpath(dir)!==resolve(dir))throw Error('Unexpected linked output directory '+dir)}
    catch(error){if(error.code!=='ENOENT')throw error}
  }
  // A local build must not inherit a deployment-specific remote editor grant.
  process.env.HUMANOIT_EDITOR_ORIGIN=''
  // Use the web asset allowlist and verified downloads. Never mount public/
  // or serve the checkout, and remove stale files from the generated site.
  const server=await localEditor()
  if(!preview)await build({mode:'web',logLevel,build:{outDir:'output/web',emptyOutDir:true,copyPublicDir:false}})
  await serveEditor(port,{server})
  const url='http://localhost:'+port+'/editor'
  console.log('Humanoit Editor at '+url)
  return url
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  startEditor(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1})
}
