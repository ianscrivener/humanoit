import {chunks} from '../rig/sparse.js'
import {validateSet} from './contract.mjs'

// Images are referenced by the SHA-256 of an attachment already carried by
// Humanoit. Never chase external glTF URIs or store the same 4K pixels twice.
function image({json,bin},index){
  const entry=json.images?.[index]
  const view=json.bufferViews?.[entry?.bufferView]
  if(!entry || entry.uri || !/^(image\/png|image\/jpeg|image\/webp)$/.test(entry.mimeType) ||
     !view || view.buffer!==0 || !Number.isInteger(view.byteLength) || view.byteLength<1 ||
     view.byteLength>23e6)throw Error('Expected an embedded PNG, JPEG or WebP accessory map.')
  const start=view.byteOffset??0
  if(!Number.isInteger(start)||start<0||start+view.byteLength>bin.length)throw Error('Incomplete accessory map.')
  const file=new Blob([bin.subarray(start,start+view.byteLength)],{type:entry.mimeType})
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onerror=()=>reject(Error('Could not read the embedded accessory map.'))
    reader.onload=()=>resolve(reader.result)
    reader.readAsDataURL(file)
  })
}
const cache=new WeakMap()
export async function resolvedAccessories(state,names,{textures=true}={}){
  const items=validateSet(state.accessories??[],state.attachments,names)
  const sources=new Map()
  return Promise.all(items.filter(item=>item.visible).map(async item=>{
    if(!textures)return {...item,parts:item.parts.map(part=>{
      const {map,normalMap,mapImage,normalImage,...material}=part.material
      const {colors,...geometry}=part
      // Match the ordinary geometry-only export: retain material tint and
      // intrinsic translucency, not image coverage or vertex colour.
      if(map||mapImage!=null||colors){
        material.opacity=1
        material.alphaTest=0
      }
      return {...geometry,material}
    })}
    const {slot,sha256}=item.source
    if(!slot)return item
    const file=state.attachments[slot]
    if(!cache.has(file))cache.set(file,new Map())
    const maps=cache.get(file)
    async function read(index){
      if(!maps.has(index)){
        if(!sources.has(sha256))sources.set(sha256,import('../app/storage.js').then(({getAsset})=>getAsset(sha256)).then(bytes=>chunks(new Uint8Array(bytes))))
        maps.set(index,sources.get(sha256).then(model=>image(model,index)).catch(err=>{maps.delete(index);throw err}))
      }
      return maps.get(index)
    }
    return {...item,parts:await Promise.all(item.parts.map(async part=>{
      const material={...part.material}
      if(material.mapImage!=null)material.map=await read(material.mapImage)
      if(material.normalImage!=null)material.normalMap=await read(material.normalImage)
      return {...part,material}
    }))}
  }))
}
export function accessoryFrame(body,m){
  return {names:body.jointNames,joints:m.joints,rotations:m.rotations,restRotations:m.restRotations,scales:m.scales}
}
export const visibleAccessories=s=>s?.accessories?.some(i=>i.visible)===true
export function requireFullRig(state){
  if(visibleAccessories(state))throw Error('Choose Animation rig GLB or posed GLB. Game, VRM and OBJ cannot preserve the accessory rig.')
}
