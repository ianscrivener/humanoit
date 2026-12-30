import {HEAD} from '../../head/archive.js'
import {validateDenseMask} from './dense-mask.js'
import {protectedPoints} from './parameters.js'

const allowed=new Set(['offsetsMm','weights','strokes','pins','start','featherMm','lips','maxDistanceMm','strength'])
export function readDenseOptions(options={}){
  if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>!allowed.has(k)))
    throw Error('Unknown dense fitting option')
  validateDenseMask(options)
  const {pins=[]}=options
  if(!Array.isArray(pins)||pins.length>HEAD||pins.some(i=>!Number.isInteger(i)||i<0||i>=HEAD))
    throw Error('Expected valid head vertex IDs for pins')
  const {offsetsMm,maxDistanceMm=4,strength=1}=options
  if(!(Number.isFinite(maxDistanceMm)&&maxDistanceMm>0&&maxDistanceMm<=8))throw Error('Dense distance must be above 0 and at most 8 mm')
  if(!(Number.isFinite(strength)&&strength>=0&&strength<=1))throw Error('Dense strength must be between 0 and 1')
  if(offsetsMm!==undefined){
    if(!Array.isArray(offsetsMm)&&!ArrayBuffer.isView(offsetsMm)||offsetsMm.length!==3*HEAD)
      throw Error('Supply one XYZ triple in millimetres per head vertex')
    for(let i=0;i<offsetsMm.length;i+=3){
      const x=offsetsMm[i],y=offsetsMm[i+1],z=offsetsMm[i+2]
      if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)||Math.hypot(x,y,z)>maxDistanceMm+1e-6)
        throw Error('Non-finite or out-of-range dense offset at vertex '+i/3)
    }
  }
  return {...options,maxDistanceMm,strength}
}

// Brush paint cannot remove a pin in the source document.
export function denseMaskOptions(rig,head,options={}){
  const pins=[...new Set([...protectedPoints(rig,head),...(options.pins??[])])]
  return {...options,pins}
}
