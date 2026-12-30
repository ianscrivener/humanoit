import {web} from '../platform/host.js'
import {companionEnabled,ensureCompanion,localFetch} from '../platform/companion.js'
import {attr,button,div,h,info,span,toggle} from './ui.js'

async function request(changes){
  const response=await localFetch('keys','/api/humanoit/keys',{
    signal:AbortSignal.timeout(15000),
    method:changes?'POST':'GET',redirect:'error',cache:'no-store',mode:'same-origin',
    headers:{'X-Humanoit':'settings','Content-Type':'application/json'},
    body:changes?JSON.stringify(changes):undefined
  },{interactive:false})
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))throw Error()
  const status=await response.json()
  if(typeof status.gemini!=='boolean'||typeof status.tripo!=='boolean')throw Error()
  return status
}

export async function getIntegrationStatus(){
  if(!web&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname))return null
  if(!companionEnabled('keys'))return null
  return request()
}

// Each integration owns its masked key and permissions. The pages share
// one lazy status read and one atomic patch to the local account.
export function integrationPages(changed){
  let loading=false,saved
  const lifetime=new AbortController()
  function provider(id,title,keyName,options,help,{optional=true,enabledByDefault=true}={}){
    const input=attr(h('input'),{type:'password',id:'humanoit-'+id,autocomplete:'off',spellcheck:false,maxlength:1024})
    const label=attr(h('label','',keyName+' API key'),{for:input.id})
    const status=span('key-status')
    const message=attr(info(''),{role:'status'})
    const retry=button('Try again',()=>load(true),web?'Link2':'RefreshCw','secondary')
    let remove=false
    const removeButton=button('Remove',()=>{remove=!remove;update();changed()},'','link')
    const enabled=toggle('Enable '+title,enabledByDefault,()=>{update();changed()},'provider-switch')
    const flags=optional?{[id+'Enabled']:enabled.querySelector('input')}:{}
    const checked=key=>saved[key]??(key===id+'Enabled'?enabledByDefault:true)
    const permissions=options.map(([key,name,description])=>{
      const control=toggle(name,true,changed)
      flags[key]=control.querySelector('input')
      return div('setting-check',control,info(description))
    })
    const content=div('settings-keys',div('provider-state',...(optional?[enabled]:[]),info(help)),
      div('key-field',div('split',label,status),div('split',input,removeButton)),
      message,retry,div('provider-permissions',permissions))
    input.oninput=()=>{update();changed()}
    function update(){
      const active=!optional||flags[id+'Enabled'].checked
      for(const [key,box] of Object.entries(flags))box.disabled=!saved||(!active&&key!==id+'Enabled')
      input.disabled=!saved||remove
      removeButton.hidden=!saved?.[id]
      removeButton.textContent=remove?'Undo':'Remove'
      status.textContent=remove?'Remove on save':input.value.trim()?'Update on save':saved?.[id]?'Saved':saved?'Not set':''
      // While the field is locked, point to the action that unlocks it.
      input.placeholder=!saved?(retry.hidden?'':retry.lastElementChild.textContent):
        saved[id]?'Paste to replace':'Paste API key'
    }
    function show(text,canRetry=false){
      message.textContent=text
      retry.hidden=!canRetry
      retry.lastElementChild.textContent=companionEnabled('keys')?'Try again':companionEnabled('connection')?'Load settings':'Connect companion'
      if(saved)for(const [key,box] of Object.entries(flags))box.checked=checked(key)
      update()
    }
    function patch(){
      const changes={}
      if(!saved)return changes
      if(remove)changes[id]=null
      else if(input.value.trim())changes[id]=input.value.trim()
      for(const [key,box] of Object.entries(flags))if(box.checked!==checked(key))changes[key]=box.checked
      return changes
    }
    show('')
    return {id,title,content,load,fields:[],account:true,aliases:'api keys credentials tokens '+keyName,
      dirty:()=>Object.keys(patch()).length>0,patch,show,input,
      invalid:()=>!remove&&!/^[!-~]{0,1024}$/.test(input.value.trim())}
  }
  const pages=[
    provider('gemini','Nano Banana','Gemini',[
      ['geminiHair','Hair designs','Generate hairstyle concepts and additional views in Hair Studio.'],
      ['geminiLips','Lip textures','Generate a height map from a lip texture.']
    ],'Use Gemini for New Human previews and image generation. Turning this off also disables Vertex AI requests.'),
    provider('ARK_API_KEY','BytePlus Ark','BytePlus Ark',[],
      'Use Seedream models for New Human previews. Select the model in the New Human wizard.',{optional:false}),
    provider('tripo','Tripo','Tripo',[
      ['tripoSingle','Single-image jobs','Build a 3D hairstyle or New Human scan from one approved image.'],
      ['tripoMulti','Multi-view jobs','Build a 3D hairstyle or New Human scan from several angles.']
    ],'Turning this off pauses job checks. Jobs already submitted may still finish and incur charges.'),
    provider('meshy','Meshy','Meshy',[],
      'Allow optional paid single-image mesh jobs in Hair Studio. SAFE-Hair remains local and is the default.',{enabledByDefault:false})
  ]
  // Search can select an integration page. Only the connect button may
  // open a pairing dialog, and no request timeout runs during installation.
  async function load(interactive=false){
    if(saved||loading)return
    const show=(...args)=>pages.forEach(p=>p.show(...args))
    if(!web&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname)){
      show('Open the local Humanoit editor to manage integrations.')
      return
    }
    loading=true
    try{
      if(!companionEnabled('keys')&&(!interactive||!await ensureCompanion('keys',{signal:lifetime.signal}))){
        show(companionEnabled('connection')?'Load API key settings from Humanoit Companion.':'Connect Humanoit Companion to manage API keys on this computer.',true)
        return
      }
      show('Checking integration settings…')
      saved=await request()
      show('')
    }catch{show(web?'Cannot read settings. Check Humanoit Companion and try again.':'Cannot read settings. Check that the local Humanoit server is running.',true)}
    finally{loading=false}
  }
  function clear(){
    lifetime.abort()
    for(const p of pages)p.input.value=''
  }
  async function save(){
    const changes=Object.assign({},...pages.map(p=>p.patch()))
    try{
      if(!await ensureCompanion('keys',{signal:lifetime.signal}))throw Error()
      await request(changes)
    }catch{throw Error(web?'Could not save integrations. Check Humanoit Companion and try again.':'Could not save integrations. Check the local server and try again.')}
    clear()
    window.dispatchEvent(new Event('humanoit-keys-changed'))
  }
  return {pages,save,clear}
}
