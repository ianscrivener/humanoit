// Use the caller's authorized MCP client. No credentials, paths, separate
// connections, job submissions, approval decisions or automatic retries.
export function wizardClient(client,{wizardId,expectedFile}){
  if(!wizardId||!expectedFile?.endsWith('.humanoit'))throw Error('Supply the wizard ID and verified working filename.')
  let busy=false
  function exclusive(fn){
    return async(...args)=>{
      if(busy)throw Error('Finish the active wizard operation first.')
      busy=true
      try{return await fn(...args)}finally{busy=false}
    }
  }
  async function call(tool,args={}){
    const response=await client.callTool({name:'humanoit_'+tool,arguments:args})
    if(response.isError)throw Error(response.content?.find(c=>c.type==='text')?.text||tool+' failed')
    if(!response.structuredContent)throw Error('Unconfirmed '+tool+'. Inspect the editor before continuing.')
    return response.structuredContent
  }
  async function poll(){
    const {state}=await call('wizard_poll',{wizardId})
    if(state?.id!==wizardId)throw Error('Recheck the selected wizard.')
    return state
  }
  async function guard(nodeId,revision,resume=false){
    const state=await poll()
    const node=state.nodes[nodeId]
    const {wait,schedule}=node??{}
    const blocked=schedule?.group==='blocked'
    const writerTurn=resume&&(wait?wait.for==='coordinator':
      blocked&&schedule.blockers?.length===1&&schedule.blockers[0]==='coordinator')
    if(!state.started||state.paused||revision!==state.revision||node?.job||
      !['ready','working'].includes(node?.status)||!writerTurn&&(wait||node.waiting||blocked))
      throw Error('Check the latest wizard revision, feedback, job and dependencies.')
    if((await call('list_projects')).current!==expectedFile)throw Error('Working file changed. Inspect the active tab.')
    return node
  }
  async function save(mode,name){
    const receipt=await call('save_project',{expectedFile,mode,...(name&&{name})})
    if(receipt.file!==(mode==='checkpoint'?name+'.humanoit':expectedFile)||
      receipt.status!==(mode==='autosave'?'queued':'saved'))throw Error('Unconfirmed save. Verify the file before continuing.')
    return receipt
  }
  return {
    poll:exclusive(poll),
    measurements:exclusive(async()=>{
      if((await call('list_projects')).current!==expectedFile)throw Error('Working file changed.')
      const {measurements,landmarks}=await call('measurements')
      return {landmarks,measurements:measurements.map(m=>({...m,
        residual:m.fitted==null||m.target==null?null:m.fitted-m.target}))}
    }),
    autosave:exclusive(()=>save('autosave')),
    flush:exclusive(()=>save('flush')),
    checkpoint:exclusive(name=>save('checkpoint',name)),
    report:exclusive(async(nodeId,revision,{summary,agents,wait})=>{
      await guard(nodeId,revision,true)
      return call('wizard_update',{wizardId,revision,event:{type:'progress',nodeId,status:'working',
        summary,agents:wait?[]:agents,...(wait&&{wait})}})
    }),
    compare:exclusive(async(nodeId,revision,headFrame)=>{
      await guard(nodeId,revision)
      const result=await call('wizard_publish',{wizardId,revision,nodeId,slot:'fit-preview',capture:{},...(headFrame&&{headFrame})})
      const state=await poll()
      const imageId=state.nodes[nodeId]?.outputs?.['fit-preview']
      if(state.revision!==result.revision||!imageId)throw Error('Preview changed. Check the latest sheet.')
      const response=await client.callTool({name:'humanoit_wizard_image',arguments:{wizardId,imageId}})
      const image=response.content?.find(c=>c.type==='image')
      if(response.isError||response.structuredContent?.imageId!==imageId||!image)throw Error('Could not verify the matched image.')
      return {revision:state.revision,imageId,image}
    }),
    importGarment:exclusive(async(nodeId,revision,version,bytes)=>{
      if(!/^apparel-/.test(nodeId)||!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>32_000_000)
        throw Error('Provide an apparel node and one private .garment.json up to 32 MB.')
      const ready=async()=>{
        const node=await guard(nodeId,revision)
        if(!node.schedule?.bindingReady)throw Error('Wait for Body approval before importing onto the wearer.')
        if((await call('list_outfit')).version!==version)throw Error('Outfit changed. Inspect the layers.')
      }
      await ready()
      const file=Buffer.from(bytes).toString('base64')
      for(let offset=0;offset<file.length;){
        const data=file.slice(offset,offset+49152),next=offset+data.length,final=next===file.length
        if(final&&offset)await ready()
        const result=await call('import_garment',{version,format:'garment.json',chunk:{offset,data,final}})
        if(final){
          if(!result.added||!result.version||result.version===version)
            throw Error('Import unconfirmed. Inspect the layers before any retry.')
          try{return {...result,save:await save('autosave')}}
          catch(cause){throw Error('Imported '+result.added+' but save unconfirmed. Check the file. Do not reimport.',{cause})}
        }
        if(result.nextOffset!==next||result.version!==version)throw Error('Upload interrupted. Inspect the layers.')
        offset=next
      }
    })
  }
}
