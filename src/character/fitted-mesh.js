import {applyLayout} from './surface.js'
import {surfaceFlow} from './surface-flow.js'
import {readArray} from './arrays.js'

export function fittedMaterials(layoutBytes,lining){
  return {layoutBytes,nativeOnly:true,liningFaces:readArray(lining,['u4',0,lining.byteLength/4])}
}

// The packed atlas addresses subdivision corners. Resolve the seams first,
// then select one welded surface for the editor and every fitting worker.
// Leave the input available for importing a project in its original chart.
export function fittedMesh(body){
  const {surfaceFlow:version,triangles,baseIndex,layoutBytes,liningFaces}=body
  if(version!==2||!layoutBytes||!(liningFaces instanceof Uint32Array))
    throw Error('Missing fitted mesh chart or lining')
  const chart={indices:triangles,baseIndex,nativeOnly:true,liningFaces}
  applyLayout(chart,layoutBytes)
  return Object.assign(chart,surfaceFlow({...body,...chart}))
}
