// Run after npm run build:web. Set HUMANOIT_HOME to the private preview
// directory and keep port 5868 free. The same prompt becomes a clip in the
// local editor and, through Companion, in a hosted copy that has no route to
// a provider. The stand-in provider returns a synthetic clip, and stops on
// the way.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,rm} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {localEditor} from '../start-editor.mjs'

const prompt='raises an arm',out='output/qa/motion-prompt/'
await mkdir(out,{recursive:true})

// A T-pose with Mixamo names, and two seconds of one arm.
function armClip(){
  const joints=[['Hips',-1,[0,1,0]],['Spine',0,[0,.1,0]],['Head',1,[0,.5,0]]]
  for(const [side,x] of [['Left',1],['Right',-1]]){
    const n=joints.length
    joints.push([side+'Arm',1,[.18*x,.35,0]],[side+'ForeArm',n,[.28*x,0,0]],[side+'Hand',n+1,[.26*x,0,0]],
      [side+'UpLeg',0,[.1*x,-.05,0]],[side+'Leg',n+3,[0,-.43,0]],[side+'Foot',n+4,[0,-.42,0]],[side+'ToeBase',n+5,[0,-.07,.14]])
  }
  const nodes=joints.map(([name,,translation],i)=>{
    const children=joints.flatMap(([,parent],k)=>parent===i?[k]:[])
    return {name,translation,...children.length?{children}:{}}
  })
  const turn=angle=>[0,0,Math.sin(angle/2),Math.cos(angle/2)]
  const keys=Buffer.from(Float32Array.of(0,1,2,...turn(0),...turn(-1.2),...turn(0)).buffer)
  const doc=JSON.stringify({asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes,
    animations:[{samplers:[{input:0,output:1}],channels:[{sampler:0,target:{node:joints.findIndex(([name])=>name==='RightArm'),path:'rotation'}}]}],
    buffers:[{byteLength:keys.length}],bufferViews:[{buffer:0,byteLength:12},{buffer:0,byteOffset:12,byteLength:48}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'SCALAR',min:[0],max:[2]},{bufferView:1,componentType:5126,count:3,type:'VEC4'}]})
  const json=Buffer.from(doc.padEnd(Math.ceil(doc.length/4)*4))
  const header=Buffer.alloc(20),middle=Buffer.alloc(8)
  header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+keys.length,8)
  header.writeUInt32LE(json.length,12);header.write('JSON',16)
  middle.writeUInt32LE(keys.length);middle.write('BIN\0',4)
  return Buffer.concat([header,json,middle,keys])
}

const clip=armClip(),received=[]
const provider=createServer(async(req,res)=>{
  let body=''
  for await(const part of req)body+=part
  const {origin,authorization}=req.headers
  if(origin||authorization)return res.writeHead(403).end()
  if(req.method==='GET')return res.end('{"ready":true,"error":null}')
  received.push(JSON.parse(body))
  res.end(clip)
})
let port=0
async function start(){
  provider.listen(port,'127.0.0.1')
  await once(provider,'listening')
  port=provider.address().port
}
async function stop(){
  provider.close()
  provider.closeAllConnections()
  await once(provider,'close')
}
await start();await stop()
process.env.HUMANOIT_MOTION_PORT=port
const local=await localEditor(),strays=[]
const hosted=createServer((req,res)=>{
  if(!req.url.startsWith('/motion-prompt/'))return local.emit('request',req,res)
  strays.push(req.url)
  res.writeHead(404).end()
})
async function serve(server){
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return 'http://127.0.0.1:'+server.address().port
}
const editor=await serve(local),website=await serve(hosted)

const browser=await chromium.launch({channel:'chrome'})
const home=await mkdtemp(join(tmpdir(),'humanoit-prompt-'))
const companion=spawn(process.execPath,['companion/main.mjs'],{stdio:['ignore','pipe','inherit'],
  env:{...process.env,HUMANOIT_HOME:home,HUMANOIT_EDITOR_ORIGIN:website}})
const running=Promise.race([once(companion.stdout,'data'),once(companion,'exit').then(()=>{throw Error('Companion did not start. Check port 5868.')})])

async function exercise(name,origin,connect){
  const page=await browser.newPage({viewport:{width:1440,height:940}}),errors=[]
  page.setDefaultTimeout(90000)
  page.on('pageerror',error=>errors.push(error.message))
  await page.goto(origin+'/editor?preset=asian&motion=off',{waitUntil:'domcontentloaded'})
  await page.locator('html[data-ready=true]').waitFor({state:'attached'})
  await page.getByRole('button',{name:'Animation',exact:true}).first().click()
  const panel=page.locator('.prompt-panel'),button=name=>panel.getByRole('button',{name,exact:true})
  const field=panel.getByRole('textbox',{name:'Prompt'})
  const setup=()=>panel.getByText('Start the provider, then check again.').waitFor()
  await panel.getByText(/Your prompts go to that provider, not to a Humanoit server/).waitFor()
  await panel.getByRole('link',{name:'Setup guide'}).waitFor()
  await connect?.(page,button)
  await setup()
  await panel.screenshot({path:out+name+'-setup.png'})
  await start()
  await button('Check again').click()
  await field.fill(prompt)
  await stop()
  await button('Make').click()
  await setup()
  await start()
  await button('Check again').click()
  assert.equal(await field.inputValue(),prompt)
  received.length=0
  await button('Make').click()
  await page.getByRole('button',{name:prompt+' preview',exact:true}).and(page.locator('[aria-pressed=true]')).waitFor()
  await page.locator('.motion-sub',{hasText:/^Playing/}).waitFor()
  assert.deepEqual(received,[{prompt,seconds:4}])
  // The arm is out at the start and up after a second.
  await page.getByRole('button',{name:'Pause animation',exact:true}).click()
  await page.locator('.toast.show').waitFor({state:'detached'})
  const time=page.getByRole('slider',{name:'Animation time'}),poses=[]
  for(const at of [0,1]){
    await time.fill(String(at))
    await page.waitForTimeout(500)
    poses.push(await page.locator('#view').screenshot({path:out+name+'-'+at+'.png'}))
  }
  assert.ok(!poses[0].equals(poses[1]))
  await stop()
  assert.deepEqual(errors,[])
  await page.close()
  console.log(name,'setup, stopped provider, retry and playback passed')
}

async function pair(page,button){
  await button('Connect companion').click()
  const dialog=page.getByRole('dialog',{name:'Humanoit Companion'})
  await dialog.getByText(/not sent to a Humanoit server/).waitFor()
  await dialog.getByText('Companion is running').waitFor()
  const popup=page.waitForEvent('popup')
  await dialog.getByRole('button',{name:'Connect',exact:true}).click()
  await (await popup).getByRole('button',{name:'Allow connection'}).click()
  await dialog.waitFor({state:'detached'})
}

try{
  await running
  await exercise('local',editor)
  await exercise('hosted',website,pair)
  // On this computer a page first asks its own server whether it has the
  // route. No prompt goes there.
  assert.deepEqual(strays,['/motion-prompt/status'])
}finally{
  await browser.close()
  companion.kill()
  for(const server of [local,hosted]){
    server.close()
    server.closeAllConnections()
  }
  await rm(home,{recursive:true,force:true,maxRetries:5})
}
