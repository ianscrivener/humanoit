import React,{useEffect,useRef,useState} from 'react'
import {Box,ChevronDown,ChevronRight,Copy,Images,Link2} from 'lucide-react'
import {ensureCompanion,mcpLauncher} from '../platform/companion.js'
import {fullName,modelStatus,preferredModel,setPreferredModel,wizardModels} from '../app/provider-models.js'
import './setup.css'

// The service reports the models that can do the wizard jobs, and the status
// of each key. Read it again after a change in Settings or Companion.
function useModels(){
  const [state,setState]=useState({})
  useEffect(()=>{
    let version=0
    async function refresh(){
      const current=++version
      const next=await wizardModels().catch(error=>({error:error.message}))
      if(current===version)setState(next)
    }
    const controller=new AbortController()
    for(const name of ['humanoit-keys-changed','humanoit-companion-changed','focus'])
      window.addEventListener(name,refresh,{signal:controller.signal})
    refresh()
    return ()=>{version++;controller.abort()}
  },[])
  return state
}

// Select a provider for one type of job. The switch allows the paid requests,
// whichever model is selected.
function Provider({id,slot,title,label,icon:Icon,models,error,fallback,allowed,requesting,toggle,settings}){
  const [choice,setChoice]=useState(()=>preferredModel(slot))
  const model=models?.find(m=>m.id===choice)
  const status=error?'Check Companion':!models?'Checking…':model?modelStatus[model.status]:'Choose a model'
  const ready=model?.status==='ready'
  // A switch that cannot turn on opens the page that fixes the cause.
  const blocked=!allowed&&!ready
  const openSettings=()=>settings(error?'companion':model?.settings??fallback)
  return <div className="hw-provider hw-model">
    <Icon size={16}/>
    <div>
      <button type="button" className="hw-provider-link" onClick={openSettings}
        title={error||'Open Settings → Integrations to manage the API key for this model'}>
        <strong>{title}<em data-ready={ready}>{status}<ChevronRight size={12}/></em></strong>
      </button>
      <span className="hw-model-select">
        <select aria-label={title} value={model?choice:''} disabled={!models}
          onChange={e=>{setChoice(e.target.value);setPreferredModel(slot,e.target.value)}}>
          {!model&&<option value="" disabled>{models?'Choose a model':choice}</option>}
          {models?.map(m=><option key={m.id} value={m.id}>
            {fullName(m)}{m.status==='ready'?'':' ('+modelStatus[m.status].toLowerCase()+')'}
          </option>)}
        </select>
        <ChevronDown size={12}/>
      </span>
    </div>
    <button type="button" className="hw-allow" role="switch" aria-checked={allowed}
      aria-label={label} title={blocked?status+'. Select to open the settings for this provider.':label}
      data-blocked={blocked} disabled={!allowed&&(requesting||!models&&!error)}
      onClick={()=>blocked?openSettings():toggle(id,!allowed)}><span/></button>
  </div>
}

function Pairing({assistant,settings}){
  const paired=assistant.paired,full=assistant.enabled&&assistant.control&&assistant.capture&&assistant.files
  const waiting=assistant.linked&&!paired
  const detail=waiting?'Reconnecting…':!assistant.enabled?'Off':!paired?'Ready to pair':!full?'Limited access':'Connected'
  const hint=waiting?'Start the same assistant. If it reports no saved pairing, open settings and choose Renew pairing and copy.':
    'Open MCP settings to manage pairing and permissions. Copy LLM instructions enables all three permissions in this browser.'
  return <button type="button" className="hw-provider-link hw-pair" onClick={()=>settings('mcp')}
    title={hint}>
    <Link2 size={16}/>
    <span><strong>MCP<em data-ready={paired&&full}>{detail}<ChevronRight size={12}/></em></strong>
      <small>{!full?'Copy enables control, captures and project files.':paired?'Chats and images accessible.':
        waiting?'Open settings to reconnect or renew.':'Pair to share chats and images.'}</small></span>
  </button>
}

export function Setup({state,act,assistant,handoff,onSettings,notify,allowGeneration,setAllowGeneration}){
  const [,refresh]=useState(0)
  useEffect(()=>{
    const update=()=>refresh(n=>n+1)
    assistant.changes.addEventListener('change',update)
    return ()=>assistant.changes.removeEventListener('change',update)
  },[assistant])
  const pairing=!assistant.linked&&!assistant.paired
  const {models,meshes,error}=useModels()
  const [pending,setPending]=useState(false)
  const [copying,setCopying]=useState(false)
  const manual=useRef(null)
  const request=useRef(null)
  const copyRequest=useRef(null)
  useEffect(()=>()=>{
    request.current?.abort()
    copyRequest.current?.abort()
  },[state.id])
  async function toggle(id,enabled){
    if(enabled){
      const controller=new AbortController()
      request.current=controller
      setPending(true)
      try{
        const available=await ensureCompanion('wizard',{signal:controller.signal}).catch(()=>false)
        if(controller.signal.aborted)return
        if(!available)return notify('Connect Humanoit Companion to allow generation.')
      }finally{setPending(false)}
    }
    if(id==='images')setAllowGeneration(enabled)
    else await act({type:'tripo',enabled}).catch(()=>{}) // act displays failures
  }
  function copied(){
    handoff.copied()
    notify('Instructions copied. Paste them into your trusted local assistant to start or resume the build.')
  }
  async function copy(){
    const controller=new AbortController()
    copyRequest.current=controller
    const {signal}=controller
    setCopying(true)
    try{
      if(!assistant.enabled){
        const launcher=await mcpLauncher(signal)
        if(signal.aborted)return
        assistant.enable(true,launcher,{capture:true,files:true})
      }
      for(const scope of ['control','capture','files'])
        if(!assistant[scope])assistant.setPermission(scope,true)
      const text=await handoff.text()
      if(signal.aborted)return
      try{
        await navigator.clipboard.writeText(text)
      }catch{
        if(signal.aborted||!manual.current)return
        const area=manual.current.querySelector('textarea')
        area.value=text
        manual.current.showModal()
        area.select()
        return
      }
      copied()
    }catch(error){
      if(!signal.aborted)notify(error.message)
    }finally{setCopying(false)}
  }
  return <section className="hw-setup" aria-label="Wizard integrations">
    <Provider id="images" slot="wizardImage" title="Image model" icon={Images} models={models} error={error} fallback="gemini"
      label="Allow the assistant to start paid image generation for this wizard, including after reload"
      allowed={allowGeneration} toggle={toggle} requesting={pending} settings={onSettings}/>
    <Provider id="tripo" slot="wizardMesh" title="3D scan" icon={Box} models={meshes} error={error} fallback="tripo"
      label="Allow paid 3D scans for this wizard. Approving the ten views starts a detailed head scan with the paired assistant."
      allowed={state.tripo} toggle={toggle} requesting={pending} settings={onSettings}/>
    <Pairing assistant={assistant} settings={onSettings}/>
    <button type="button" className="hw-copy" onClick={copy} aria-label="Copy LLM instructions"
      disabled={copying} aria-busy={copying}
      aria-describedby={pairing?'hw-pair-code':undefined}
      data-next={state.started&&!state.instructionsCopied&&state.nodes.ideation.status==='ready'}
      title="Enables MCP with editor control, viewport captures and project files. Shares wizard chats and images. Paste only into a trusted local assistant.">
      <Copy size={14}/><span>Copy LLM instructions
        {pairing&&<small id="hw-pair-code">Includes one-time MCP code</small>}</span>
    </button>
    <dialog key={state.id} ref={manual} className="hw-copy-manual" aria-label="Copy LLM instructions"
      onClose={e=>{e.currentTarget.querySelector('textarea').value=''}}>
      <h3>Copy the selected text into your trusted local assistant.</h3>
      <textarea readOnly aria-label="LLM instructions" onCopy={e=>{
        const area=e.currentTarget
        if(area.value&&area.selectionStart===0&&area.selectionEnd===area.value.length)copied()
      }}/>
      <button type="button" className="hw-copy" onClick={()=>manual.current.close()}>Done</button>
    </dialog>
  </section>
}
