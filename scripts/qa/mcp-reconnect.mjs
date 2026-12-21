// Isolated editor profile, separate bridge port and temporary MCP home.
// Exercise the visible Settings controls, including before Enable and
// while the assistant has exited. Never touch the live clipboard.
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright-core'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'

const origin=new URL(process.env.HUMANOIT_URL||'http://127.0.0.1:5848').origin
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
const port=25867
const home=await mkdtemp(join(tmpdir(),'humanoit-assistant-'))
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
const context=await browser.newContext({viewport:{width:1280,height:840}})
const errors=[]
context.on('weberror',event=>errors.push(event.error().message))
await context.addInitScript(()=>{
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}})
})
await context.route('**/companion/ports.mjs*',route=>route.fulfill({
  contentType:'application/javascript',body:'export const mcpPorts=['+port+']'
}))
await context.route('**/api/humanoit/projects**',route=>route.fulfill({json:{projects:[]}}))
await context.route('**/api/humanoit/keys',route=>route.fulfill({json:{gemini:false,tripo:false}}))
await context.route('**/api/humanoit/wizard/**',route=>route.abort())
await context.route('**/api/humanoit/wizard/template',async route=>{
  const image=await page.evaluate(()=>document.createElement('canvas').toDataURL())
  await route.fulfill({contentType:'image/png',body:Buffer.from(image.split(',')[1],'base64')})
})
let page=await context.newPage(),client
const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:10000})
const closeSettings=()=>page.locator('.settings-footer').getByRole('button',{name:'Cancel'}).click()
const fields=['Allow editor control','Allow viewport captures','Allow project files']
const toggle=name=>page.getByText(name,{exact:true}).click({timeout:5000})
async function check(expected){
  for(const [i,name] of fields.entries())
    assert.equal(await page.getByRole('checkbox',{name}).isChecked(),expected[i],name)
}
async function openClient(args,name='humanoit-reopen-test'){
  client=new Client({name,version:'1.0'})
  await client.connect(new StdioClientTransport({command:process.execPath,args,
    env:{HOME:home,USERPROFILE:home,LOCALAPPDATA:home,XDG_CONFIG_HOME:home}}))
}
async function inspect(){
  const result=await client.callTool({name:'humanoit_inspect',arguments:{}},undefined,{timeout:15000})
  assert.ok(!result.isError,result.content[0].text)
  return result.structuredContent
}
async function settings(){
  // Loading the character pack and initializing WebGL come before MCP
  // restoration. Check the assistant separately once the editor is ready.
  await page.locator('html[data-ready="true"]').waitFor({state:'attached',timeout:90000})
  await page.getByRole('button',{name:'AI assistant settings'}).waitFor({timeout:10000})
  await click('AI assistant settings')
  await page.getByText('Allow project files',{exact:true}).waitFor()
}
async function credentials(){
  await page.waitForFunction(()=>window.copied?.includes('with code '))
  return page.evaluate(()=>{
    const code=window.copied.match(/with code ([0-9a-f-]+)/)?.[1]
    const args=JSON.parse(window.copied.match(/with this exact configuration (\{.*?\})/)[1]).args
    const wizardId=window.copied.match(/"wizardId":"([a-f0-9-]+)"/)?.[1]
    window.copied=''
    return {code,args,wizardId}
  })
}
async function poll(wizardId){
  const result=await client.callTool({name:'humanoit_wizard_poll',arguments:{wizardId}},undefined,{timeout:15000})
  assert.ok(!result.isError,result.content[0].text)
  assert.equal(result.structuredContent.state.id,wizardId)
  return result.structuredContent.revision
}
async function useOlderBrowserRecord(){
  // Simulate a paired tab from before the client saved named profiles.
  // Leave the synthetic browser proof in IndexedDB and remove only the flag.
  await page.evaluate(async()=>{
    const {link}=JSON.parse(localStorage.getItem('humanoit.mcp.preferences'))
    const db=await new Promise((resolve,reject)=>{
      const open=indexedDB.open('humanoit.mcp')
      open.onsuccess=()=>resolve(open.result)
      open.onerror=()=>reject(open.error)
    })
    try{
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('links','readwrite'),store=tx.objectStore('links')
        const read=store.get(link)
        read.onsuccess=()=>{
          if(!read.result?.profile)return tx.abort()
          delete read.result.profile
          store.put(read.result,link)
        }
        tx.oncomplete=resolve
        tx.onabort=()=>reject(tx.error??Error('Missing test profile'))
      })
    }finally{db.close()}
  })
  await page.reload()
}
try{
  await page.goto(origin)
  await click('New Project')
  await page.waitForFunction(()=>document.documentElement.dataset.ready==='true',null,{timeout:60000})
  await click('Open wizard')
  await page.locator('.hw-pair').click({timeout:60000})
  for(const name of fields)await toggle(name)
  await check([true,true,true])
  await closeSettings()
  await page.reload()
  await page.locator('.hw-pair').click({timeout:30000})
  await check([true,true,true])
  await click('Enable MCP')
  await page.getByText('Local connection · Port '+port,{exact:true}).waitFor({timeout:5000})
  await click('Copy pairing and wizard instructions')
  let {code,args,wizardId}=await credentials()
  assert.ok(code&&args[0]===resolve('mcp/server.mjs')&&args[1]===origin&&args[2].startsWith('--profile='))
  await page.reload()
  await settings()
  await check([true,true,true])
  await closeSettings()
  await openClient(args)
  const paired=await client.callTool({name:'humanoit_pair',arguments:{code,port}})
  assert.ok(!paired.isError,paired.content[0].text)
  let status=await inspect()
  assert.ok(status.access==='control'&&status.capture&&status.files)
  const revision=await poll(wizardId)
  console.log('Checked choices before Enable, restored them, and paired with the original code after reloading.')
  await settings()
  assert.equal((await inspect()).busy,true)
  await page.evaluate(()=>window.dispatchEvent(new Event('humanoit-projects-changed')))
  await check([true,true,true])
  assert.equal((await inspect()).files,true)
  await toggle(fields[2])
  await check([true,true,false])
  page.once('dialog',dialog=>dialog.accept())
  await toggle(fields[2])
  await check([true,true,true])
  await toggle(fields[0])
  await check([false,false,false])
  await closeSettings()
  await click('Copy LLM instructions')
  await page.waitForFunction(()=>!!window.copied)
  assert.ok(await page.evaluate(profile=>{
    const [wizard,mcp]=window.copied.split('\n\nMCP instructions\n')
    window.copied=''
    return wizard.includes('humanoit_wizard_poll')&&mcp?.includes(profile)&&!mcp.includes('with code ')
  },args[2]))
  status=await inspect()
  assert.ok(status.files&&status.capture&&status.access==='control')
  console.log('Wizard copy restored all three live permissions without replacing the paired assistant.')
  await client.close()
  await page.getByText('Reconnecting…',{exact:true}).waitFor({timeout:10000})
  await click('Copy LLM instructions')
  await page.waitForFunction(()=>!!window.copied)
  assert.equal(await page.evaluate(profile=>window.copied.includes(profile)&&!window.copied.includes('with code ')&&
    window.copied.includes('Renew pairing and copy')&&!window.copied.includes('Do not request a new code'),args[2]),true)
  await openClient(args,'different-client-name')
  status=await inspect()
  assert.ok(status.files&&status.capture&&status.access==='control')
  assert.equal(await poll(wizardId),revision)
  console.log('Restarted the stdio assistant and reconnected without a new code. Recopy preserved the pairing.')
  await client.close()
  await page.getByText('Reconnecting…',{exact:true}).waitFor({timeout:10000})
  // The browser still has its proof, but the local server has lost its record.
  // Only remove this test's isolated application data.
  await rm(home,{recursive:true,force:true})
  await openClient(args)
  const missing=await client.callTool({name:'humanoit_inspect',arguments:{}})
  assert.ok(missing.isError)
  assert.match(missing.content[0].text,/No saved MCP pairing.*Renew pairing and copy/)
  await client.close()
  await useOlderBrowserRecord()
  await settings()
  await page.getByText(/This older connection needs the original assistant/).waitFor()
  await click('Copy reconnect instructions')
  await page.waitForFunction(()=>window.copied?.includes('Renew pairing and copy'))
  assert.ok(await page.evaluate(()=>window.copied.includes('original client name')&&
    !window.copied.includes('--profile=')&&!window.copied.includes('with code ')))
  await click('Renew pairing and copy')
  const renewed=await credentials()
  assert.ok(renewed.code&&renewed.code!==code&&renewed.args[2]===args[2])
  assert.equal(renewed.wizardId,wizardId)
  args=renewed.args
  await check([true,true,true])
  await closeSettings()
  await openClient(args)
  const repaired=await client.callTool({name:'humanoit_pair',arguments:{code:renewed.code,port}})
  assert.ok(!repaired.isError,repaired.content[0].text)
  assert.equal(repaired.structuredContent.warning,undefined)
  status=await inspect()
  assert.ok(!status.busy&&status.files&&status.capture&&status.access==='control')
  assert.equal(await poll(wizardId),revision)
  console.log('Recovered a legacy browser link with no server record in one click. The same wizard, revision and grants survived.')
  await client.close()
  await page.close()
  page=await context.newPage()
  await page.goto(origin+'/editor')
  await settings()
  await check([true,true,true])
  await closeSettings()
  await openClient(args)
  status=await inspect()
  assert.ok(status.files&&status.capture&&status.access==='control')
  assert.equal(await poll(wizardId),revision)
  console.log('Reopened editor and assistant independently. All three visible checkboxes and live grants survived.')
  // The setting is off by default and applies to the next project.
  const across='Maintain MCP connection across projects'
  await settings()
  assert.equal(await page.getByRole('checkbox',{name:across}).isChecked(),false)
  page.once('dialog',dialog=>dialog.accept())
  await toggle(across)
  await closeSettings()
  await click('Project menu')
  await page.getByText('New project',{exact:true}).click()
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('humanoit.mcp.preferences')).projects===true)
  await settings()
  await page.getByText('Connected assistant',{exact:true}).waitFor({timeout:20000})
  await closeSettings()
  status=await inspect()
  assert.ok(status.capture&&status.access==='control')
  console.log('Opened another project and kept the connection with the setting on.')
  await settings()
  await toggle(fields[1])
  await closeSettings()
  await page.reload()
  await settings()
  await check([true,false,true])
  status=await inspect()
  assert.ok(status.files&&!status.capture)
  await click('Disable MCP')
  await closeSettings()
  await page.reload()
  await page.getByRole('button',{name:'Settings',exact:true}).waitFor({timeout:20000})
  await click('Settings')
  await click('AI assistant (MCP)')
  await page.getByRole('button',{name:'Enable MCP'}).waitFor()
  await check([true,false,true])
  await client.close()
  await openClient(args)
  const denied=await client.callTool({name:'humanoit_inspect',arguments:{}},undefined,{timeout:4000})
  assert.equal(denied.isError,true)
  assert.deepEqual(errors,[])
  console.log('Revocation persisted. Explicit Disable ended the link and prevented reconnect.')
}finally{
  await client?.close()
  await browser.close()
  await rm(home,{recursive:true,force:true})
}
