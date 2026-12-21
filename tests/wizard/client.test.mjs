import test from 'node:test'
import assert from 'node:assert/strict'
import {wizardClient} from '../../scripts/fit/wizard-client.mjs'

function fixture(){
  const nodeId='apparel-1',expectedFile='Working.humanoit',wizardId='W'
  const node={status:'working',schedule:{bindingReady:true},outputs:{}}
  const state={id:wizardId,revision:1,started:true,nodes:{[nodeId]:node}}
  const calls=[],replies={
    wizard_poll:()=>({state}),list_projects:()=>({current:expectedFile}),list_outfit:()=>({version:'v1'}),
    save_project:({mode,name})=>({file:name?name+'.humanoit':expectedFile,status:mode==='autosave'?'queued':'saved'}),
    import_garment:({chunk,version})=>chunk.final?{version:'v2',added:'A'}:{version,nextOffset:chunk.offset+chunk.data.length},
    measurements:()=>({measurements:[{target:2,fitted:1},{target:null,fitted:2}]}),
    wizard_update:({event})=>({event}),
    wizard_publish:()=>{node.outputs['fit-preview']='image-id';return {revision:++state.revision}},
    wizard_image:({imageId})=>({imageId})
  }
  const client=wizardClient({async callTool({name,arguments:args}){
    const tool=name.slice('humanoit_'.length)
    calls.push({tool,args})
    return {structuredContent:replies[tool](args),content:tool==='wizard_image'?[{type:'image',data:'abc'}]:[]}
  }},{wizardId,expectedFile})
  return {client,nodeId,node,state,calls,replies}
}

test('chunk upload checks revision again before final commit, queues one save and never replays',async()=>{
  const {client,nodeId,calls,replies}=fixture()
  const bytes=Buffer.alloc(80000,50)
  const result=await client.importGarment(nodeId,1,'v1',bytes)
  assert.equal(result.added,'A')
  assert.equal(result.save.status,'queued')
  const chunks=calls.filter(c=>c.tool==='import_garment').map(c=>c.args.chunk)
  assert.deepEqual(chunks.map(c=>c.offset),[0,49152,98304])
  assert.equal(chunks.map(c=>c.data).join(''),bytes.toString('base64'))
  assert.equal(calls.filter(c=>c.tool==='save_project').length,1)
  replies.save_project=()=>{throw Error('Disconnected')}
  await assert.rejects(client.importGarment(nodeId,1,'v1',bytes),/Imported A.*Do not reimport/)
  assert.equal(calls.filter(c=>c.args.chunk?.final).length,2)
})

test('pause, file switch, stale revision, dependency and upload interruption cannot commit',async()=>{
  const {client,nodeId,node,state,calls,replies}=fixture()
  const run=()=>client.importGarment(nodeId,1,'v1',Buffer.alloc(100000))
  node.schedule.bindingReady=false
  await assert.rejects(run(),/Body/)
  node.schedule.bindingReady=true
  state.revision=2
  await assert.rejects(run(),/revision/)
  state.revision=1
  const list=replies.list_projects
  replies.list_projects=()=>({current:'Other.humanoit'})
  await assert.rejects(run(),/file changed/)
  replies.list_projects=list
  const upload=replies.import_garment
  replies.import_garment=()=>({nextOffset:20})
  await assert.rejects(run(),/interrupted/)
  replies.import_garment=args=>{state.paused=true;return upload(args)}
  await assert.rejects(run(),/revision/)
  assert.ok(!calls.some(c=>c.args.chunk?.final||c.tool==='save_project'))
})

test('writer helpers calculate signed differences, report waits, verify sheets and save receipts',async()=>{
  const {client,nodeId,calls,node}=fixture()
  assert.deepEqual((await client.measurements()).measurements.map(m=>m.residual),[-1,null])
  const {event}=await client.report(nodeId,1,{agents:[{id:'staff'}],wait:{for:'body',action:'Fit sleeves'}})
  assert.deepEqual(event.agents,[])
  node.schedule.group='blocked'
  node.wait={for:'coordinator',action:'Return to jacket'}
  await assert.rejects(client.compare(nodeId,1),/dependencies/)
  await client.report(nodeId,1,{summary:'Resumed jacket',agents:[{id:'maker'}]})
  node.schedule.group='working'
  delete node.wait
  assert.equal((await client.compare(nodeId,1)).image.data,'abc')
  assert.equal((await client.checkpoint('Stable')).file,'Stable.humanoit')
  assert.equal((await client.flush()).status,'saved')
  const poll=client.poll()
  await assert.rejects(client.flush(),/active wizard/)
  await poll
  assert.ok(!calls.some(c=>c.args.event?.status==='review'))
})

test('only reports can reclaim an unassigned queue with the coordinator as its sole blocker',async()=>{
  const {client,nodeId,node,calls}=fixture()
  const report=()=>client.report(nodeId,1,{summary:'Reassigned jacket',agents:[{id:'maker'}]})
  const {event}=await client.report(nodeId,1,{summary:'Awaiting assignment',agents:[]})
  assert.deepEqual(event.agents,[])
  assert.ok(!event.wait)
  node.schedule={group:'blocked',blockers:['coordinator'],bindingReady:false}
  for(const waiting of [undefined,true]){
    node.waiting=waiting
    await assert.rejects(client.compare(nodeId,1),/dependencies/)
    await assert.rejects(client.importGarment(nodeId,1,'v1',Buffer.alloc(1)),/dependencies/)
    assert.deepEqual((await report()).event.agents,[{id:'maker'}])
  }
  for(const reason of ['body','user','pieces','head']){
    node.wait={for:reason,action:'Wait for approval'}
    await assert.rejects(report(),/dependencies/)
    delete node.wait
    node.schedule.blockers=['coordinator',reason]
    await assert.rejects(report(),/dependencies/)
    node.schedule.blockers=['coordinator']
  }
  node.schedule.blockers=[]
  await assert.rejects(report(),/dependencies/)
  assert.equal(calls.filter(c=>c.tool==='wizard_update').length,3)
})
