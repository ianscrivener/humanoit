import {localFetch} from '../platform/companion.js'
import {getIntegrationStatus} from './api-keys.js'
import {attr,h} from './ui.js'

// The selected models stay in this browser. The local service owns the model
// list, the keys and the switches. Projects do not store a provider.
const slots={
  wizardImage:['humanoit.wizard.imageModel','nano-banana'],
  wizardMesh:['humanoit.wizard.meshModel','tripo'],
  hairImage:['humanoit.hair.imageModel','nano-banana'],
  hairMesh:['humanoit.hair.meshModel','meshy'],
  lipImage:['humanoit.lips.imageModel','nano-banana']
}
export const modelStatus={ready:'Key saved',key:'Add API key',disabled:'Enable in settings',region:'Check region in settings'}

export function preferredModel(slot){
  const [key,fallback]=slots[slot]
  try{return globalThis.localStorage?.getItem(key)||fallback}catch{return fallback}
}
export function setPreferredModel(slot,id){
  try{localStorage.setItem(slots[slot][0],id)}catch{}
}

// A Companion from before the model list supports only the default providers.
function defaults(keys){
  const status=(key,...flags)=>!keys[key]?'key':flags.some(flag=>keys[flag]===false)?'disabled':'ready'
  return {
    models:[{id:'nano-banana',shortName:'Nano Banana',provider:'Google',settings:'gemini',status:status('gemini','geminiEnabled')}],
    meshes:[{id:'tripo',shortName:'Tripo',provider:'Tripo',settings:'tripo',status:status('tripo','tripoEnabled','tripoMulti')}]
  }
}

export async function wizardModels(){
  try{
    const response=await localFetch('wizard','/api/humanoit/wizard/models',{
      method:'GET',redirect:'error',cache:'no-store',headers:{'X-Humanoit':'wizard'}
    },{interactive:false})
    const result=await response.json()
    if(!response.ok||!Array.isArray(result?.models)||!Array.isArray(result.meshes))throw Error(result?.error)
    return result
  }catch(error){
    const keys=await getIntegrationStatus().catch(()=>null)
    if(!keys)throw Error(error?.message||'Cannot read the model list. Check Companion.')
    return defaults(keys)
  }
}

export const fullName=model=>model.shortName===model.provider||model.id==='nano-banana'?model.shortName:model.shortName+' · '+model.provider

// A small model list for Hair Studio and the lip editor. It stays hidden while
// only the default model is ready, and shows only models that can run now.
export function modelPicker(slot,label,changed){
  const select=attr(h('select','model-picker'),{'aria-label':label})
  const fallback=slots[slot][1]
  let ready=[]
  select.hidden=true
  select.onchange=()=>{setPreferredModel(slot,select.value);changed()}
  return {select,
    update(list){
      ready=(list||[]).filter(model=>model.status==='ready')
      select.replaceChildren(...ready.map(model=>attr(h('option','',fullName(model)),{value:model.id})))
      select.hidden=!ready.some(model=>model.id!==fallback)
      const model=this.current()
      if(model)select.value=model.id
    },
    // Use the saved choice, then the default, then the first model that is ready.
    current(){
      const saved=preferredModel(slot)
      return ready.find(m=>m.id===saved)||ready.find(m=>m.id===fallback)||ready[0]
    }}
}
