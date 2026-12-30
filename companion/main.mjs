// The CLI installer and optional native launchers start the same service.
// No Vite server, static file mount or unrestricted file paths are exposed.
// Project routes exist only when HUMANOIT_PROJECTS names a folder to serve.
import {createHash} from 'node:crypto'
import {createServer} from 'node:net'
import {mcpPorts} from './ports.mjs'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createCompanion,projectRoutes} from './server.mjs'
import {nativeCapabilities} from './native.mjs'
import {libraryProtocol} from '../services/content-catalog.mjs'
import {packageRoutes} from '../services/package-catalog.mjs'
import {companionPaths,humanoitPaths} from '../services/humanoit-home.mjs'
import {packageHandler} from '../services/package-service.mjs'
import {wizardService} from '../services/wizard.mjs'
import {apiKeys} from '../services/api-keys.mjs'
import {hairService} from '../services/hair-studio.mjs'
import {lipService} from '../services/lips.mjs'
import {voiceService} from '../services/speech.mjs'
import {clothService} from '../services/cloth-bake.mjs'
import {motionPrompt} from '../services/motion-prompt.mjs'
import {projectMiddleware} from '../services/projects.mjs'

const projectsPrefix='/api/humanoit/projects'
// An opaque ID tells the editor that files belong to this folder. The path
// itself never leaves the computer.
const projectsFolder=()=>process.env.HUMANOIT_PROJECTS?humanoitPaths().projects:null
const folderId=dir=>'companion-'+createHash('sha256').update(dir).digest('hex').slice(0,16)

function origins(){
  const allowed=[5850,5848,5872].flatMap(port=>['http://127.0.0.1:'+port,'http://localhost:'+port])
  try{
    const config=JSON.parse(readFileSync(new URL('./origin.json',import.meta.url),'utf8'))
    allowed.push(config.origin)
  }catch(e){if(e.code!=='ENOENT')throw e}
  if(process.env.HUMANOIT_EDITOR_ORIGIN)allowed.push(process.env.HUMANOIT_EDITOR_ORIGIN)
  return allowed
}

// Test binding locally. Never send probes or a pairing challenge to an
// unrelated application already occupying the default bridge port.
export async function chooseBridgePort(candidates=mcpPorts){
  for(const port of candidates){
    const available=await new Promise(resolve=>{
      const probe=createServer(socket=>socket.destroy())
      probe.once('error',()=>resolve(false))
      probe.listen(port,'127.0.0.1',()=>probe.close(()=>resolve(true)))
    })
    if(available)return port
  }
}

export async function capabilities(key){
  // Prompts come with the connection, because a Companion without them rejects
  // a status request that names them.
  const services={packages:{available:true,api:1,security:1,tools:true,library:libraryProtocol,lowerLeg:true},connection:{available:true,motion:1},keys:{available:true},wizard:{available:true,api:1},hair:{available:true},lips:{available:true}}
  const folder=projectsFolder()
  if(folder)services.connection.projects=folderId(folder)
  if(!key||key==='mcp'){
    const port=await chooseBridgePort()
    services.mcp=port?{available:true,api:1,backend:'stdio',port,command:process.execPath,
      args:[fileURLToPath(new URL('../mcp/server.mjs',import.meta.url))]}:
      {available:false,reason:'All MCP ports are busy. Close another assistant connection, then check again.'}
  }
  // A prompt for keys or MCP should never start Python or warm up the GPU.
  if(key&&Object.hasOwn(services,key))return {[key]:services[key]}
  const native=await nativeCapabilities(key)
  return key?native:{...services,...native}
}

export function companionServer({origins:allowed=origins(),port=5868,grants,updates}={}){
  const handlers=[]
  const grantFile=humanoitPaths().connections
  const folder=projectsFolder()
  const projects=folder&&projectMiddleware(folder)
  const server=createCompanion({origins:allowed,port,capabilities,services,grantFile,grants,updates,projects:!!projects})
  // Adapt only the mount-prefix convention used by our local middleware.
  // The companion validates the exact route and origin before dispatch.
  const middlewares={use(prefix,handler){
    if(typeof prefix==='function')handlers.push({prefix:'',handler:prefix})
    else handlers.push({prefix,handler})
  }}
  const background=[]
  server.backgroundBusy=()=>background.some(busy=>busy())
  // Cloth takes every path the others leave, so it goes last.
  for(const service of [apiKeys,wizardService,hairService,lipService,voiceService,motionPrompt,clothService])
    service.configureServer({middlewares,httpServer:server,trackBackgroundJob:busy=>background.push(busy)})
  const packages=packageHandler(companionPaths())
  function services(req,res){
    if(packageRoutes.has(req.url))return packages(req,res)
    if(projects&&projectRoutes.has(req.url.split('?')[0])){
      req.url=req.url.slice(projectsPrefix.length)||'/'
      return projects(req,res)
    }
    const entry=handlers.find(({prefix})=>!prefix||req.url===prefix||req.url.startsWith(prefix+'/'))
    req.url=req.url.slice(entry.prefix.length)||'/'
    return entry.handler(req,res,()=>res.writeHead(404).end())
  }
  return server
}

export async function startCompanion(release){
  const server=release?await (await import('./update.mjs')).managedServer(release,companionServer):companionServer()
  server.on('error',error=>{
    console.error(error.code==='EADDRINUSE'?'Port 5868 is in use. Check whether Humanoit Companion is already running.':'Could not start Humanoit Companion.')
    process.exitCode=1
  })
  server.listen(5868,'127.0.0.1',()=>console.log('Humanoit Companion ready at http://127.0.0.1:5868'))
  function stop(){
    server.close()
    server.closeAllConnections()
  }
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))startCompanion()
