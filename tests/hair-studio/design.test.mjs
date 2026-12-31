import test from 'node:test'
import assert from 'node:assert/strict'
import {families,designSchema} from '../../src/hair-studio/design/schema.js'
import {designHair,finishDesign} from '../../src/hair-studio/design/fit.js'
import {authorHair} from '../../src/hair-studio/author.js'
import {authorArchive} from '../../scripts/fit/author-hair.mjs'
import {readStyle} from '../../src/hair-studio/bake.js'
import {commands,permission} from '../../src/automation/protocol.js'

for(const family of families)test('fit editable '+family,()=>{
  const design={family,fringe:'wispy',tuck:'left',rootLength:23}
  const {recipe}=designHair(design)
  const {data,groom}=authorHair(recipe)
  assert.equal(data.src.length,480*72)
  assert.equal(data.fibers.length,20000*72)
  assert.equal(groom.lockGroups.length,recipe.locks.length)
  assert.ok(recipe.locks.length<=128)
  assert.deepEqual(designHair(design).recipe,recipe)
})
test('fit measured edges independently, preserving root points and explicit paths',()=>{
  const lock={name:'Tendril',points:[[21,96,44],[50,81,74],[74,-45,103]],width:7,depth:6}
  const base={family:'waves',locks:[lock]}
  const spec={...base,front:[[30,-121,113],[-80,-119,118]],profile:[[-50,-121,115]]}
  const fitted=designHair(spec),raw=designHair(base)
  for(const key of ['front','profile'])assert.ok(fitted[key].after.meanMm<fitted[key].before.meanMm)
  assert.deepEqual(fitted.recipe.locks.at(-1),lock)
  assert.deepEqual(fitted.recipe.locks.map(l=>l.points[0]),raw.recipe.locks.map(l=>l.points[0]))
  assert.deepEqual(fitted.front,designHair({...spec,profile:[]}).front)
})
test('left ends cannot pull missing right tips across the center',()=>{
  const fit=designHair({family:'bob',ends:[-210,-110],backEnd:-105,front:[[-160,-98,100]]})
  assert.equal(fit.front.before.rows[0][2],null)
  assert.equal(fit.front.after.uncovered,1)
  assert.equal(fit.front.after.rows[0][2],null)
})
test('archive contains editable finish, constraints and multiple original groups',()=>{
  const spec={family:'bob',width:41,gloss:19,frizz:8,tipFullness:49}
  const style=readStyle(authorArchive(designHair(spec).recipe,g=>finishDesign(g,spec)))
  assert.equal(style.groom.gloss,19)
  assert.equal(style.groom.width,41)
  assert.ok(style.groom.lockGroups.length>50)
})
test('reject invalid designs and enforce MCP grants and tokens',()=>{
  for(const input of [{family:'other'},{family:'bob',path:'x'},{family:'bob',front:[[0,10,-5]]},{family:'crop',part:90}])
    assert.ok(!designSchema.safeParse(input).success)
  assert.throws(()=>designHair({family:'waves',omit:['Typo']}))
  for(const name of ['humanoit_design_hair','humanoit_apply_hair_design','humanoit_fit_hair_groups','humanoit_curl_hair']){
    assert.equal(permission(name),'files')
    assert.equal(commands[name].inputSchema.safeParse({}).success,false)
  }
})

test('MCP advertises executable hair tools, offline help and an agent prompt',async t=>{
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js')
  const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js')
  const client=new Client({name:'hair-test',version:'1'})
  t.after(()=>client.close())
  await client.connect(new StdioClientTransport({command:process.execPath,args:['mcp/server.mjs','http://127.0.0.1:5984']}))
  const {tools}=await client.listTools()
  const {contents}=await client.readResource({uri:'humanoit://hair'})
  const {messages}=await client.getPrompt({name:'hair'})
  assert.match(messages[0].content.text,/humanoit_inspect.*Allow project files/)
  for(const name of ['humanoit_measure_hair_guides','humanoit_design_hair','humanoit_apply_hair_design','humanoit_fit_hair_groups','humanoit_curl_hair']){
    assert.match(tools.find(tool=>tool.name===name).description,/Allow project files.*humanoit_inspect/)
  }
  for(const term of ['reference-hair.py','humanoit_measure_hair_guides']){
    assert.ok(contents[0].text.includes(term))
    assert.ok(messages[0].content.text.includes(term))
  }
  for(const name of ['humanoit_design_hair','humanoit_apply_hair_design','humanoit_fit_hair_groups','humanoit_curl_hair']){
    assert.ok(tools.some(tool=>tool.name===name))
    assert.ok(contents[0].text.includes(name))
    assert.ok(messages[0].content.text.includes(name))
  }
})

test('a straight sloping target does not kink the cheek locks or flatten intentional waves',()=>{
  const front=Array.from({length:10},(_,i)=>[80-i*20,-74-4*i,74+4*i])
  for(const family of ['bob','straight','waves']){
    const {recipe}=designHair({family,front})
    for(const side of ['Left','Right']){
      const lock=recipe.locks.find(l=>l.name===side+' frame 5')
      const p=lock.points.filter(([,y])=>y<50&&y>-86)
      const slopes=p.slice(1).map(([x,y],i)=>(Math.abs(x)-Math.abs(p[i][0]))/(p[i][1]-y))
      const turn=Math.max(...slopes.slice(1).map((s,i)=>s-slopes[i]))
      assert.ok(family==='waves'?turn>.1:turn<.05, family+' '+side+' '+slopes)
    }
  }
})

test('cheek adjustment preserves custom routes, scalp anchors and depth',()=>{
  const custom={name:'Right frame 1',points:[[15,97,45],[52,57,65],[70,-31,69]],width:12,depth:6}
  const spec={family:'bob',locks:[custom]}
  const raw=designHair(spec).recipe.locks
  const moved=designHair({...spec,cheek:9}).recipe.locks
  assert.deepEqual(moved.at(-1),custom)
  assert.deepEqual(moved.map(l=>l.points[0]),raw.map(l=>l.points[0]))
  assert.deepEqual(moved.map(l=>l.points.map(p=>p.slice(1))),raw.map(l=>l.points.map(p=>p.slice(1))))
  assert.notDeepEqual(moved[0].points,raw[0].points)
})

test('follower variation is seeded, opt-in on raw paths and bounded',()=>{
  const lock={name:'Route',points:[[12,102,30],[71,40,55],[83,-90,57]],width:12,depth:6}
  const build=v=>authorHair({version:1,seed:7,name:'Test',locks:[{...lock,...v}]}).data.fibers
  const base=build({}),loose=build({variation:1})
  assert.deepEqual(base,build({variation:0}))
  assert.deepEqual(loose,build({variation:1}))
  assert.notDeepEqual(loose,base)
  assert.throws(()=>build({variation:1.1}))
})

test('reference locks round trip without a procedural base or additional curl',()=>{
  const locks=[{name:'Forelock',points:[[20,82,61],[16,78,83],[-18,29,94]],width:14,depth:7,curled:true}]
  const plan=designHair({family:'reference',locks})
  assert.deepEqual(plan.recipe.locks,locks)
  assert.equal(plan.curls.changed,0)
  assert.equal(plan.front.after.meanMm,null)
  assert.equal(plan.profile.after.meanMm,null)
  const {groom}=readStyle(authorArchive(plan.recipe))
  assert.equal(groom.lockGroups.length,1)
  assert.deepEqual(groom.curlGuides,groom.lockGroups[0].guides)
  assert.throws(()=>designHair({family:'reference'}))
  assert.throws(()=>designHair({family:'reference',locks:[]}))
  assert.throws(()=>designHair({family:'reference',locks,omit:['Forelock']}))
})

test('measurement follows named settled guide centers in signed portrait mm',async()=>{
  const {inspectLocks}=await import('../../src/hair-studio/design/inspect.js')
  const src=new Float32Array(2*72)
  for(let i=0;i<src.length;i+=3)src.set([i>=72?.02:0,1.61,.01],i)
  const out=src.slice()
  out[72+9]+=.06
  out[69]+=.01
  out[70]-=.02
  out[71]+=.03
  const [group]=inspectLocks({base:{src},styled:{out}},[{name:'Temple',guides:[0,1]}])
  assert.deepEqual(group.points[0],[10,0,0])
  assert.equal(group.points.length,24)
  assert.equal(group.station,3)
  assert.equal(group.peakMm,30)
  assert.deepEqual(group.tipDelta,[5,-10,15])
  const tool=commands.humanoit_measure_hair_guides
  assert.equal(permission('humanoit_measure_hair_guides'),'files')
  assert.equal(tool.readOnly,true)
  assert.equal(tool.inputSchema.safeParse({groups:[]}).success,false)
  assert.ok(tool.outputSchema.safeParse({locks:[group]}).success)
})

test('a crop follows the hairline with layered ends and honours its end heights',()=>{
  const tips=(spec,near)=>designHair({family:'crop',...spec}).recipe.locks.map(l=>l.points.at(-1)).filter(near)
  const side=([x,,z])=>x>55&&Math.abs(z)<35,nape=([x,y,z])=>Math.abs(x)<45&&z<-30&&y<60
  const lowest=(spec,near)=>Math.min(...tips(spec,near).map(p=>p[1]))
  const high=lowest({ends:[20,20],backEnd:-30},side),low=lowest({ends:[-5,-5],backEnd:-30},side)
  assert.ok(high-low>15,'side ends '+high+' '+low)
  assert.ok(lowest({backEnd:-30},nape)-lowest({backEnd:-65},nape)>20)
  // Long-hair heights stay valid: a crop stops at the lowest line it can follow.
  for(const v of [-850,-200,90,850])assert.doesNotThrow(()=>authorHair(designHair({family:'crop',ends:[v,v],backEnd:v}).recipe))
  // One shared cut line reads as a wig. Ends need several levels on each side.
  for(const near of [side,nape]){
    const y=tips({},near).map(p=>p[1]).sort((a,b)=>a-b)
    assert.ok(y.at(-1)-y[0]>35,'layer range '+(y.at(-1)-y[0]))
    assert.ok(new Set(y.map(v=>Math.round(v/8))).size>=4,'levels '+y)
  }
  // The lowest layer is short and lies close to the head.
  const fade=designHair({family:'crop'}).recipe.locks.filter(l=>/ fade /.test(l.name))
  assert.ok(fade.length>=12)
  for(const {points} of fade){
    const length=points.slice(1).reduce((s,p,i)=>s+Math.hypot(...p.map((v,k)=>v-points[i][k])),0)
    assert.ok(length<40,'fade length '+length)
  }
})

test('generated crop locks pass back through the design contract',()=>{
  const {locks}=designHair({family:'crop'}).recipe
  assert.ok(locks.some(l=>l.scatter>0))
  const design={family:'crop',locks}
  assert.ok(commands.humanoit_design_hair.inputSchema.safeParse({design}).success)
  assert.deepEqual(designHair(design).recipe.locks.map(l=>l.scatter),locks.map(l=>l.scatter))
  for(const scatter of [-1,41])assert.equal(designSchema.safeParse({family:'crop',locks:[{...locks[0],scatter}]}).success,false)
})
