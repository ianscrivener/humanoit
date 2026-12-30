import {Vector3} from 'three'

// Fixed corners and bounded shifts keep individual segments in order.
export function checkContourArc(indices,arc){
  if(arc===undefined)return
  if(!Array.isArray(arc)||arc.length!==indices.length||arc[0]!==0||arc.at(-1)!==0)
    throw Error('Invalid facial contour samples')
  if(!arc.every(t=>Number.isFinite(t)&&Math.abs(t)<=.1))throw Error('Invalid facial contour fraction')
}

// Scan alignment, drawing, held-out review and eyelid fitting share the
// same ordered line samples evaluated on the current surface.
export function contourSamples({indices,arc},positions){
  checkContourArc(indices,arc)
  const samples=Array.from(indices,id=>{
    if(!Number.isInteger(id)||id<0||id*3+2>=positions.length)throw Error('Invalid facial contour landmark')
    return new Vector3().fromArray(positions,3*id)
  })
  if(arc){
    const other=new Vector3()
    for(let i=1;i<samples.length-1;i++){
      const t=arc[i]
      if(t)samples[i].lerp(other.fromArray(positions,3*indices[i+Math.sign(t)]),Math.abs(t))
    }
  }
  return samples
}
