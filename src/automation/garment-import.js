import {byteArray,GarmentFileError,readGarmentFile} from '../clothing/garment-file.js'
import {RigidClothingError,SkinRecordError} from '../clothing/project-geometry.js'
import {addGarment,createWardrobe} from '../clothing/wardrobe.js'
import {checkWardrobeSize} from '../clothing/wardrobe-size.js'
import {garmentSlot} from '../clothing/definitions.js'
import {readZmod} from '../clothing/wardrobe-zmod.js'
import {applyZfab} from '../clothing/wardrobe-zfab.js'
import {CommandError} from './errors.js'
import {maxBytes} from './garment-import-protocol.js'
import {versionOf} from './outfit.js'
import {checkPattern} from './pattern.js'

// One partial upload per editor grant. Only the final chunk can change the
// project. Keep byte buffers outside the undo history and never read paths.
const transfers=new WeakMap()
export function discardUpload(transfer){transfers.delete(transfer)}
export function collect(transfer,{s,origin},{version,format,id,region,chunk},mapKey){
  const {offset,data,final}=chunk
  const key=JSON.stringify([version,format,id,region,mapKey])
  const upload=offset?transfers.get(transfer):{key,s,origin,parts:[],offset:0}
  transfers.delete(transfer)
  if(upload?.key!==key||upload.s!==s||upload.origin!==origin||upload.offset!==offset)
    throw new CommandError('Garment upload changed or interrupted. Start again at offset 0.')
  upload.offset+=data.length
  if(mapKey&&upload.offset>1_500_000)throw new CommandError('Use a map up to 1.5 million encoded characters.')
  if(upload.offset>Math.ceil(maxBytes/3)*4||upload.parts.length>=8192)
    throw new CommandError('Use a garment file up to 32 MB and no more than 8192 chunks.')
  if(!final&&data.endsWith('='))throw new CommandError('Only the final chunk can contain base64 padding.')
  upload.parts.push(data)
  if(!final){
    transfers.set(transfer,upload)
    return {version,nextOffset:upload.offset}
  }
  if(upload.offset%4)throw new CommandError('Incomplete garment upload. Supply the full base64 file.')
  const encoded=upload.parts.join('')
  if(mapKey)return {encoded}
  const binary=atob(encoded)
  if(binary.length>maxBytes)throw new CommandError('Choose a garment file up to 32 MB.')
  return byteArray(binary)
}

export function ready(ctx,version){
  if(ctx.s.engine!=='epic')throw new CommandError('Choose a MetaHuman character to edit the outfit.')
  if(versionOf(ctx)!==version)throw new CommandError('Outfit changed. Read humanoit_list_outfit again.')
  if(ctx.motion?.active||ctx.motion?.dynamic||ctx.motion?.baking||ctx.clothing?.pattern)
    throw new CommandError('Stop motion and exit Pattern before editing the outfit.')
}

// Stage on a detached layer, retaining all other wardrobe items. Validate the
// entire texture table before a single undoable edit, as for a manual import.
async function prepare(s,bytes,{format,id,region='whole'},signal){
  const wardrobe=s.wardrobe?{...s.wardrobe,items:[...s.wardrobe.items]}:createWardrobe()
  const {items}=wardrobe
  if(format==='zfab'){
    const index=items.findIndex(item=>item.id===id)
    const target=items[index]
    if(!target?.pattern||!Object.hasOwn(target.regions,region))
      throw new CommandError('Choose a sewn layer and region from humanoit_list_outfit.')
    const copy=items[index]=structuredClone(target)
    applyZfab(copy,region,bytes)
    return {wardrobe,receipt:{id,region}}
  }
  if(items.length>=32)throw new CommandError('The outfit already has 32 layers.')
  const receipt={}
  const item=format==='zmod'?readZmod(bytes,({omittedJoins,skippedParts})=>{
    Object.assign(receipt,{omittedJoins,skippedParts})
  }):await readGarmentFile(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)),
    {signal,maxMaps:64,maxPixels:32e6})
  checkPattern(item)
  // addGarment can hide previous footwear. Detach those layer headers
  // first so a rejected import cannot change their visibility.
  if(garmentSlot(item.type)==='feet'){
    for(const [i,other] of items.entries())
      if(garmentSlot(other.type)==='feet')items[i]={...other,visible:false}
  }
  const added=addGarment(wardrobe,item.type,{...item,id:crypto.randomUUID(),visible:true})
  return {wardrobe,receipt:{...receipt,added:added.id},added}
}

export async function run(ctx,name,args,{signal,guard,transfer=ctx}){
  const {s,origin}=ctx
  try{
    ready(ctx,args.version)
    const bytes=collect(transfer,ctx,args)
    if(!(bytes instanceof Uint8Array))return bytes
    const {wardrobe,added,receipt}=await prepare(s,bytes,args,signal)
    guard()
    if(ctx.s!==s||ctx.origin!==origin)throw new CommandError('The project changed during garment import.')
    ready(ctx,args.version)
    try{checkWardrobeSize(wardrobe)}
    catch{throw new CommandError('Reduce garment textures or layers to fit the wardrobe budget.')}
    ctx.edit(state=>{
      state.wardrobe=wardrobe
      if(!added)return
      state.look.clothing=true
      state.look.shade='studio'
      if(added.type==='stocking')state.look.stockings=0
      if(['skirt','dress'].includes(added.type))state.look.skirt=false
      if(ctx.tab==='Clothing')ctx.clothing.showOutfit()
    },'commit',{panel:true})
    if(ctx.s!==s||s.wardrobe!==wardrobe)throw new CommandError('The editor rejected the garment import.')
    return {version:versionOf(ctx),...receipt}
  }catch(error){
    transfers.delete(transfer)
    signal.throwIfAborted()
    if(error instanceof CommandError)throw error
    if(error instanceof RigidClothingError||error instanceof SkinRecordError||error instanceof GarmentFileError)throw new CommandError(error.message)
    throw new CommandError('Invalid or unsupported .'+args.format+' file. Check the data and upload again from offset 0.')
  }
}
