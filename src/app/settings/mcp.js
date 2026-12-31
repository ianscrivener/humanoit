import {translate} from '../i18n/engine.js'
import {web} from '../../platform/host.js'
import {mcpLauncher} from '../../platform/companion.js'
import {attr,button,div,h,icon,info,span,toggle} from '../ui.js'

const skillURL='https://github.com/azakhary/humanoit/blob/dev/mcp/SKILL.md'

function skillRow(){
  const hint=attr(info('Share the GitHub guide to MCP tools and reference fitting.'),{'aria-live':'polite'})
  const link=attr(h('input'),{readonly:true,hidden:true,value:skillURL,'aria-label':'GitHub skill link'})
  const copy=button('Copy skill link',async()=>{
    try{
      await navigator.clipboard.writeText(skillURL)
      link.hidden=true
      hint.textContent='Link copied. Paste it into your agent’s chat.'
    }catch{
      link.hidden=false
      link.focus()
      link.select()
      hint.textContent='Copy the selected link and paste it into your agent’s chat.'
    }
  },'Copy','secondary')
  return div('setting-row',div('',h('h3','','Assistant skill'),hint,link),copy)
}

export function mcpPage(session,handoff){
  const status=attr(span('mcp-status'),{role:'status'})
  const connection=h('h3')
  const message=attr(info(''),{'aria-live':'polite'})
  function grant(scope,label,details){
    const toggleRow=toggle(label,false,allowed=>{
      const who=session.paired?'the connected assistant':'your saved assistant'
      if(allowed&&session.linked&&!window.confirm(translate('Allow '+who+' to '+details+'?'))){
        input.checked=false
        return
      }
      session.setPermission(scope,allowed)
      updateControls()
    })
    const input=toggleRow.querySelector('input')
    const row=div('setting-check',toggleRow,info(details[0].toUpperCase()+details.slice(1)+'.'))
    return {input,row}
  }
  const control=grant('control','Allow editor control','read measurements, fit shapes, style the outfit and hair, open panels, and change colors and preview rendering')
  const capture=grant('capture','Allow viewport captures','send character captures and scan views, and share New Human chats and images with an assistant given the wizard ID')
  const files=grant('files','Allow project files','list, open and save projects, load hairstyles, fit meshes and write GLBs in the Projects folder')
  const projects=grant('projects','Maintain MCP connection across projects','keep the connection and its current permissions in every project you open in this browser')
  function updateControls(){
    const enabled=control.input.checked
    for(const {input} of [capture,files]){
      if(!enabled)input.checked=false
      input.disabled=!enabled||control.input.disabled
    }
  }
  const enable=launcher=>session.enable(control.input.checked,launcher,{files:files.input.checked,capture:capture.input.checked})
  const lifetime=new AbortController()
  const action=button('Enable MCP',async()=>{
    if(session.enabled)return session.disable()
    if(!web)return enable()
    const {signal}=lifetime
    action.disabled=control.input.disabled=true
    updateControls()
    status.classList.remove('error')
    action.setAttribute('aria-busy','true')
    action.firstElementChild.replaceWith(icon('LoaderCircle'))
    status.textContent='Checking Companion…'
    try{
      const launcher=await mcpLauncher(signal)
      if(signal.aborted)return
      enable(launcher)
    }catch(error){
      if(signal.aborted)return
      status.classList.add('error')
      status.textContent=error.message
    }finally{
      action.disabled=control.input.disabled=false
      action.removeAttribute('aria-busy')
      action.firstElementChild.replaceWith(icon('Link2'))
      updateControls()
    }
  },'Link2','secondary')
  async function copyPairing(){
    let line
    try{line=await (handoff?handoff.text():session.pairingLine())}
    catch(error){message.textContent=error.message;return}
    if(!line)return
    try{
      await navigator.clipboard.writeText(line)
      handoff?.copied()
      message.textContent=handoff?'Copied. Close Settings and paste into your trusted assistant to start or resume the build.':
        'Copied. Paste into your trusted local assistant.'
    }catch{
      manual.value=line
      manual.hidden=false
      manual.select()
      message.textContent='Copy the selected instructions, close Settings and paste into your trusted local assistant.'
    }
  }
  const copy=button(handoff?'Copy pairing and wizard instructions':'Copy instructions',copyPairing,'Copy','primary')
  const manual=attr(h('textarea'),{readonly:true,'aria-label':'One-time pairing instructions'})
  manual.oncopy=()=>{
    if(manual.value&&manual.selectionStart===0&&manual.selectionEnd===manual.value.length)handoff?.copied()
  }
  const retry=info('Start pairing with the copied instructions and allow local network access in your browser. Check that the assistant is using the port shown above.')
  const pair=div('mcp-pair',h('h3','','Pair your assistant'),
    info('Paste the instructions into an MCP client on this computer. The one-time code expires in five minutes. Only share it with a trusted assistant.'),
    handoff&&info('Includes the wizard build request and one-time pairing code. Allow editor control and viewport captures to work with your references.'),
    copy,manual,message,retry)
  const savedTitle=h('h3'),savedDetails=info('')
  const renew=button('Renew pairing and copy',()=>{
    if(!session.linked||session.paired)return
    session.replacePairing()
    return copyPairing()
  },'RefreshCw','secondary')
  const replace=button('Pair another assistant',()=>session.replacePairing(),'Link2','link')
  const saved=div('mcp-pair',savedTitle,savedDetails,
    button('Copy reconnect instructions',async()=>{
      try{
        await navigator.clipboard.writeText(await session.pairingLine())
        savedHint.textContent='Copied. Paste into the assistant to reconnect.'
      }catch{savedHint.textContent='Allow clipboard access and try again.'}
    },'Copy','secondary'),
    renew,replace)
  const savedHint=attr(info(''),{'aria-live':'polite'})
  saved.append(savedHint)
  const reopen=info('')
  const content=div('mcp-page',
    div('setting-row',div('',connection,status,info('MCP and these permissions are saved automatically on this browser.')),action),
    projects.row,pair,saved,skillRow(),
    control.row,capture.row,files.row,
    reopen)
  function refresh(){
    connection.textContent='Local connection'+(session.enabled?' · Port '+session.port:'')
    status.textContent=session.status
    status.classList.toggle('error',session.retrying||!session.enabled&&session.status!=='Off')
    control.input.checked=session.control
    capture.input.checked=session.capture
    files.input.checked=session.files
    projects.input.checked=session.projects
    reopen.textContent=(session.projects?'Open any project':'Open the same project')+
      ' and start the same local assistant to reconnect automatically. Disable MCP to revoke access. Close Settings to allow edits.'
    updateControls()
    action.lastElementChild.textContent=session.enabled?'Disable MCP':'Enable MCP'
    saved.hidden=!session.enabled||!session.linked
    savedTitle.textContent=session.paired?'Connected assistant':'Reconnect your assistant'
    savedDetails.textContent=session.paired?'Use the same configuration after a restart.':
      (session.legacyPairing?'This older connection needs the original assistant. ':'Start the assistant with the same configuration. ')+
      'If it reports no saved pairing, renew once. This replaces the old pairing key and keeps your permissions'+(handoff?' and wizard progress.':'.')
    renew.hidden=session.paired
    replace.hidden=!session.paired
    if(saved.hidden)savedHint.textContent=''
    pair.hidden=!session.enabled||session.paired||session.linked
    retry.hidden=!session.retrying
    if(pair.hidden){
      manual.hidden=true
      manual.value=message.textContent=''
    }
  }
  refresh()
  session.changes.addEventListener('change',refresh)
  return {id:'mcp',title:'AI assistant (MCP)',scope:'This browser',fields:[],content,
    aliases:'llm agent automation bridge model context protocol skill github',
    dispose:()=>{lifetime.abort();session.changes.removeEventListener('change',refresh)}}
}
