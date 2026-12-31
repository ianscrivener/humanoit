import {sceneAction,traceSpan,traceNote} from '../studio/scene-timing.js'
import {tx} from './project-library.js'
import {backgroundFormats,backgroundFileLimit,backgroundSlot,backgroundKind,checkedBackgroundAsset,checkedBackground,checkedCalibration,readBackground,lightingResolution} from '../studio/background-settings.js'
import {decodeBackground} from '../studio/background-texture.js'
import {readEmbeddedHdrScene,embeddedCalibration,embedHdrScene} from '../studio/hdr-scene-metadata.js'
import {readBackgroundFov} from './background-camera.js'
import {patchOptics} from '../studio/optics.js'

const prefix='scene-background:',calibrationPrefix='scene-calibration:',embeddedPrefix='scene-embedded-v1:'
const getAsset=async id=>(await import('./storage.js')).getAsset(id)
const asBytes=data=>data instanceof Uint8Array?data:new Uint8Array(data)
const fingerprint=value=>JSON.stringify(value,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item)
export async function listBackgrounds(){
  const rows=await tx('assets','readonly',t=>t.getAll(IDBKeyRange.bound(prefix,prefix+'~')))
  return rows.map(checkedBackgroundAsset).sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id))
}
export async function rememberBackground(asset){
  const meta=checkedBackgroundAsset(asset)
  await tx('assets','readwrite',t=>t.put(meta,prefix+meta.id))
  return meta
}
export async function importBackground(file,maxSize,{adopt}={}){
  const format=file.name.split('.').at(-1).toLowerCase()
  if(!backgroundFormats.includes(format)||!file.size||file.size>backgroundFileLimit(format))
    throw Error('Choose JPEG/PNG up to 64 MiB or HDR/EXR up to 576 MiB.')
  return sceneAction('Import background',{format,encodedBytes:file.size},async trace=>{
    const raw=new Uint8Array(await traceSpan(trace,'Read file',()=>file.arrayBuffer()))
    const embedded=format==='hdr'?traceSpan(trace,'Read embedded metadata',()=>readEmbeddedHdrScene(raw)):null
    const decoded=await traceSpan(trace,'Decode panorama/image',()=>decodeBackground(raw,format,maxSize))
    traceNote(trace,'Imported texture',{width:decoded.width,height:decoded.height,decodedBytes:decoded.bytes})
    let adopted=false
    try{
      const {saveAsset}=await import('./storage.js')
      const asset=await traceSpan(trace,'Hash and store asset',()=>saveAsset(raw,file.name,{format,size:raw.length,width:decoded.width,height:decoded.height}))
      if(format==='hdr')await tx('assets','readwrite',t=>t.put(embeddedCalibration(embedded,asset),embeddedPrefix+asset.id))
      await rememberBackground(asset)
      adopted=adopt?.(asset,decoded)===true
      return asset
    }finally{if(!adopted)decoded.texture.dispose()}
  })
}
export async function readCalibration(asset){
  const meta=checkedBackgroundAsset(asset)
  if(backgroundKind(meta.format)!=='panorama')throw Error('Calibration requires an HDR/EXR panorama.')
  const raw=await tx('assets','readonly',t=>t.get(calibrationPrefix+meta.id))
  if(raw!==undefined)return checkedCalibration(raw,meta)
  return readEmbeddedCalibration(meta)
}
async function readEmbeddedCalibration(meta){
  if(meta.format!=='hdr')return null
  // A project opened on another machine can contain an HDR never imported
  // in this browser. Index its embedded defaults lazily, without applying
  // them to the project. Cache null too, avoiding repeated full-file reads.
  let embedded=await tx('assets','readonly',t=>t.get(embeddedPrefix+meta.id))
  if(embedded===undefined){
    const bytes=asBytes(await getAsset(meta.id))
    embedded=embeddedCalibration(readEmbeddedHdrScene(bytes),meta)
    await tx('assets','readwrite',t=>t.put(embedded,embeddedPrefix+meta.id))
  }
  return embedded===null?null:checkedCalibration(embedded,meta)
}
// The new self-contained scene workflow treats embedded defaults as
// authoritative; legacy local/JSON records remain a fallback.
export async function readSceneDefaults(asset){
  const meta=checkedBackgroundAsset(asset)
  return await readEmbeddedCalibration(meta)??readCalibration(meta)
}
export async function storeCalibration(asset,record){
  const valid=checkedCalibration(record,checkedBackgroundAsset(asset))
  await tx('assets','readwrite',t=>t.put(valid,calibrationPrefix+valid.id))
  return valid
}
export function currentCalibration(ctx,metadata){
  const {asset,...settings}=readBackground(ctx.s)
  if(settings.mode!=='panorama')throw Error('Select an HDR/EXR panorama first.')
  const fov=ctx.stage?.camera?readBackgroundFov(ctx):undefined
  return checkedCalibration({version:3,id:asset.id,settings,...(fov===undefined?{}:{fov}),...(metadata===undefined?{}:{metadata})},asset)
}
export async function saveCalibration(ctx,{expected,metadata}={}, {guard=()=>{},write=storeCalibration,read=readCalibration}={}){
  guard()
  const current=readBackground(ctx.s),project=ctx.s,stage=ctx.stage,origin=ctx.origin,camera=fingerprint(ctx.s.camera)
  const record=currentCalibration(ctx)
  // Preserve library descriptors when recalibrating. An explicit metadata
  // object replaces them; {} clears them. Nothing is fetched from source.
  const descriptors=metadata===undefined?(await read(current.asset))?.metadata:metadata
  guard()
  if(ctx.s!==project||ctx.stage!==stage||ctx.origin!==origin||fingerprint(readBackground(ctx.s))!==fingerprint(current)||fingerprint(ctx.s.camera)!==camera)
    throw Error('The background changed. Read it again before saving.')
  if(expected&&fingerprint(expected)!==fingerprint(current))throw Error('The background changed. Read it again before saving.')
  const saved=await write(current.asset,checkedCalibration({...record,...(descriptors===undefined?{}:{metadata:descriptors})},current.asset))
  guard()
  return saved
}
// Export a new standalone HDR. Never mutate the stored original bytes,
// its hash, or the active project's attachment/settings.
export async function exportCalibratedHdr(ctx,{read=getAsset,calibration=readCalibration}={}){
  const project=ctx.s,stage=ctx.stage,origin=ctx.origin,current=readBackground(project),camera=fingerprint(project.camera)
  if(current.asset?.format!=='hdr')throw Error('Select a Radiance HDR panorama.')
  const saved=await calibration(current.asset)
  const raw=asBytes(await read(current.asset.id))
  if(ctx.s!==project||ctx.stage!==stage||ctx.origin!==origin||fingerprint(readBackground(ctx.s))!==fingerprint(current)||fingerprint(ctx.s.camera)!==camera)
    throw Error('The active scene changed. Retry export on the current project.')
  return {bytes:embedHdrScene(raw,current.asset,currentCalibration(ctx,saved?.metadata)),
    name:current.asset.name.replace(/(?:\.calibrated)?\.hdr$/i,'')+'.calibrated.hdr'}
}
export async function saveSceneToLibrary(ctx,name,{read=getAsset,calibration=readSceneDefaults}={}){
  const project=ctx.s,stage=ctx.stage,origin=ctx.origin,current=readBackground(project),camera=fingerprint(project.camera)
  if(current.asset?.format!=='hdr')throw Error('A self-contained calibrated scene requires a Radiance HDR file.')
  const title=name.trim().replace(/\.hdr$/i,'').trim()
  if(!title||title.length>120)throw Error('Choose a scene name of up to 120 characters.')
  const filename=title.replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g,'_').replace(/^\.+/,'').trim()
  if(!filename)throw Error('Choose a valid scene name.')
  const saved=await calibration(current.asset)
  const raw=asBytes(await read(current.asset.id))
  if(ctx.s!==project||ctx.stage!==stage||ctx.origin!==origin||fingerprint(readBackground(ctx.s))!==fingerprint(current)||fingerprint(ctx.s.camera)!==camera)
    throw Error('The active scene changed. Retry saving to the library.')
  const bytes=embedHdrScene(raw,current.asset,currentCalibration(ctx,{...saved?.metadata,title}))
  const {saveAsset}=await import('./storage.js')
  const asset=await saveAsset(bytes,filename+'.hdr',{format:'hdr',size:bytes.length,width:current.asset.width,height:current.asset.height})
  // The exact original RGBE pixels are copied without re-encoding. The
  // metadata payload is validated before the calibrated bytes are indexed.
  const embedded=embeddedCalibration(readEmbeddedHdrScene(bytes),asset)
  await tx('assets','readwrite',t=>t.put(embedded,embeddedPrefix+asset.id))
  await rememberBackground(asset)
  return {asset,bytes,sourceId:current.asset.id}
}
export async function restoreBackground(ctx){
  const asset=ctx.s.attachments[backgroundSlot]
  if(asset){
    await ctx.stage.background.prepare(asset,getAsset,{})
    await rememberBackground(asset)
  }
}

export async function setBackground(ctx,args,options={}){
  return sceneAction(args.useCalibration?'Reset/apply scene defaults':'Select/edit background',
    {mode:args.mode,sameAsset:ctx.s.attachments?.[backgroundSlot]?.id===args.id,
      lightingResolution:lightingResolution(ctx.s.look.environmentResolution)},
    trace=>applyBackground(ctx,args,options,trace))
}
async function applyBackground(ctx,args,{guard=()=>{},list=listBackgrounds,read=getAsset,calibration=readCalibration},trace){
  const {s,stage,origin}=ctx
  const before=fingerprint(readBackground(s)),beforeCamera=fingerprint(s.camera)
  const check=()=>{
    guard()
    if(ctx.loading||ctx.s!==s||ctx.stage!==stage||ctx.origin!==origin||
      fingerprint(readBackground(ctx.s))!==before||fingerprint(ctx.s.camera)!==beforeCamera)throw Error('The active scene changed. Retry on the current project.')
    if(ctx.motion?.active||ctx.view?.spin)throw Error('Stop motion and turntable before changing the background.')
  }
  check()
  const expected=args.expected?.mode==='panorama'?{...checkedBackground(args.expected,args.expected.asset,{stored:true}),asset:args.expected.asset}:args.expected
  if(expected!==undefined&&fingerprint(expected)!==before)
    throw Error('The background changed. Read it again before editing.')
  let asset,settings,fov
  if(args.mode==='image'||args.mode==='panorama'){
    // Only explicitly imported files, not arbitrary local paths or URLs.
    const current=s.attachments[backgroundSlot]
    asset=current?.id===args.id?current:(await traceSpan(trace,'Read scene library',list)).find(row=>row.id===args.id)
    if(!asset||backgroundKind(asset.format)!==args.mode)throw Error('Select a matching imported background from the library.')
    const saved=current?checkedBackground(s.look.sceneBackground,current,{stored:true}):null
    const recall=args.mode==='panorama'&&(saved?.id!==args.id||args.useCalibration===true)
    const record=recall?await traceSpan(trace,'Read scene defaults',()=>calibration(asset)):null
    if(args.useCalibration===true&&!record)throw Error('No saved calibration for this panorama.')
    fov=record?.fov
    settings=checkedBackground({...(record?.settings??(saved?.id===args.id?saved:{})),...args},asset)
    traceNote(trace,'Selected asset',{format:asset.format,width:asset.width,height:asset.height,encodedBytes:asset.size,projection:settings.projection,environmentEnabled:settings.lighting})
    await traceSpan(trace,'Prepare scene textures',()=>stage.background.prepare(asset,read,{trace}))
  }
  check()
  traceSpan(trace,'Editor commit',()=>ctx.edit(next=>{
    if(asset){next.attachments[backgroundSlot]=asset;next.look.sceneBackground=settings}
    else {delete next.attachments[backgroundSlot];delete next.look.sceneBackground}
    if(fov!==undefined)next.camera=patchOptics(next.camera,{fov},ctx.body?.native?.camera)
    if(args.mode==='solid')next.look.backdrop=args.color
    else if(!asset)delete next.look.backdrop
  },'commit',{panel:true}))
  const after=readBackground(ctx.s)
  if(after.mode!==args.mode||asset&&fingerprint(after)!==fingerprint({...settings,asset:checkedBackgroundAsset(asset)})||args.mode==='solid'&&after.color!==args.color)
    throw Error('The editor rejected the background change.')
  if(fov!==undefined){
    if(ctx.s.camera?.fov!==fov)throw Error('The editor rejected the camera field of view.')
    traceSpan(trace,'Apply camera field of view',()=>{stage.setOptics(ctx.s.camera);ctx.updateView?.()})
  }
  return after
}
