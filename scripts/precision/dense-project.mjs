// A local, read-only project adapter. Keep the original project document and
// sidecars for export. Never store a photo or an asset in editor storage.
import {createHash} from 'node:crypto'
import {strFromU8,strToU8,unzipSync,zipSync} from 'fflate'
import {referenceSlots} from '../../src/app/reference-data.js'
import {schemaPins} from '../../src/character/legacy-pins.js'
import {headOffset,inHeadFrame} from '../../src/precision/solve/surface.js'
import {HEAD} from '../../src/head/archive.js'
import {checkWrap} from '../../src/head/wrap.js'
import {storedMapIds} from '../../src/clothing/stored-maps.js'

export const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const sidecars=['wardrobe.json','faces.json','lips.json']
const migration=new Set(Object.values(schemaPins).map(([,sha])=>'assets/'+sha))

export function privateProject(bytes){
  if(bytes.byteLength>256e6)throw Error('The project exceeds 256 MB.')
  let total=0
  const seen=new Set()
  const files=bytes[0]===80&&bytes[1]===75?unzipSync(bytes,{filter:({name,originalSize})=>{
    if(name!=='project.json'&&!sidecars.includes(name)&&!/^assets\/[a-f0-9]{64}$/.test(name))return false
    if(seen.has(name))throw Error('Duplicate project entry.')
    seen.add(name)
    total+=originalSize
    if(total>350e6||name==='project.json'&&originalSize>2.7e6)throw Error('The project exceeds the local budget.')
    return true
  }}):{'project.json':bytes}
  if(!files['project.json']||files['project.json'].length>2.7e6)throw Error('Choose a valid Humanoit project.')
  const doc=JSON.parse(strFromU8(files['project.json']))
  if(doc?.engine!=='epic'||!doc.head)throw Error('Choose a project with a Creator head.')
  if(doc.rig)throw Error('Use an unrigged project copy for face shape work.')
  const photos=new Set(),references={},photoFiles={}
  for(const slot of referenceSlots){
    if(!doc.attachments?.[slot])continue
    references[slot]=doc.attachments[slot]
    photos.add(references[slot].id)
    delete doc.attachments[slot]
  }
  // A wardrobe names its stored garment maps by hash, outside the attachments.
  const wardrobe=files['wardrobe.json']?JSON.parse(strFromU8(files['wardrobe.json'])):doc.wardrobe
  const keep=new Set()
  for(const id of [...Object.values(doc.attachments??{}).map(meta=>meta?.id),...storedMapIds(wardrobe?.items)]){
    if(!/^[a-f0-9]{64}$/.test(id)||!files['assets/'+id])throw Error('Missing project attachment.')
    if(photos.has(id))throw Error('A reference photo is also used as a project asset. Separate it before fitting.')
    keep.add('assets/'+id)
  }
  // Exclude stale thumbnails and orphaned photos, including unlisted assets.
  for(const [name,data] of Object.entries(files)){
    if(!name.startsWith('assets/'))continue
    if(photos.has(name.slice(7)))photoFiles[name]=data
    if(!keep.has(name)&&!migration.has(name))delete files[name]
    else if(digest(data)!==name.slice(7))throw Error('Damaged project attachment.')
  }
  const encode=(wrap,{keepReferences=false}={})=>{
    checkWrap(wrap)
    const head=wrap===undefined?doc.head:{...doc.head,wrap}
    const out={...doc,head},bundle={...files}
    if(keepReferences&&photos.size){
      for(const id of photos){
        const data=photoFiles['assets/'+id]
        if(!data||digest(data)!==id)throw Error('Missing or damaged reference photo.')
      }
      out.attachments={...doc.attachments,...references}
      Object.assign(bundle,photoFiles)
    }
    bundle['project.json']=strToU8(JSON.stringify(out))
    return zipSync(bundle,{level:1,mtime:new Date(1980,0,1)})
  }
  return {files,encode,photoCount:photos.size}
}

// Use the editor's runtime, blend plan and pre-face rest surface. In particular,
// calculating the body with head:null would discard the neck adjustment.
export async function loadWearer(archive){
  const {readProject}=await import('../../src/app/storage.js')
  const {bindRuntime,engineFor}=await import('../../src/app/runtime.js')
  const {readIdentity}=await import('../../src/epic/identity-files.js')
  const {hasRegions}=await import('../../src/head/regions.js')
  const {referenceFitDocument}=await import('../../src/app/precision-reference.js')
  const {denseWearer,densePose}=await import('../../src/precision/solve/dense-wearer.js')
  const runtime=await engineFor('epic'),{root:data,library}=runtime
  await data.enableReference()
  const rig=await data.enableHead()
  // The archive has no reference slots. This mode validates all libraries
  // without attempting any IndexedDB writes for non-reference attachments.
  const read=bytes=>readProject(bytes,library,{referencesOnly:true})
  const s=await read(archive.encode())
  if(s.detail?.muscleDefinition&&!runtime.athletic&&!data.definitionField)
    throw Error('Restore the Athletic body source used by this project.')
  let file=null
  for(const kind of ['face','body']){
    const meta=s.attachments[kind]
    if(!meta)continue
    const identity=await readIdentity(data,kind,archive.files['assets/'+meta.id],meta)
    if(kind==='body')file=identity
  }
  if(!file&&s.preset.startsWith('ue:'))file=await library.load(s.preset)
  if(hasRegions(s.head)||s.layers.length||['preset','archive','blend'].includes(file?.kind)||
    s.attachments.body?.format==='creator-body')await rig.enableCreator()
  if(!rig.hasIdentity(s.head.preset))throw Error('Missing face identity. Reopen the original project with its character packages.')

  async function evaluate(state){
    const ctx={runtime,library,s:state,file,body:data}
    bindRuntime(ctx)
    await ctx.prepareBlend(state)
    ctx.draw=()=>{ctx.model=ctx.fitIdentity(false,{...state,head:neutral(state.head)})}
    ctx.draw()
    return ctx
  }
  const ctx=await evaluate(s)
  const {restPositions:positions,...doc}=referenceFitDocument(ctx)
  const offset=headOffset(positions,data.anchor)
  const age=s.detail?.age,fidelity=doc.look?.faceFidelity===true,wearer=denseWearer(ctx)
  const pose=densePose({data,rig,head:doc.head,restPositions:positions,fidelity,age,offset,wearer})
  const rest=inHeadFrame(ctx.model.restPositions,offset).slice()
  const wearerReplayMm=replayError(rest,pose(doc.head))
  const replay=async (bytes,{keepReferences=false}={})=>{
    // Read the original metadata including any preserved reference slots
    // without importing their images. Libraries were validated above.
    const state=keepReferences?await readProject(bytes,library,{faceOnly:true}):await read(bytes)
    const reopened=await evaluate(state)
    return inHeadFrame(reopened.model.restPositions,offset)
  }
  return {data,rig,pose,doc,offset,replay,body:s.preset,age,restPositions:positions,wearerReplayMm}
}

export const neutral=head=>({...head,expression:{},rawExpression:{}})
export function replayError(expected,actual){
  if(!(expected?.length>=3*HEAD&&actual?.length>=3*HEAD))throw Error('Incomplete replay geometry.')
  let peak=0
  for(let i=0;i<3*HEAD;i+=3)peak=Math.max(peak,
    1000*Math.hypot(actual[i]-expected[i],actual[i+1]-expected[i+1],actual[i+2]-expected[i+2]))
  if(!(peak<=.01))throw Error('Reopened head differs from the fitted geometry by '+peak+' mm.')
  return peak
}
