import {lipField} from '../../../src/portrait/vermilion.js'
import {headParts} from '../../../src/precision/solve/head-parts.js'

// Keep the original triangle IDs. Non-head triangles and protected cavities
// still occlude the skin, but never receive pigment samples.
export function meshFromFrame(body,frame){
  if(body.engine!=='epic'||!body.head||!frame?.positions)throw Error('Load a fitted Creator head.')
  const {anchor,triangles:index}=body,{outer,regions:names,hidden}=headParts(body,body.head)
  const regions=new Array(index.length/3).fill(null)
  // headParts preserves source order when splitting the surface.
  let j=0
  for(let i=0;i<index.length&&j<outer.length;i+=3){
    if(index[i]!==outer[j]||index[i+1]!==outer[j+1]||index[i+2]!==outer[j+2])continue
    if(!hidden[j/3])regions[i/3]=names[j/3]
    j+=3
  }
  if(j!==outer.length||frame.positions.length!==anchor.length)
    throw Error('The review frame does not match the Creator template.')
  return {positions:frame.positions,index,anchor,regions,lip:lipField(body).array}
}
