import {packVersion} from '../platform/host.js'
import {isolatedModel} from './isolated.js'
import {fittedMaterials} from './fitted-mesh.js'
import {browserProfile,componentRoute} from './components.js'

const networks=['body','face','skinning','pose','detail']
let pending
export function session(get){
  if(!pending)pending=Promise.all(['model.json','calibration.bin','layout.bin','lining.bin',...networks.map(n=>n+'.student')].map(n=>get(n)))
    .then(([json,calibration,layout,lining,...layers])=>{
      const spec=JSON.parse(new TextDecoder().decode(json))
      const materials=fittedMaterials(layout,lining)
      const model=isolatedModel(spec,calibration,Object.fromEntries(networks.map((n,i)=>[n,layers[i]])),materials,packVersion)
      const {mean,mask,patches}=model.head
      const copyPatch=p=>{
        const out=Object.defineProperties({},Object.getOwnPropertyDescriptors(p))
        out.origin=p.origin.slice()
        return out
      }
      model.fitting={mean,mask,teethMask:model.head.teethMask,patches:patches.map(copyPatch)}
      model.face=model.head
      return model
    }).catch(error=>{pending=undefined;throw error})
  return pending
}
export function workerNetwork(){
  function read(name){
    const r=new XMLHttpRequest()
    r.open('GET',(import.meta.env?.MODE==='web'?browserProfile:componentRoute)+name,false)
    r.responseType='arraybuffer'
    r.send()
    if(r.status!==200)throw Error('Missing local motion layer')
    return new Uint8Array(r.response)
  }
  const spec=JSON.parse(new TextDecoder().decode(read('model.json')))
  return {spec,calibration:read('calibration.bin'),bytes:read('pose.student')}
}
