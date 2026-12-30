import {sourceText} from './i18n/editor-locale.js'
import {attr,button,div,h,icon,info,span,toggle,tool} from './ui.js'
import {installInstructions} from '../platform/web/install-instructions.js'
import {editorFileSize} from './editor-file-size.js'
import {accessNotice} from './companion-access.js'
import './companion-dialog.css'

function setup(key,platform){
  if(key==='voice')return 'Check the models, face mapping and .venv in Humanoit/PrivateAssets/Speech inside your home folder.'
  if(key!=='garment'&&key!=='cloth')return ''
  if(platform==='windows')return 'In the installed Companion folder, run node companion/windows/setup.mjs in PowerShell. Setup requires Git and uv.'
  return 'In the installed Companion folder, run sh scripts/cloth-bake/setup.sh. Setup requires Git, uv and C++ build tools.'+
    (platform==='macos'&&key==='garment'?' Pattern baking on Mac requires Apple silicon.':'')
}

export function commandPanel(install,{onCopy,update=false}={}){
  if(!install)return info('The installer is unavailable. Reload the editor to try again, or connect a running Companion.')
  const {command,terminal,size}=install
  const instructions=installInstructions(install,location.origin)
  const ai=button('Copy AI instructions',()=>copy(true),'Copy','secondary')
  const shell=button(update?'Copy update command':'Copy '+terminal+' command',()=>copy(false),'Copy','secondary')
  const guide=attr(info(''),{role:'status','aria-atomic':'true'})
  const field=attr(h('textarea','companion-command'),{readonly:'','aria-label':'Install command',spellcheck:'false'})
  field.value=command
  field.onclick=()=>field.select()
  const summary=h('summary','','Show command')
  const preview=h('details','companion-preview',summary,field)
  const files=Math.ceil(editorFileSize().total/1e6)
  const meta=div('companion-size',
    span('',(size/1e6).toFixed(1)+' MB installer'+(files?' + up to '+files+' MB of editor files after approval':'')),
    span('','Node.js and Python tools download separately if needed.'))
  const panel=div('companion-install',div('companion-build',!update&&ai,shell),guide,
    div('companion-details',update?span('',(size/1e6).toFixed(1)+' MB installer · keeps existing packages'):meta,preview))
  let attempt=0
  async function copy(forAI){
    const current=++attempt
    const value=forAI?instructions:command
    const tip=forAI?'Paste into an AI assistant that can run commands on this computer.':
      'Paste into '+terminal+' and press Enter. Leave the window open.'
    let copied=false
    try{
      await navigator.clipboard.writeText(value)
      copied=true
    }catch{} // Keep the requested text available for manual copying.
    if(current!==attempt||!panel.isConnected||panel.hidden)return
    field.value=value
    field.setAttribute('aria-label',forAI?'AI instructions':'Install command')
    summary.textContent=forAI?'Show AI instructions':'Show command'
    for(const btn of [ai,shell]){
      const selected=copied&&btn===(forAI?ai:shell)
      btn.firstElementChild.replaceWith(icon(selected?'Check':'Copy'))
      btn.classList.toggle('copied',selected)
    }
    if(copied){
      guide.replaceChildren(h('strong','','Copied'),'. '+tip)
    }else{
      guide.textContent='Clipboard blocked. Copy the selected text. '+tip
      preview.open=true
      field.focus()
      field.select()
      field.scrollTop=0
      field.scrollIntoView({block:'nearest'})
    }
    onCopy?.()
  }
  return panel
}

let serial=0
export function showCompanion({feature,platform,install,connect,watch,signal,remember,returning=false,setRemember,startup=false,access}){
  if(signal?.aborted)return Promise.resolve(false)
  return new Promise(resolve=>{
    let stop,done=false,busy=false,copied=false,showInstall=false,status={},failure='',instructions=''
    const title='Humanoit Companion'
    const id='companion-intro-'+(++serial)
    const dialog=attr(h('dialog','window companion-window'),{'aria-label':title,'aria-describedby':id})
    const header=div('modal-top',h('h2','',icon('Monitor'),title),!startup&&tool('X','Close dialog',cancel))
    const notice=accessNotice(access,signal)
    notice.id=id+'-access'
    const heading=h('h3',startup?'companion-required':'')
    const description=info('')
    const intro=attr(div('companion-intro',heading,description),{id})
    const restartText=install?'Humanoit can’t reach Companion. Use either option below to start your installed copy.':
      'Humanoit can’t reach Companion. Use the restart command from your original terminal window.'
    const builds=commandPanel(install,{onCopy(){
      copied=true
      failure=''
      render()
    }})
    const state=h('h3')
    const detail=info('')
    const help=info('')
    const current=attr(div('companion-status',state,detail,help),{role:'status','aria-atomic':'true'})
    const reinstall=button('Show install options',()=>{
      showInstall=!showInstall
      render()
    },'','link companion-reinstall')
    const preference=setRemember&&toggle('Remember this connection',remember,async value=>{
      preference.querySelector('input').checked=await setRemember(value)
      render()
    })
    const duration=info('')
    const reconnect=preference&&div('companion-reconnect',preference,duration)
    const action=button('Connect',authorize,'Link2','primary')
    const footer=div('modal-bottom',reconnect,!startup&&button('Cancel',cancel,'','secondary'),action)
    const main=div('modal-main',notice,intro,builds,current,reinstall)
    dialog.append(header,main,footer)

    function finish(success){
      if(done)return
      done=true
      signal?.removeEventListener('abort',cancel)
      stop?.()
      dialog.close()
      dialog.remove()
      resolve(success)
    }
    function cancel(){finish(false)}
    function render(){
      const needsAccess=access.needed
      dialog.setAttribute('aria-describedby',needsAccess?notice.id:id)
      footer.hidden=needsAccess&&startup
      action.hidden=needsAccess
      intro.hidden=needsAccess
      const missing=status.connected&&!status.available
      const running=status.running||status.connected
      if(running&&!status.connected)returning=false
      const recovery=returning&&!running
      const titleText=startup?
        (recovery?'Start Companion again to open the editor.':'Companion is required to open the editor.'):
        (recovery?'Start Companion again':feature.title||'')
      const resume=returning==='saved'?' The editor will reconnect automatically.':' Click Connect if prompted.'
      const introText=recovery?restartText+resume:feature.description
      if(sourceText(heading)!==titleText)heading.textContent=titleText
      heading.hidden=!titleText
      if(sourceText(description)!==introText)description.textContent=introText
      if(reconnect){
        reconnect.hidden=needsAccess||recovery
        const input=preference.querySelector('input')
        input.disabled=busy
        const hint=!input.checked?'Only for this session.':status.supportsRemember===false?'Update to reconnect after restarts.':'Until you disconnect.'
        if(sourceText(duration)!==hint)duration.textContent=hint
      }
      builds.classList.toggle('recovering',recovery)
      // Cloth setup restarts Companion. Keep the instructions visible during the restart.
      if(missing)instructions=setup(feature.key,platform)
      const focusConnect=builds.contains(document.activeElement)
      const canExpand=needsAccess||running&&!status.connected
      if(!canExpand)showInstall=false
      builds.hidden=!!((running||needsAccess)&&!showInstall||instructions)
      reinstall.hidden=!install||!canExpand||busy||!!instructions
      reinstall.setAttribute('aria-expanded',String(showInstall))
      const toggleLabel=showInstall?'Hide install options':'Show install options'
      if(sourceText(reinstall.lastElementChild)!==toggleLabel)reinstall.lastElementChild.textContent=toggleLabel
      if(builds.hidden&&focusConnect)action.focus()
      action.className=running?'primary':'secondary'
      action.setAttribute('aria-disabled',String(busy))
      const buttonText=busy?'Connecting…':missing||recovery?'Check again':'Connect'
      if(sourceText(action.lastElementChild)!==buttonText)action.lastElementChild.textContent=buttonText
      current.classList.toggle('issue',!!(failure||missing))
      current.classList.toggle('ready',!!running&&!busy)
      let label=copied?'Waiting for connection…':''
      let text=''
      if(running){
        label='Companion is running'
        text='Click Connect, check the editor address, then choose Allow connection.'
      }
      if(showInstall)text='To update, stop Companion with Ctrl+C in its terminal, then run the new command.'
      if(instructions&&!running){
        label='Reconnect after setup'
        text='Start Companion again. Click Connect if prompted.'
      }
      if(missing){
        label='Connected · Setup required'
        text=status.reason||'Check the setup in Companion, then try again.'
      }
      if(failure){
        label='Couldn’t connect'
        text=failure
      }
      if(busy){
        label='Connecting to Companion…'
        text='Approve the connection if prompted. The first check can take up to a minute.'
      }
      // Polls that repeat the same state should stay quiet for screen readers.
      current.hidden=needsAccess||!label
      if(sourceText(state)!==label)state.textContent=label
      if(sourceText(detail)!==text)detail.textContent=text
      const guide=busy||running&&!missing?'':instructions
      if(sourceText(help)!==guide)help.textContent=guide
    }
    function observe(next){
      if(done||!dialog.open||access.needed)return
      if(next.connected&&next.available)return finish(true)
      if(busy)return
      if(next.connected||next.running&&!status.running)failure=''
      status=next
      render()
    }
    async function authorize(){
      if(done||busy||access.needed)return
      busy=true
      failure=''
      render()
      try{
        // Keep the popup in the click's user activation.
        const next=await connect()
        if(done)return
        status=next
        if(next.connected&&next.available)return finish(true)
        if(!next.connected)failure=next.reason||'Start Companion and try again.'
      }catch(error){
        failure=error?.message||'Start Companion and try again.'
      }finally{
        busy=false
        if(!done)render()
      }
    }
    // Without Companion there is no character to display at startup.
    // Later feature and recovery prompts can return to an open workspace.
    dialog.oncancel=e=>{e.preventDefault();if(!startup)cancel()}
    dialog.onclose=cancel
    dialog.onkeydown=e=>e.stopPropagation()
    dialog.onclick=e=>{
      if(startup||e.target!==dialog)return
      const box=dialog.getBoundingClientRect()
      if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)cancel()
    }
    signal?.addEventListener('abort',cancel,{once:true})
    access.watch(()=>{
      status={}
      failure=''
      showInstall=false
      render()
      main.scrollTop=0
      if(access.needed)notice.querySelector('button').focus({preventScroll:true})
      else action.focus({preventScroll:true})
    },signal)
    render()
    document.body.append(dialog)
    dialog.showModal()
    const first=access.needed?notice.querySelector('button'):builds.querySelector('button')||action
    first.focus({preventScroll:true})
    stop=watch(observe)
    if(done)stop?.()
  })
}

// Existing installations without the update endpoint can still use the
// library protocol. Let the user finish an active job before restarting.
export function showUpdate(install,reason){
  return new Promise(resolve=>{
    const title='Update Humanoit Companion'
    const dialog=attr(h('dialog','window companion-window'),{'aria-label':title})
    dialog.append(div('modal-top',h('h2','',icon('Monitor'),title)),
      div('modal-main',info(reason),
        info('Finish any running jobs. Press Ctrl+C in the terminal running Companion, then run the update command in '+install.terminal+'. Your projects and downloaded packages stay on this computer.'),
        commandPanel(install,{update:true}),
        info('Leave the new terminal open and choose Check again. Reconnect if prompted.')),
      div('modal-bottom',button('Continue for now',()=>dialog.close(),'','secondary'),
        button('Check again',()=>dialog.close('retry'),'RefreshCw','primary')))
    dialog.onclose=()=>{
      dialog.remove()
      resolve(dialog.returnValue==='retry')
    }
    document.body.append(dialog)
    dialog.showModal()
  })
}
