// Builds a new neutral project from a MetaHuman package, in two steps. The first
// reads the package and can run in a Worker. The second needs the body runtime
// and a way to save files, which the caller gives.
import {readMetaHuman,mapSlots,notCarried} from './read.js'
import {convertBody,convertFace} from './convert.js'
import {readEyes} from './look.js'
import {readBodyState,readFaceState} from '../state/binary.js'
import {faceSettings} from '../head/catalog.js'
import {linearPng} from '../platform/linear-png.js'

// The file is not trusted, so the report is limited.
const maxRows=200,maxText=300
// What the editor accepts for one texture.
const minSide=32,maxSide=8192,maxPixels=4096*4096*2,maxMap=40e6
// Evaluation settings with an equivalent: [setting, head field, lowest, highest].
const headSettings=[['GlobalDelta','detailScale',0,2],['HeadScale','scale',.75,1.3],['HighFrequencyDelta','hfStrength',0,2]]
// Settings groups which are named in the report on their own.
const settingGroups={SkinSettings:'skin tone and material',MakeupSettings:'makeup'}
const editorData=/^(ViewportSettings|Thumbnail|InternalCollection|Preview|Synthesized.*Info$)/
const textureSettings=['bEnableTextureOverrides','TextureOverrides','TextureMaterialOverrides','FaceTextureIndex']
const invalid='The value is not valid.'
const row=(part,read,use,source,reason,deviation)=>({part,read,use,source,reason,deviation})
const object=v=>v!==null&&typeof v==='object'?v:{}
// Whether a setting sets anything: at some depth a value other than zero,
// false, an empty string or the name None.
const sets=v=>typeof v==='string'?!/^$|(^|::)None$/.test(v)
  :v!==null&&typeof v==='object'?Object.values(v).some(sets):!!v||Number.isNaN(v)
const rounded=x=>+x.toFixed(3)

export const shortText=v=>typeof v==='string'&&v.length>maxText?v.slice(0,maxText):v

export function capRows(rows){
  const list=rows.map(item=>Object.fromEntries(Object.entries(item).filter(([,v])=>v).map(([k,v])=>[k,shortText(v)])))
  if(list.length<=maxRows)return list
  return [...list.slice(0,maxRows-1),
    {part:'report',read:'read',use:'not-applied',reason:list.length-maxRows+1+' more rows were left out.'}]
}
export const capWarnings=list=>list.slice(0,maxRows).map(shortText)

// One or more rows which together hold the whole list.
function listRows(part,items,{use='not-applied',source='character',lead='Not carried over'}={}){
  const rows=[]
  let text=''
  const flush=()=>{if(text)rows.push(row(part,'read',use,source,lead+': '+text+'.'));text=''}
  for(const item of items){
    // With the colon, the comma and the full stop.
    if(lead.length+text.length+item.length+5>maxText)flush()
    text+=(text?', ':'')+item
  }
  flush()
  return rows
}

const finish=(result,rows)=>({name:shortText(result.name),engineVersion:shortText(result.engineVersion),rows:capRows(rows)})

function stop(result,reason){
  const error=Error(shortText('Cannot import this character. '+reason))
  error.report=finish(result,result.report.map(item=>({...item,use:'not-applied'})))
  throw error
}

// Why the editor would not open a map of this size.
const unfit=(width,height)=>Math.min(width,height)<minSide||Math.max(width,height)>maxSide||width*height>maxPixels
  ?'The map size is outside what the editor accepts: 32 px to 8K, up to 32 megapixels.':undefined

// Decoded RGBA pixels as a PNG the editor can store.
function mapPng({data,width,height}){
  const refused=unfit(width,height)
  if(refused)return {refused}
  const rgb=new Uint8Array(width*height*3)
  let alpha=false
  for(let i=0,j=0;i<data.length;i+=4){
    rgb[j++]=data[i];rgb[j++]=data[i+1];rgb[j++]=data[i+2]
    if(data[i+3]!==255)alpha=true
  }
  return {bytes:linearPng(rgb,width,height,3),width,height,alpha}
}

async function editorTools(){
  const [{project},{encodeBody},{residuals,savedTargets}]=await Promise.all([
    import('../app/models.js'),import('../state/body.js'),import('../presets/epic.js')])
  return {project,encodeBody,residuals,savedTargets}
}

// head receives the values for the project. factor is the detail scale of the
// face state, reliefs the number of surface reliefs of this editor.
function settingRows(settings,head,factor,reliefs){
  const values=object(settings.FaceEvaluationSettings),rows=[]
  for(const [key,field,low,high] of headSettings){
    // The package omits settings which are at the engine default.
    const given=values[key]!==undefined,value=values[key]??1,valid=Number.isFinite(value),changes=[]
    head[field]=valid?Math.min(high,Math.max(low,value)):1
    if(valid&&Math.abs(head[field]-value)>1e-6)changes.push('Changed from '+value+' to '+head[field]+'.')
    if(field==='detailScale'&&Math.abs(factor-head[field])>1e-6)changes.push('The face state had '+rounded(factor)+'.')
    if(given||changes.length)rows.push(row(key,given?'read':'absent',!valid?'not-applied':given?'applied':'replaced',
      'settings',valid?undefined:invalid,changes.join(' ')||undefined))
  }
  const index=object(object(settings.SkinSettings).Skin).FaceTextureIndex,wanted=index??0
  const reason=!Number.isInteger(wanted)||wanted<0?invalid:!head.hfStrength?'The surface relief is switched off.'
    :wanted>=reliefs?'This surface relief is not available.':undefined
  head.hfVariant=reason?0:wanted+1
  rows.push(row('FaceTextureIndex',index===undefined?'absent':'read',reason?'not-applied':'applied','settings',
    reason??(index===undefined?'The file has no value. The engine default 0 is used.':undefined)))
  const used=new Set(headSettings.map(x=>x[0]))
  const rest=Object.keys(values).filter(key=>!used.has(key)),data=[]
  for(const [key,value] of Object.entries(settings)){
    // Both are read on their own.
    if(key==='FaceEvaluationSettings'||key==='EyesSettings')continue
    if(editorData.test(key))data.push(key)
    else if(!Object.hasOwn(settingGroups,key))rest.push(key)
    else if(key==='SkinSettings'?Object.keys(object(value)).some(name=>!textureSettings.includes(name)):sets(value))
      rows.push(row(settingGroups[key],'read','not-applied','settings',notCarried))
  }
  if(data.length)rows.push(row('editor data','read','not-applied','settings',notCarried))
  return [...rows,...listRows('other settings',rest)]
}

// The eyes of the file and what the report says about them.
function eyeSettings(input){
  const {eyes,missing,limited,invalid,unknown}=readEyes(input)
  const part='eye settings'
  const list=(use,lead,items)=>listRows(part,items,{use,source:'settings',lead})
  return {eyes,rows:[
    ...eyes?[row(part,'read','applied','settings',undefined,
      'Drawn with Humanoit\'s own iris and sclera maps, so the eyes can differ from Unreal.')]:[],
    ...list('replaced','Not read from the file, Humanoit\'s values are used',missing),
    ...list('replaced','Outside the range of the editor, changed',limited),
    ...list('not-applied','The value is not valid',invalid),
    ...list('not-applied','Not carried over',unknown)
  ]}
}

function bodyRows(data){
  if(data.version!==5)return []
  const rows=[
    row('body controls','read','replaced','character',
      'The '+data.gui.length+' controls of model '+data.model+' have no known mapping. New controls were estimated from the surface.'),
    row('body offsets','read','replaced','character','Recalculated for this editor. The surface and joints are unchanged.'),
    row('body surface offset scale','read','not-applied','character','Value '+data.scale+'.'),
    row('body floor offset','read','replaced','character','Grounding is on. The file had it '+(data.floor?'on.':'off.')),
    row('body joint axes','absent','replaced','template','The file has none.'),
    row('body translation','read','not-applied','character',
      'Already part of the surface: '+Array.from(data.translation,rounded).join(', ')+' cm.')
  ]
  if(data.type!==18)rows.push(row('body type','read','replaced','character','Type '+data.type+' is stored as a parametric body.'))
  return [...rows,...listRows('body measurements',data.targets.map(([name,value])=>name+' '+rounded(value)))]
}

// decompress: see compressed.js. Returns {result, images} for
// buildMetaHumanProject, which a structured clone keeps intact. images holds the
// encoded maps under the keys of slots[slot].texture.
// encode turns one decoded texture into {bytes, width, height, alpha,
// deviation} or {refused}.
export async function readMetaHumanProject(bytes,{decompress,encode=mapPng}={}){
  const images={}
  const result=await readMetaHuman(bytes,{decompress,onTexture:async image=>{images[image.entry]=await encode(image)}})
  return {result,images}
}

// Whether normalizeProject of storage.js takes a control vector.
const vector=(v,length)=>v.length===length&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<500)

async function assemble({result,images},{body,save,tools}){
  if(result.cannotAssemble)stop(result,result.cannotAssemble)
  const {body:shape,face}=result.states
  if(shape.data.delta>1)stop(result,'The body delta is out of range.')
  tools??=await editorTools()
  const faceBytes=convertFace(face)
  const {symmetry,factor,markers}=readFaceState(faceBytes)
  // The editor does not open a face outside these limits.
  if(!(factor>=0&&factor<=2))stop(result,'The face detail scale is outside the supported range.')
  if(markers.length>512)stop(result,'The face has more than 512 landmarks.')
  const bodyBytes=convertBody(shape,body,tools),written=readBodyState(bodyBytes)
  const targets=written.targets.length
    ?tools.savedTargets(body,{targets:Object.fromEntries(written.targets),scale:written.scale}):{}
  const raw=body.native.archiveRaw(written.gui.subarray(0,444))
  const prior=body.fitter.fitter.fromRaw(raw)
  // Everything is checked before the first file is saved.
  if(!vector(prior,288)||!vector(raw,429)||!Object.values(targets).every(x=>Number.isFinite(x)&&Math.abs(x)<=1000))
    stop(result,'The body controls are outside the supported range.')

  const maps=[],unused=new Map()
  for(const [slot,info] of Object.entries(result.slots)){
    const made=info.source==='synthesized'
    const image=made?result.synthesized[slot]:result.textures[info.texture]
    const png=made?{bytes:image.png,width:image.width,height:image.height}:images[info.texture]
    const reason=!png?'The map was not read.':png.refused??unfit(png.width,png.height)??
      (png.bytes.length>maxMap?'The map file is larger than the editor accepts.':undefined)
    if(reason)unused.set(slot,reason)
    else maps.push({slot,target:mapSlots[slot],image,png})
  }

  const head={}
  const {eyes,rows:eyeRows}=eyeSettings(result.settings.EyesSettings)
  const fromSettings=[...settingRows(result.settings,head,factor,body.head?.reliefCount??0),...eyeRows]
  const placed=new Map(maps.map(map=>[map.slot,map]))
  // The reader says what was chosen. Only here is it known what is used.
  const read=result.report.map(item=>{
    if(unused.has(item.part))return {...item,use:'not-applied',reason:item.reason??unused.get(item.part)}
    if(item.part==='settings')return {...item,use:fromSettings.some(x=>x.use==='applied')?'applied':'not-applied',
      reason:'Only the settings named as applied are carried over.'}
    const png=item.use==='applied'&&placed.get(item.part)?.png
    const changes=[png?.alpha&&'alpha is not kept',png?.deviation].filter(Boolean)
    if(changes.length)return {...item,deviation:[item.deviation,...changes].filter(Boolean).join('; ')}
    return item
  })
  const report=finish(result,[...bodyRows(shape.data),
    row('head seat','read','applied','character',undefined,
      'The head comes from the face state. Unreal also corrects it by the body, Humanoit does not, so it can differ by a few millimetres. '+
      'The neck transition is calculated by Humanoit and can differ from Creator.'),
    ...fromSettings,...read])

  const state=tools.project('neutral')
  state.name=result.name.trim().slice(0,80)||state.name
  state.prior=Array.from(prior)
  state.sourceRaw=Array.from(raw)
  state.bodyDelta=written.delta
  state.pose='a'
  state.targets={...targets}
  if(Object.keys(targets).length)state.solved=Array.from(raw)
  // Files which are saved before a later failure stay in the store.
  state.attachments.body=await save(bodyBytes,state.name+'.body',{format:'creator-body',origin:'mhpkg'})
  const faceFile=await save(faceBytes,state.name+'.face',{format:'creator-face',origin:'mhpkg'})
  state.attachments.face=faceFile
  state.head={...faceSettings('dna:'+faceFile.id),symmetry,...head}
  for(const {slot,target,image,png} of maps)
    state.attachments[target]=await save(png.bytes,(image.name??slot)+'.png',{width:png.width,height:png.height,origin:'mhpkg'})
  if(maps.length)state.look={...state.look,textureOverrides:true,shade:'studio',mapFaceDetail:0}
  if(eyes)state.look={...state.look,creatorEyes:eyes,eyeSource:'creator'}
  // Unreal stores normal maps in the DirectX convention.
  if(maps.some(map=>map.target.endsWith('Normal')))state.look.textureDirectX=true
  return {state,report}
}

// read: the {result, images} of readMetaHumanProject. body: the Creator body
// runtime. save(bytes, name, metadata) returns an attachment reference. tools
// replaces the runtime functions. Returns {state, report}. An error carries the
// report of what was read.
export async function buildMetaHumanProject(read,{body,save,tools}){
  try{return await assemble(read,{body,save,tools})}
  catch(e){
    if(e?.report)throw e
    stop(read.result,e?.message??e)
  }
}
