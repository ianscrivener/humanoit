// Scene media is an optional project attachment, never an external URL.
export const backgroundSlot='sceneBackground'
export const backgroundLimit=576*1024*1024 // fits a worst-case 16K Radiance RGBE panorama
export const rasterBackgroundLimit=64*1024*1024
export const panoramaWidthLimit=16384
export const lightingResolutions=[1024,2048,4096,8192]
export const lightingResolution=value=>lightingResolutions.includes(value)?value:1024
export const backgroundFormats=['jpg','jpeg','png','hdr','exr']
export const backgroundId=/^[a-f0-9]{64}$/
export const backgroundDefaults={rotation:0,brightness:100,blur:0,lighting:false,lightingIntensity:100}
// v2 uses a half-gain slider: 100% represents 0.5× the original map.
export const lightingVersion=2
export const environmentIntensityLimit=300
export const environmentIntensityScale=.005
export const panoramaDefaults={projection:'infinite',cameraHeightMeters:1.55,radiusMeters:8,groundOffsetMeters:0,groundShadowStrength:25,placementXMeters:0,placementYMeters:0,pitch:0,roll:0}
export const panoramaRanges={cameraHeightMeters:[.2,3],radiusMeters:[4,100],groundOffsetMeters:[-1,1],groundShadowStrength:[0,100],placementXMeters:[-5,5],placementYMeters:[-5,5],pitch:[-90,90],roll:[-90,90]}
export function backgroundKind(format){return ['hdr','exr'].includes(format)?'panorama':'image'}
export const backgroundFileLimit=format=>backgroundKind(format)==='panorama'?backgroundLimit:rasterBackgroundLimit
export function backgroundDimensions(width,height,format,maxSize=panoramaWidthLimit){
  const panorama=backgroundKind(format)==='panorama'
  const limit=Math.min(maxSize,panorama?panoramaWidthLimit:8192)
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>limit||height>limit||
    width*height>(panorama?panoramaWidthLimit**2/2:4096*4096)||panorama&&width!==2*height)
    throw Error(panorama?'Use a 2:1 equirectangular HDR/EXR panorama at up to '+limit+' × '+Math.floor(limit/2)+' (limited by the renderer).':'Background image exceeds the supported dimensions.')
}
export function checkedBackgroundAsset(asset){
  if(!asset||typeof asset.id!=='string'||!backgroundId.test(asset.id)||typeof asset.name!=='string'||!asset.name||asset.name.length>144||
    !backgroundFormats.includes(asset.format)||!Number.isInteger(asset.size)||asset.size<1||asset.size>backgroundFileLimit(asset.format))
    throw Error('Invalid scene background attachment.')
  backgroundDimensions(asset.width,asset.height,asset.format)
  return {id:asset.id,name:asset.name,format:asset.format,size:asset.size,width:asset.width,height:asset.height}
}
export function checkedBackground(settings,asset,{stored=false}={}){
  if(!settings&&!asset)return null
  const file=checkedBackgroundAsset(asset)
  if(!settings||settings.id!==file.id||settings.mode!==backgroundKind(file.format))throw Error('Invalid scene background selection.')
  const result={id:file.id,mode:settings.mode,...backgroundDefaults}
  const panorama=settings.mode==='panorama'
  const legacy=panorama&&stored&&settings.lightingVersion===undefined
  if(settings.lightingVersion!==undefined&&(!panorama||settings.lightingVersion!==lightingVersion))
    throw Error('Invalid environment lighting version.')
  for(const [key,min,max] of [['rotation',-180,180],['brightness',0,200],['blur',0,100],['lightingIntensity',0,environmentIntensityLimit]]){
    let value=settings[key]??result[key]
    // Previously saved percentages were unscaled. Migrate exactly once.
    // Above 150% on the old scale, the new 300% maximum is the closest match.
    if(key==='lightingIntensity'&&legacy&&settings[key]!=null){
      if(!Number.isFinite(value)||value<0||value>200)throw Error('Invalid legacy environment intensity.')
      value=Math.min(environmentIntensityLimit,value*2)
    }
    if(!Number.isFinite(value)||value<min||value>max)throw Error('Invalid background '+key+'.')
    // Legacy blur values remain readable, but the blur effect is retired.
    result[key]=key==='blur'?0:value
  }
  if(settings.lighting!==undefined&&typeof settings.lighting!=='boolean')throw Error('Invalid environment lighting selection.')
  result.lighting=settings.lighting??false
  if(result.mode==='image'){
    if(result.rotation!==0||result.blur!==0||result.lighting||result.lightingIntensity!==100)
      throw Error('Rotation, blur and environment lighting require a panorama.')
  }
  if(result.mode==='panorama'){
    result.lightingVersion=lightingVersion
    result.projection=settings.projection??panoramaDefaults.projection
    if(!['infinite','grounded'].includes(result.projection))throw Error('Invalid panorama projection.')
    for(const [key,[min,max]] of Object.entries(panoramaRanges)){
      const value=settings[key]??panoramaDefaults[key]
      if(!Number.isFinite(value)||value<min||value>max)throw Error('Invalid background '+key+'.')
      result[key]=value
    }
  }else if(Object.keys(panoramaDefaults).some(key=>settings[key]!==undefined)){
    throw Error('Ground calibration requires a panorama.')
  }
  return result
}

// Portable scene descriptions are inert data; they never load a URL or alter a file.
export const metadataLimits={title:144,description:1024,author:144,license:256,source:512}
export function checkedSceneMetadata(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!Object.hasOwn(metadataLimits,k)&&k!=='tags'))
    throw Error('Invalid scene library metadata.')
  const result={}
  for(const [key,max] of Object.entries(metadataLimits)){
    if(!Object.hasOwn(raw,key))continue
    if(typeof raw[key]!=='string'||raw[key].length>max)throw Error('Invalid scene metadata '+key+'.')
    result[key]=raw[key]
  }
  if(Object.hasOwn(raw,'tags')){
    if(!Array.isArray(raw.tags)||raw.tags.length>24||raw.tags.some(t=>typeof t!=='string'||!t.length||t.length>48))
      throw Error('Invalid scene metadata tags.')
    result.tags=[...raw.tags]
  }
  return result
}

// Versioned sidecar; the SHA-256 binds calibration to exact, unmodified media bytes.
export function checkedCalibration(record,asset){
  const added=['placementXMeters','placementYMeters','pitch','roll']
  if(!asset||!record||![1,2,3].includes(record.version)||record.id!==asset.id||
    Object.keys(record).some(key=>!['version','id','settings',...(record.version===3?['metadata','fov']:[])].includes(key))||
    !record.settings||record.settings.mode!=='panorama'||
    Object.keys(record.settings).some(key=>!['id','mode','lightingVersion',...Object.keys(backgroundDefaults),...Object.keys(panoramaDefaults)].includes(key))||
    (record.version===1?record.settings.lightingVersion!==undefined:record.settings.lightingVersion!==lightingVersion))
    throw Error('Calibration must be version 1, 2 or 3 and match the selected panorama.')
  if(Object.keys({...backgroundDefaults,...panoramaDefaults}).filter(key=>record.version===3||!added.includes(key))
    .some(key=>!Object.hasOwn(record.settings,key)||record.settings[key]==null))
    throw Error('Calibration is missing settings.')
  if(record.fov!==undefined&&(!Number.isFinite(record.fov)||record.fov<1||record.fov>170))throw Error('Invalid calibration field of view.')
  return {version:3,id:asset.id,settings:checkedBackground(record.settings,asset,{stored:record.version===1}),
    ...(record.fov===undefined?{}:{fov:record.fov}),
    ...(record.metadata===undefined?{}:{metadata:checkedSceneMetadata(record.metadata)})}
}
export function readBackground(state){
  const {look,attachments}=state
  const settings=checkedBackground(look.sceneBackground,attachments?.[backgroundSlot],{stored:true})
  return settings?{...settings,asset:checkedBackgroundAsset(attachments[backgroundSlot])}:
    /^#[a-f0-9]{6}$/i.test(look.backdrop??'')?{mode:'solid',color:look.backdrop}:{mode:'preset'}
}
