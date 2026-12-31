import {surfaceFamily} from '../clothing/definitions.js'
import {editRegion} from '../clothing/wardrobe.js'
import {checkWardrobeSize} from '../clothing/wardrobe-size.js'
import {shaderOptions,materialFields,stockingFoldSlot,isTextile} from '../clothing/shader-settings.js'
import {nightDesigns} from '../clothing/night.js'
import {surfaceProfile} from '../clothing/night-surface.js'
import {textileMaps} from '../clothing/project-textile.js'
import {CommandError} from './errors.js'
import {collect,discardUpload,ready} from './garment-import.js'
import {decodeMap,GarmentFileError} from '../clothing/garment-file.js'
import {versionOf} from './outfit.js'

const shaders=shaderOptions.map(([id])=>id)
const tiling={weaveNormalMap:'weaveTiling',detailNormal:'detailTiling',detailOcclusion:'detailTiling',
  emissionMap:'emissionTiling',rimNoise:'rimNoiseTiling'}
const textures=m=>materialFields(m.shader,m.knitVersion).filter(field=>field.type==='texture')

function target(ctx,{id,region}){
  if(ctx.s.engine!=='epic')throw new CommandError('Choose a MetaHuman character to inspect the outfit.')
  const item=ctx.s.wardrobe?.items.find(i=>i.id===id)
  if(!item||region&&!Object.hasOwn(item.regions,region))
    throw new CommandError('Choose a worn layer and region from humanoit_list_outfit.')
  if(surfaceFamily(item)==='jewelry')throw new CommandError('This accessory uses a fixed metal finish.')
  return item
}

// The visible instance owns the bindings. Hidden layers and whole-layer
// settings without their own draw group do not prove that an image loaded.
function inspect(ctx,item,selected,renderer){
  const group=ctx.clothing?.instances?.().find(r=>r.item.id===item.id)?.instance.group
  const live=new Map()
  if(item.visible&&ctx.s.look.clothing!==false&&group){
    group.traverseVisible(obj=>{
      if(!obj.isMesh)return
      for(const material of [].concat(obj.material)){
        if(!material?.visible)continue
        const u=renderer.garmentUniforms(material)
        if(u)live.set(material.name,{material,u})
      }
    })
  }
  const regions=[]
  for(const [region,{fabric,material:m}] of Object.entries(item.regions)){
    if(selected&&region!==selected)continue
    const {material,u}=live.get(region)??{}
    const liveShader=shaders[u?.g_kind.value],diagnostic=u&&!!u.g_diagnostic.value
    const {shader,mapScale,rotation,yarnPitch:yarnPitchMm}=m
    const panelGrain=item.pattern?.panels.find(p=>p.id===region)?.grain
    const profile=surfaceProfile(item.type,region,nightDesigns[item.type])
    function slot(key){
      const swatch=key==='swatch'
      const optional=swatch||key==='wrinkleMap'&&stockingFoldSlot(item.type,region,shader)||
        key==='weaveNormalMap'&&item.type==='stocking'&&region!=='band'&&shader==='hosiery'
      const binding=u&&renderer.garmentMapStatus(material,key,m[key]||undefined)
      const source=m[key]?'project':optional?'package':'none'
      const colorSpace=key==='colorMap'||key==='emissionMap'?'sRGB':'linear'
      let status
      if(source==='none')status='empty'
      else if(!u)status='unobserved'
      else if(diagnostic||shader!==liveShader||swatch&&profile.fabric!==shader)status='inactive'
      else if(!binding.configured)status=source==='package'?'fallback':'inactive'
      else if(binding.matches===false||binding.project!==(source==='project'))status='inactive'
      else if(binding.failed)status='failed'
      else status=binding.ready?'active':'loading'
      const entry={key,editable:!swatch,source,status,colorSpace,width:binding?.width,height:binding?.height}
      if(swatch){
        entry.repeatMm=1000*profile.params[0]
        if(status==='active'){
          entry.channels=['occlusion']
          if(!u.g_normalMapSet.value&&!u.g_weaveNormalMapSet.value)entry.channels.push('normal')
          if(!u.g_roughnessMapSet.value)entry.channels.push('roughness')
        }
      }else if(source!=='package'||key!=='wrinkleMap'){
        // Built-in folds use anatomical charts, so only tiled maps get a repeat.
        entry.scaleControl=tiling[key]??'mapScale'
        entry.repeatMm=1000/m[entry.scaleControl]
        if(source==='package'&&key==='weaveNormalMap'){
          entry.repeatVMm=entry.repeatMm/.72
          entry.repeatMm/=1.04
        }
      }
      return entry
    }
    const maps=textures(m).map(({key})=>slot(key))
    if(profile)maps.push(slot('swatch'))
    // Generated profile grain has its own tile and pitch. Project overrides
    // suppress individual channels without changing the underlying profile.
    if(isTextile(shader)){
      const tile=u?.g_textile?.value
      const status=!u?'unobserved':diagnostic||shader!==liveShader?'inactive':tile?'active':'fallback'
      const channels=[]
      if(status==='active'){
        if(!u.g_normalMapSet.value&&!u.g_weaveNormalMapSet.value)channels.push('normal')
        if(!u.g_colorMapSet.value)channels.push('color')
        if(!u.g_roughnessMapSet.value)channels.push('roughness')
      }
      maps.push({key:'textile',editable:false,source:'procedural',status,colorSpace:'linear',
        channels,repeatMm:yarnPitchMm*(shader==='brushedKnit'?12:32),width:tile?.image.width,height:tile?.image.height})
    }
    regions.push({region,fabric,shader,liveShader,diagnostic,mapScale,repeatMm:1000/mapScale,rotation,yarnPitchMm,panelGrain,maps})
  }
  return {version:versionOf(ctx),id:item.id,shaders,regions}
}

function commit(ctx,item,{region},updates){
  // Stage just the optical fields. Keep authored drapes, cut data and live
  // layer identities intact, including on a rejected wardrobe size check.
  const {s}=ctx,regions={}
  for(const [key,r] of Object.entries(item.regions)){
    if(region==='whole'||region===key)regions[key]={...r,material:{...r.material}}
  }
  const staged={...item,regions:{...item.regions,...regions}}
  for(const [key,value] of Object.entries(updates))editRegion(staged,region,'material',key,value)
  const items=s.wardrobe.items.map(i=>i===item?staged:i)
  try{checkWardrobeSize({...s.wardrobe,items})}
  catch{throw new CommandError('Reduce garment textures or layers to fit the wardrobe budget.')}
  ctx.edit(()=>{
    for(const [key,r] of Object.entries(regions))item.regions[key].material=r.material
  },'commit',{panel:true})
  if(ctx.s!==s||!s.wardrobe.items.includes(item)||item.regions[region].material!==regions[region].material)
    throw new CommandError('The editor rejected the garment map edit.')
  const keys=Object.keys(updates).filter(key=>key!=='mapScale')
  const material=regions[region].material
  return {version:versionOf(ctx),id:item.id,region,keys,repeatMm:1000/material[tiling[keys[0]]??'mapScale']}
}

export async function run(ctx,name,args,{guard,signal,transfer=ctx}){
  if(name==='humanoit_inspect_garment_material'){
    const renderer=ctx.clothing?.instances&&await import('../clothing/shader.js')
    guard()
    return inspect(ctx,target(ctx,args),args.region,renderer)
  }
  const {s,origin}=ctx,{version,region,key}=args
  try{
    ready(ctx,version)
    const item=target(ctx,args)
    if(name==='humanoit_create_garment_maps'){
      discardUpload(transfer)
      const affected=region==='whole'?Object.values(item.regions):[item.regions[region]]
      if(!args.replace&&affected.some(r=>args.keys.some(k=>r.material[k])))
        throw new CommandError('A requested channel has a project map. Choose other keys or set replace:true.')
      return commit(ctx,item,args,{...textileMaps(args.weave,args.keys),mapScale:1000/args.repeatMm})
    }
    if(!textures(item.regions[region].material).some(f=>f.key===key))
      throw new CommandError('Choose an editable map key from humanoit_inspect_garment_material.')
    if(args.clear){
      discardUpload(transfer)
      return commit(ctx,item,args,{[key]:''})
    }
    const upload=collect(transfer,ctx,args,key)
    if(upload.nextOffset)return upload
    const {uri}=await decodeMap(upload.encoded,undefined,{maxSide:512,maxEncoded:1_500_000,resize:false})
    guard()
    if(ctx.s!==s||ctx.origin!==origin)throw new CommandError('The project changed during garment map import.')
    ready(ctx,version)
    return commit(ctx,target(ctx,args),args,{[key]:uri})
  }catch(error){
    discardUpload(transfer)
    signal.throwIfAborted()
    if(error instanceof CommandError)throw error
    if(error instanceof GarmentFileError)throw new CommandError(error.message)
    throw new CommandError('Could not set garment maps. Check the layer and image data and start again at offset 0.')
  }
}
