// Presets contributed through pull requests. One JSON file in community/ is
// one card in the editor. The same checks run in the export dialog, in the
// public tests and again before the editor lists a file.
import {validateHands} from '../extremities/hand-presets.js'
import {validateFeet} from '../extremities/foot-presets.js'

export const communityFormat='humanoit-preset-1'
export const communityKinds={
  hands:{label:'Hands',field:'identity',limit:32*1024},
  feet:{label:'Feet and lower legs',field:'identity',limit:32*1024},
  characters:{label:'Character',field:'state',limit:320*1024}
}
export const communityRepository='https://github.com/azakhary/humanoit'
const plain=value=>!!value&&typeof value==='object'&&!Array.isArray(value)
const idPattern=/^[a-z0-9][a-z0-9-]{1,47}$/
const reservedKeys=new Set(['__proto__','constructor','prototype'])
export const communityId=name=>name.normalize('NFKD').replace(/\p{M}+/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,48).replace(/-$/,'')

function text(value,label,max,optional=false){
  if(optional&&value===undefined)return
  if(typeof value!=='string'||!value.trim()||value.length>max||value!==value.trim()||/[\x00-\x1f\x7f<>]/.test(value))
    throw Error(label+' needs 1 to '+max+' plain characters.')
  return value
}

// These fields belong to one person's workspace, not to the character.
const personal=['viewpoint','camera','hairHistoryId','customId','rig','references','startClip']
const bodies=new Set(['asian','anime','evan','neutral'])
const donors=new Set([...bodies,'petite'])

// A character is the recipe the editor saves, never a model. Reject anything
// that carries or depends on someone else's file: imported identities, Creator
// presets, photo maps, sculpt binaries and embedded images.
function checkState(state){
  if(!plain(state)||state.engine!=='epic'||state.version!==3)throw Error('Export the character from a current MetaHuman project.')
  if(!bodies.has(state.preset))throw Error('Start from Petite, Anime, Evan or Neutral. Other presets belong to their publisher.')
  if(Object.keys(state.attachments??{}).length)
    throw Error('This character uses imported or generated files ('+Object.keys(state.attachments).join(', ')+'). Remove them first.')
  if(state.prior!=null)throw Error('This body comes from an imported file. Start from Petite, Anime, Evan or Neutral.')
  if(state.blend?.raw||state.blend?.amount&&!donors.has(state.blend.key))
    throw Error('Remove the body blend from another preset.')
  for(const layer of state.layers??[])for(const source of layer?.sources??[]){
    if(source?.weight&&!donors.has(source.key))throw Error('Remove the body blend from another preset.')
  }
  const face=state.head?.preset
  if(face!==undefined&&!/^[a-z]{2,20}$/.test(face))throw Error('Start the face from a Humanoit preset, not an imported one.')
  for(const item of state.wardrobe?.items??[]){
    if(item?.geometry?.wearer!==undefined)throw Error('Remove the garment “'+item.name+'”. It carries the shape of its wearer.')
    if(item?.geometry?.skin!==undefined)throw Error('Remove the garment “'+item.name+'”. It carries its own skin weights.')
    if(/"(?:data|blob):/i.test(JSON.stringify(item)))
      throw Error('Remove the garment “'+item.name+'”. It contains embedded images.')
  }
  for(const key of ['faceMap','lipMap'])if(state.look?.[key])throw Error('Remove the '+(key==='faceMap'?'photo detail':'lip map')+' from the face.')
  if(state.head?.partOffsets||state.head?.wrap)throw Error('Remove the fitted scan detail from the face.')
  for(const key of [...personal,'faceLibrary','lipLibrary'])if(Object.hasOwn(state,key))throw Error('Remove '+key+' from the character.')
  const visit=(value,path)=>{
    if(typeof value==='string'){
      if(/^\s*(?:data|blob|file|https?):/i.test(value)||value.length>2048)throw Error('Remove the embedded file or link at '+path+'.')
    }else if(typeof value==='number'){
      if(!Number.isFinite(value))throw Error('Invalid number at '+path+'.')
    }else if(value&&typeof value==='object')for(const [key,child] of Object.entries(value)){
      if(reservedKeys.has(key))throw Error('Invalid field at '+path+'.')
      visit(child,path+'.'+key)
    }
  }
  visit(state,'state')
  return state
}

export function readCommunity(kind,input,id){
  const spec=Object.hasOwn(communityKinds,kind)&&communityKinds[kind]
  if(!spec)throw Error('Unknown preset type.')
  if(!plain(input)||input.format!==communityFormat||input.kind!==kind)throw Error('Export the file again from Humanoit.')
  const allowed=['format','kind','id','name','author','description','thumb',spec.field]
  const extra=Object.keys(input).find(key=>!allowed.includes(key))
  if(extra)throw Error('Unknown field '+extra+'.')
  if(typeof input.id!=='string'||!idPattern.test(input.id))throw Error('Use 2 to 48 lowercase letters, digits and hyphens for the ID.')
  if(id!==undefined&&input.id!==id)throw Error('Name the file '+input.id+'.json to match its ID.')
  const result={format:communityFormat,kind,id:input.id,name:text(input.name,'Name',64),author:text(input.author,'Author',64)}
  const description=text(input.description,'Description',160,true)
  if(description)result.description=description
  if(input.thumb!==undefined){
    if(kind!=='characters'||typeof input.thumb!=='string'||input.thumb.length>64*1024||
      !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/.test(input.thumb))throw Error('Invalid character thumbnail.')
    result.thumb=input.thumb
  }
  const data=input[spec.field]
  result[spec.field]=kind==='hands'?validateHands(data):kind==='feet'?validateFeet(data):checkState(data)
  if(new TextEncoder().encode(JSON.stringify(result)).length>spec.limit)
    throw Error('This preset exceeds '+spec.limit/1024+' KB. Remove unused clothing or sculpt detail.')
  return result
}

export function parseCommunity(kind,source,id){
  let input
  try{input=JSON.parse(source)}catch{throw Error('Choose a valid JSON preset.')}
  return readCommunity(kind,input,id)
}

export function communityState(snapshot,name){
  const state=structuredClone(snapshot)
  for(const key of [...personal,'faceLibrary','lipLibrary'])delete state[key]
  state.name=name
  return JSON.parse(JSON.stringify(state))
}

// Keep one setting per line for review, and each list of numbers on one line.
const format=value=>JSON.stringify(value,null,2).replace(/\[[\s\d.,eE+-]+\]/g,list=>list.replace(/\s+/g,''))+'\n'

export function communityFile(kind,{name,author,description,thumb,data}){
  const spec=communityKinds[kind]
  const label=name.trim(),about=description?.trim()
  const id=communityId(label)
  if(!idPattern.test(id))throw Error('Use at least two letters or digits from the Latin alphabet in the name.')
  const input={format:communityFormat,kind,id,name:label,author:author.trim(),...(about?{description:about}:{}),
    [spec.field]:kind==='characters'?communityState(data,label):data,...(thumb?{thumb}:{})}
  return {path:'community/'+kind+'/'+id+'.json',text:format(readCommunity(kind,input))}
}
