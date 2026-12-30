import {createHash} from 'node:crypto'
import {strFromU8,strToU8,unzipSync,zipSync} from 'fflate'
import {textureSlots} from '../../../src/studio/overrides.js'
import {composeNormal,decodeNormal} from './normal.mjs'

export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex')
const asset=/^assets\/[a-f0-9]{64}$/
const library={'wardrobe.json':'wardrobeHash','faces.json':'faceLibraryHash','lips.json':'lipLibraryHash'}

// These weights address generated root indices. Even a change in the
// order of the same triangles can send a weight to a different follicle.
export function verifyGroomTarget(look,source,target){
  const photo=look?.faceGroomPhoto
  if(!photo?.beardSites&&!photo?.mustacheSites&&!photo?.lengths)return
  const binding=look.fiberRecipe?.topology??(photo.lengths?undefined:source)
  if(!target||!binding||binding!==target)
    throw Error('Facial hair sites belong to a different mesh. Convert the project before fitting density and strand lengths on each mesh.')
}

export function readBundle(bytes){
  if(bytes.length>256e6||bytes[0]!==80||bytes[1]!==75)throw Error('Choose a bundled .humanoit project under 256 MB.')
  const names=new Set()
  let total=0
  const files=unzipSync(bytes,{filter:({name,originalSize})=>{
    if(names.has(name)||!(asset.test(name)||Object.hasOwn(library,name)||['project.json','thumbnail.jpg'].includes(name)))
      throw Error('Unexpected or duplicated project entry.')
    names.add(name)
    total+=originalSize
    if(total>350e6||name==='project.json'&&originalSize>2.7e6)throw Error('Project exceeds the editor budget.')
    return true
  }})
  if(!files['project.json'])throw Error('Missing project document.')
  const doc=JSON.parse(strFromU8(files['project.json']))
  if(doc.version!==3||doc.engine!=='epic'||!doc.look||!doc.head||!doc.attachments)
    throw Error('Use a current Creator project with a fitted head.')
  for(const [name,key] of Object.entries(library))if(files[name]||doc[key]){
    if(!files[name]||sha256(files[name])!==doc[key])throw Error('Incomplete '+name+'.')
  }
  for(const [name,data] of Object.entries(files))if(asset.test(name)&&sha256(data)!==name.slice(7))
    throw Error('Damaged project asset.')
  for(const item of Object.values(doc.attachments))if(!files['assets/'+item?.id])throw Error('Missing attachment.')
  return {files,doc}
}

export function attachNormal(project,normal,bake,{strength,scatter}={}){
  if(!bake||bake.projectSha256!==sha256(project))throw Error('Rebake from this exact project.')
  if(bake.normalSha256!==sha256(normal))throw Error('Normal image does not match the bake report.')
  if(bake.format!=='Face 1001, OpenGL +Y, linear RGBA8, opaque, top row v=1')
    throw Error('Expected the Face 1001 linear OpenGL +Y bake convention.')
  if(!['original','petite-v1'].includes(bake.chart))throw Error('Missing or unsupported bake UV chart.')
  const detail=decodeNormal(normal)
  if(detail.size!==bake.size||!detail.active)throw Error('Missing detail or mismatched normal map size.')
  const {files,doc}=readBundle(project)
  const {look,attachments}=doc,old=attachments.mapFaceNormal
  if(look.shade!=='studio'||look.renderStyle==='anime'||look.creatorMaterials?.enabled&&!look.creatorMaterials.inherit)
    throw Error('Reopen the study with Realistic Full and inherited source materials.')
  const slots=textureSlots.filter(slot=>attachments[slot])
  if(slots.length&&look.textureOverrides!==true)
    throw Error('Enabling texture overrides would also enable inactive maps. Prepare an active baseline first.')
  const current=look.mapFaceStrength??100
  const blend=strength??current
  if(!(Number.isFinite(blend)&&blend>0&&blend<=100))throw Error('Set normal strength in (0,100].')
  if(scatter!==undefined){
    if(!(Number.isFinite(scatter)&&scatter>=0&&scatter<=100))throw Error('Set face scatter in [0,100].')
    look.mapFaceScatter=scatter
  }
  if(blend!==current&&slots.some(k=>k.startsWith('mapFace')))
    throw Error('Changing the shared face strength would affect existing maps. Re-bake at the desired amplitude.')
  for(const slot of slots)if((attachments[slot].chart??'original')!==bake.chart)
    throw Error('The original and residual maps must use the same UV chart.')
  if(old?.id===bake.normalSha256)throw Error('This residual map is already attached.')
  const base=old?decodeNormal(files['assets/'+old.id]):null
  const directX=look.textureDirectX===true
  // DirectX conversion and an equivalent PNG re-encode change the file
  // digest. Check effective RGB as well before combining two layers.
  if(base?.size===detail.size&&base.rgb.every((v,i)=>v===(directX&&i%3===1?255-detail.rgb[i]:detail.rgb[i])))
    throw Error('This residual map is already attached.')
  const image=base||directX?composeNormal(base,detail,directX):normal
  const id=sha256(image),size=detail.size
  const entry={id,width:size,height:size,name:'Fitted face normal.png'}
  // An untagged image is on the original 1001 chart. Native-only editors
  // use that distinction to migrate both UV rows and tangent directions.
  if(bake.chart==='petite-v1')entry.chart=bake.chart
  attachments.mapFaceNormal=entry
  look.textureOverrides=true
  look.mapFaceStrength=blend
  // Preserve the previous finish on a mapped face. For the first normal,
  // add the original procedural-minus-smooth normal over the scan detail.
  if(!base)look.mapFaceDetail=100
  if(old&&!Object.values(attachments).some(item=>item.id===old.id))delete files['assets/'+old.id]
  files['assets/'+id]=image
  files['project.json']=strToU8(JSON.stringify(doc))
  const bytes=zipSync(files,{level:1,mtime:new Date(2000,0,1)})
  const reopened=readBundle(bytes)
  if(reopened.doc.attachments.mapFaceNormal.id!==id||
     JSON.stringify(reopened.doc)!==JSON.stringify(doc))throw Error('Project readback changed the proposed state.')
  const report={sourceSha256:bake.projectSha256,candidateSha256:sha256(bytes),normalSha256:bake.normalSha256,
    assetSha256:id,rgbSha256:sha256(image===normal?detail.rgb:decodeNormal(image).rgb),
    combinedWith:old?.id??null,chart:bake.chart,size,activeTexels:detail.active,
    maxTiltDegrees:detail.maxTilt,strength:blend,detailOver:look.mapFaceDetail??0,scatter:look.mapFaceScatter??0,directX}
  return {bytes,report}
}
