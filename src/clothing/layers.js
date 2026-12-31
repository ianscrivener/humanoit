import {surfaceFamily} from './definitions.js'
import {createCouture} from './couture.js'
import {createTailored} from './tailored.js'
import {createFitted} from './fitted.js'
import {createJewelry} from './jewelry.js'
import {createLoose} from './loose.js'
export {underLayer} from './definitions.js'

// Live editing and the Dynamic worker use the same layer constructors.
export function createLayer(body,item,frame,layer,identity,refresh,prepared,backgroundFit=false){
  switch(surfaceFamily(item)){
    case 'jewelry':return createJewelry(body,identity)
    case 'couture':return createCouture(body,item,identity,refresh)
    case 'loose':return createLoose(body,item,frame,{refresh,layer,identity})
    case 'tailored':return createTailored(body,item,{refresh,identity,prepared,backgroundFit})
    case 'fitted':return createFitted(body,item,{refresh})
    default:throw Error('Unknown garment surface.')
  }
}
