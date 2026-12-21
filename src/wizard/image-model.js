import {localFetch} from '../platform/companion.js'

// The chosen image model is kept in this browser. Without a choice, the wizard
// uses the built-in Nano Banana path.
const storageKey='humanoit.wizard.imageModel'

export function preferredImageModel(){
  try{return localStorage.getItem(storageKey)||undefined}catch{return undefined}
}

export function setPreferredImageModel(id){
  try{
    if(id)localStorage.setItem(storageKey,id)
    else localStorage.removeItem(storageKey)
  }catch{}
}

export async function listImageModels(signal){
  const response=await localFetch('wizard','/api/humanoit/wizard/models',{
    method:'GET',signal,redirect:'error',cache:'no-store',
    headers:{'X-Humanoit':'wizard'}
  },{interactive:false})
  const result=await response.json().catch(()=>null)
  if(!response.ok||!Array.isArray(result?.models))throw Error(result?.error||'Cannot read image models.')
  return result.models
}
