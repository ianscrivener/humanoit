import characters from './creator-character-data.json' with {type:'json'}
import {nativeTeeth} from '../head/teeth.js'

export const lashTypes=['none','ShortSparse','ShortFine','ShortThin','LongSlightCurl','LongCurl','LongThickCurl']
export const dentalDefaults={TeethColor:[1,1,1,1],GumColor:[1,1,1,1],PlaqueColor:[1,1,1,1],PlaqueAmount:0}
export const oralDefaults={EnamelGloss:.5,OralWetness:.5,TongueColor:[1,1,1,1]}
export const lashDefaults={UpperLength:.5,LowerLength:.5,FibreWidth:.5,Curl:.5,Fan:.5,Clumping:0,DyeColor:[1,1,1,1],Melanin:.3,Redness:.28,Roughness:.25,SaltAndPepper:.2,Lightness:.5,bEnableGrooms:true}
function validated(source,defaults){
  const out={}
  for(const [k,v] of Object.entries(defaults)){
    const x=source?.[k]??v
    if(typeof v==='boolean'&&typeof x!=='boolean'||
       Array.isArray(v)&&(!Array.isArray(x)||x.length!==4||!x.every(n=>Number.isFinite(n)&&n>=0&&n<=1))||
       typeof v==='number'&&(!Number.isFinite(x)||x<0||x>1))throw Error('Invalid head material property · '+k)
    out[k]=Array.isArray(x)?x.slice():x
  }
  return out
}
export function dentalSettings(s){
  const out=validated(s,dentalDefaults)
  const oral=validated(s,oralDefaults)
  for(const key of Object.keys(oral))if(s?.[key]!==undefined)out[key]=oral[key]
  for(const key of ['Whiteness','GumTone']){
    if(s?.[key]===undefined)continue
    if(!Number.isFinite(s[key])||Math.abs(s[key])>1)throw Error('Invalid dental color · '+key)
    out[key]=s[key]
  }
  return out
}
export const lashSettings=s=>validated(s,lashDefaults)
export function namedFeatures(id){
  const ch=characters[id.replace(/^ue:/,'')]
  if(!ch)return
  const {Teeth,Eyelashes}=ch.HeadModelSettings??{}
  return {teeth:nativeTeeth(Teeth),lashes:Eyelashes?.Type??'none',
    creatorDental:dentalSettings(Teeth),creatorLashes:lashSettings(Eyelashes)}
}
