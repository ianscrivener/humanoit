// Vite resolves these files at build time, so a merged preset ships with the
// next deploy without another list to edit.
import {accessoryPackage} from '../content/accessories.js'
import {readCommunity} from '../content/community.js'

// Node tests import the libraries without Vite, so they see no presets.
const small=!import.meta.env?{}:import.meta.glob(['/community/hands/*.json','/community/feet/*.json','/community/accessories/*.json'],{import:'default',eager:true})
const large=!import.meta.env?{}:import.meta.glob('/community/characters/*.json',{import:'default'})
const nameOf=path=>path.split('/').at(-1).slice(0,-5)

// The public tests reject a broken file. If one still gets through, skip it
// rather than losing the whole library.
function collect(kind,read){
  const prefix='/community/'+kind+'/',items=[]
  for(const [path,data] of Object.entries(small))if(path.startsWith(prefix)){
    try{items.push(read(data,nameOf(path)))}
    catch(error){console.error('Skipped '+path+'. '+error.message)}
  }
  return items
}
const digits=kind=>collect(kind,(data,id)=>{
  const {name,author,description,identity}=readCommunity(kind,data,id)
  return {id:'community:'+id,name,author,description:(description?description+' · ':'')+'by '+author,identity}
})
export const communityHands=digits('hands')
export const communityFeet=digits('feet')
export const communityAccessories=collect('accessories',accessoryPackage)

let pending
export function communityCharacters(){
  return pending??=Promise.all(Object.entries(large).map(async([path,load])=>{
    try{return readCommunity('characters',await load(),nameOf(path))}
    catch(error){console.error('Skipped '+path+'. '+error.message)}
  })).then(rows=>rows.filter(Boolean).sort((a,b)=>a.name.localeCompare(b.name)))
}
export const communityCharacterCount=Object.keys(large).length
export async function communityCharacter(id){
  const item=(await communityCharacters()).find(row=>row.id===id)
  if(!item)throw Error('This community character is no longer available.')
  return item
}
