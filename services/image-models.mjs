import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

// Companion builds copy services without node_modules, so this file cannot use
// a YAML package. It reads the flat list format used by wizard_image_apis.yaml:
// a models list of "key: value" maps. Anything else is rejected.
export function parseModelsYaml(text){
  const models=[]
  let current=null,sawRoot=false
  text.split(/\r?\n/).forEach((raw,index)=>{
    const line=raw.trimEnd()
    if(!line.trim()||line.trimStart().startsWith('#'))return
    const fail=()=>{throw Error('Unsupported line '+(index+1)+' in wizard_image_apis.yaml.')}
    if(line==='models:'){
      if(sawRoot)fail()
      sawRoot=true
      return
    }
    const item=/^ {2}- ([A-Za-z_]+): ?(.*)$/.exec(line),field=/^ {4}([A-Za-z_]+): ?(.*)$/.exec(line)
    if(item&&sawRoot){
      current={}
      models.push(current)
      current[item[1]]=scalar(item[2],fail)
    }else if(field&&current){
      current[field[1]]=scalar(field[2],fail)
    }else fail()
  })
  if(!sawRoot)throw Error('wizard_image_apis.yaml needs a models list.')
  return {models}
}

function scalar(value,fail){
  const text=value.trim()
  if(!text)return null
  const quoted=/^(["'])(.*)\1$/.exec(text)
  if(quoted)return quoted[2]
  if(/[:#]/.test(text)&&!/^https?:\/\//.test(text))fail()
  return text
}

// The file sits in the repository root. Read it on each request so edits apply
// without restarting the editor.
export const defaultImageModelsPath=fileURLToPath(new URL('../wizard_image_apis.yaml',import.meta.url))

// Pixel sizes for the 2K tier. Each one is inside the documented Seedream
// range for method 2 (explicit width and height).
const seedreamSizes={'9:16':'1440x2560','16:9':'2560x1440','1:1':'2048x2048'}

const adapters={'BytePlus Ark':'seedream'}
const fields=['provider_name','model_name','url','friendly_name']

// Seedream 5.5, 5.0 pro and 5.0 flash accept 10 references and a background
// mode. Older models accept 14 references and the sequential option.
const recentSeedream=name=>/seedream-5-(5|0-pro|0-flash)/.test(name)

function normalize(entry,index){
  const at='Entry '+(index+1)+' in wizard_image_apis.yaml'
  if(!entry||typeof entry!=='object')throw Error(at+' is not a model.')
  for(const field of fields)
    if(typeof entry[field]!=='string'||!entry[field].trim())throw Error(at+' is missing '+field+'.')
  const url=entry.url.trim().replace(/\/+$/,'')
  if(!URL.canParse(url)||new URL(url).protocol!=='https:')throw Error(at+' needs an https url.')
  const adapter=adapters[entry.provider_name.trim()]??null
  return {
    id:entry.friendly_name.trim(),
    shortName:entry.friendly_name.trim(),
    provider:entry.provider_name.trim(),
    modelName:entry.model_name.trim(),
    url,
    apiKeyRef:typeof entry.api_key_ref==='string'&&entry.api_key_ref.trim()?entry.api_key_ref.trim():null,
    adapter,
    maxReferences:adapter==='seedream'?(recentSeedream(entry.model_name)?10:14):0
  }
}

export async function loadImageModels(path=defaultImageModelsPath){
  const data=parseModelsYaml(await readFile(path,'utf8'))
  const list=data?.models
  if(!Array.isArray(list))throw Error('wizard_image_apis.yaml needs a models list.')
  return list.map(normalize)
}

// Build an OpenAI-style request for the BytePlus Ark (Seedream) images endpoint.
// References are data URIs, which Ark accepts in the image field.
export function seedreamRequest({modelName,prompt,images,aspectRatio}){
  const size=seedreamSizes[aspectRatio]
  if(!size)throw Error('Unsupported aspect ratio for this image model.')
  return {
    model:modelName,
    prompt,
    image:images,
    size,
    response_format:'b64_json',
    watermark:false,
    ...(/seedream-5-/.test(modelName)?{output_format:'png'}:{}),
    ...(recentSeedream(modelName)?{background:'opaque'}:{sequential_image_generation:'disabled'})
  }
}

export function seedreamImage(result){
  const item=Array.isArray(result)?result[0]:undefined
  if(!item||typeof item.b64_json!=='string')return null
  // Seedream 4.x always returns JPEG. Read the type from the first bytes.
  const start=Buffer.from(item.b64_json.slice(0,16),'base64').toString('hex')
  const type=start.startsWith('ffd8ff')?'jpeg':start.startsWith('52494646')?'webp':'png'
  return 'data:image/'+type+';base64,'+item.b64_json
}
