// The optional Creator face writer is the only consumer of these levels.
// Use the same calibration for fresh conversions and upgrades of private
// profiles, including ones that predate fitted supports or neighbor rings.
export async function fitStateNormals(body,input){
  if(!body.surfaceFit)return input
  if(body.scanProgram===1){
    const {rebuildNormals}=await import('./normal-rebuild.mjs')
    return rebuildNormals(body,input).record
  }
  let record=input
  if(record.version===undefined){
    const {fitNormalSupport}=await import('./normal-support.mjs')
    record=fitNormalSupport(body,record).record
  }
  if(!body.surfaceFlow)return record
  if(record.version===1){
    const {normalStencils}=await import('./normal-stencils.mjs')
    record=normalStencils(body,record).record
  }
  if(record.version!==2)throw Error('Unexpected source for lower-detail face normals.')
  return record
}
