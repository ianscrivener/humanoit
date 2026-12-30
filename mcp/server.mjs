import {readFile} from 'node:fs/promises'
import {Server} from '@modelcontextprotocol/sdk/server/index.js'
import {CallToolRequestSchema,ListToolsRequestSchema,ListResourcesRequestSchema,ReadResourceRequestSchema,
  ListPromptsRequestSchema,GetPromptRequestSchema,ListResourceTemplatesRequestSchema} from '@modelcontextprotocol/sdk/types.js'
import {z} from 'zod'
import {discovery} from './discovery.mjs'
import {guidePaths} from '../src/automation/tool-catalog.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {pairInput} from '../src/automation/protocol.js'
import {hairBrief} from '../src/automation/hair-guidance.js'
import {createBridge} from './bridge.mjs'
import {pairedEditor} from './paired-editor.mjs'

const catalog=discovery(()=>{
  server.sendToolListChanged().catch(()=>{})
  server.sendResourceListChanged().catch(()=>{})
})
const bridge=createBridge(process.argv[2],undefined,catalog)
const guide=await readFile(new URL('./SKILL.md',import.meta.url),'utf8')
const {version}=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'))
const server=new Server({name:'humanoit',version},{instructions:guide,capabilities:{
  tools:{listChanged:true},resources:{listChanged:true},prompts:{}
}})
// A copied profile identifies this editor's configuration across restarts.
// Existing hosts configured with only an origin retain their own client name.
server.oninitialized=()=>{
  const profile=process.argv[3]
  const client=profile&&/^--profile=[0-9a-f-]{36}$/.test(profile)?profile:server.getClientVersion()?.name
  if(client)bridge.restore(pairedEditor(process.argv[2],client))?.catch(()=>{})
}
// The bundled guides and schemas support offline discovery before pairing.
// Once connected, prefer the authenticated tab's current read-only catalog.
function guideNames(){
  return new Set([...Object.keys(guidePaths),...Object.keys(catalog.guides??{})])
}
async function readGuide(name){
  await catalog.ready
  if(Object.hasOwn(catalog.guides??{},name))return catalog.guides[name]
  if(!Object.hasOwn(guidePaths,name))throw Error('Unknown Humanoit guide.')
  return readFile(new URL('../'+guidePaths[name],import.meta.url),'utf8')
}
server.setRequestHandler(ListResourcesRequestSchema,()=>({
  resources:Array.from(guideNames(),name=>({name,uri:'humanoit://'+name,mimeType:'text/markdown'}))
}))
server.setRequestHandler(ListResourceTemplatesRequestSchema,()=>({resourceTemplates:[]}))
server.setRequestHandler(ReadResourceRequestSchema,async({params:{uri}})=>{
  const name=[...guideNames()].find(key=>uri==='humanoit://'+key)
  if(!name)throw Error('Unknown Humanoit guide.')
  return {contents:[{uri,mimeType:'text/markdown',text:await readGuide(name)}]}
})
server.setRequestHandler(ListPromptsRequestSchema,()=>({prompts:[
  {name:'beard',description:'Fit and verify per-root beard and mustache density from front and profile photos'},
  {name:'hair',description:'Fit an editable hairstyle from approved views'},
  {name:'humanoit',description:'How to work with a paired editor'}
]}))
server.setRequestHandler(GetPromptRequestSchema,async({params:{name}})=>{
  if(!['hair','beard','humanoit'].includes(name))throw Error('Unknown prompt.')
  const text=name==='hair'?catalog.hairBrief??hairBrief:await readGuide(name==='beard'?'beard':'guide')
  return {messages:[{role:'user',content:{type:'text',text}}]}
})

const pair={name:'humanoit_pair',description:'Pair this MCP client with one enabled Humanoit tab using its short-lived code.',
  inputSchema:z.toJSONSchema(pairInput,{target:'draft-7',io:'input'})}
server.setRequestHandler(ListToolsRequestSchema,()=>({tools:[pair,...catalog.tools]}))
server.setRequestHandler(CallToolRequestSchema,async({params:{name,arguments:input={}}},{signal,_meta,sendNotification})=>{
  if(process.env.HUMANOIT_MCP_DEBUG==='1')console.error('[humanoit]',name)
  try{
    const progressToken=_meta?.progressToken
    let progress=0
    const notify=message=>{
      if(progressToken!==undefined&&!signal.aborted)
        sendNotification({method:'notifications/progress',params:{progressToken,progress:++progress,message}}).catch(()=>{})
    }
    let response
    if(name===pair.name){
      const {code,port}=pairInput.parse(input)
      await bridge.pair(code,signal,port)
      await catalog.ready
      response={connected:true,...(bridge.sessionOnly&&{
        warning:'The local MCP server could not save this pairing. Keep this process running and check that Humanoit can write to its application data folder.'
      })}
    }else response=await bridge.call(name,input,signal,notify)
    const {image,...result}=response
    const content=[{type:'text',text:JSON.stringify(result)}]
    if(image)content.push({type:'image',...image})
    return {content,structuredContent:result}
  }catch(e){return {isError:true,content:[{type:'text',text:e.message}]}}
})
process.stdin.once('end',()=>bridge.close())
server.onclose=()=>bridge.close()
await server.connect(new StdioServerTransport())
