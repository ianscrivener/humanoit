// Fit the runtime constraints from the student's neutral geometry. Legacy
// arrays serve only as a private compatibility check during conversion.
import {fitHelpers} from '../../src/character/helper-fit.js'

export function installHelperFit({body,assets}){
  const spec=JSON.parse(assets.get('model.json')),shape=spec.body
  if(shape.helperFit||!Array.isArray(shape.surface)||!Array.isArray(shape.dependent))
    throw Error('Expected legacy body helper rows')
  const descriptor={version:1,surfaceCount:shape.surface.length,dependentCount:shape.dependent.length}
  const {surface,dependent}=fitHelpers({...body,surface:undefined,dependent:undefined},descriptor)
  const points=new Map(shape.surface.map(([v,j])=>[j,v])),drivers=new Map(shape.dependent)
  if(surface.some(([anchor,j])=>points.get(j)!==anchor[0]))throw Error('Surface helper moved to a different patch')
  for(const [i,terms] of dependent){
    const old=drivers.get(i)
    if(!old||old.length>terms.length||old.some(([id,w],k)=>id!==terms[k][0]||Math.abs(w-terms[k][1])>.0001))
      throw Error('Unexpected body helper driver')
  }
  delete shape.surface
  delete shape.dependent
  shape.helperFit=descriptor
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return descriptor
}
