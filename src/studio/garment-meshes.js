import {garmentSlot} from '../clothing/definitions.js'

// Flexible, paired shoes are authored directly in the grounded wearer's
// frame (mm). Only a layer confined to the foot/ankle zone and extending
// below the bare foot can be a sole. Check the whole rest layer, not the
// current pose, a single trim mesh, or a user-supplied name.
const soleCache=new WeakMap()
function hasSole({parts}){
  let below=false
  for(const {positions} of parts){
    for(let i=1;i<positions.length;i+=3){
      const y=positions[i]
      if(y>250||y< -150)return false
      if(y<0)below=true
    }
  }
  return below
}
function flexibleSole(item){
  if(item?.type!=='projectGarment')return false
  const {geometry}=item
  if(!geometry)return item.sole===true
  if(!soleCache.has(geometry))soleCache.set(geometry,hasSole(geometry))
  return soleCache.get(geometry)
}

export function garmentInfo(item){
  const {id,type,name}=item
  return {id,type,name,...(flexibleSole(item)&&{sole:true})}
}

function matches(item,slot){
  return garmentSlot(item?.type)===slot||slot==='feet'&&flexibleSole(item)
}

// A live layer is a child of the figure. In decoded playback a single
// group contains all the meshes, identified by their original garment ID.
export function garmentMeshes(group,preview,slot){
  const meshes=[]
  for(const layer of group.children){
    if(!layer.visible)continue
    if(layer===preview?.group){
      for(const mesh of layer.children){
        if(!mesh.visible)continue
        const item=preview.items.find(i=>i.id===mesh.userData.previewGarmentId)
        if(matches(item,slot))meshes.push(mesh)
      }
    }else if(matches(layer.userData.ultrahumanGarment,slot)){
      for(const mesh of layer.children)if(mesh.visible&&mesh.isMesh)meshes.push(mesh)
    }
  }
  return meshes
}
