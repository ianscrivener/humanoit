import {createGarment} from './wardrobe.js'
import {draftShirt} from './dress-shirt.js'

// Library garments cut to the measurements of their wearer. The result is
// a normal sewn layer, open to pattern, fabric and region edits.
const poplin={shader:'woven',color:'#dde1e7',roughness:.85,weaveContrast:.035,weaveNormalStrength:.32,weaveTiling:18}
const cloth={weight:125,bend:34,warp:92,weft:88,shear:60,damping:43}
// A fused interlining keeps these parts crisp.
const crisp={physical:{weight:170,bend:100,warp:100,weft:100,shear:100}}
const presets={
  dressShirt:{
    baseCoverage:'top',draft:draftShirt,
    regions:{whole:{material:poplin,physical:cloth},
      ...Object.fromEntries(['collar','collarStand','cuffLeft','cuffRight','placket'].map(id=>[id,crisp]))}
  }
}

export function sewnPreset({id,name},wearer){
  if(!wearer?.body||!wearer.frame)throw Error('Load a character before adding this garment.')
  const {draft,regions,baseCoverage}=presets[id]
  return createGarment('custom',{name,preset:id,baseCoverage,regions,pattern:draft(wearer.body,wearer.frame)})
}
export const sewnRegions=item=>
  createGarment('custom',{id:item.id,pattern:item.pattern,regions:presets[item.preset].regions}).regions
