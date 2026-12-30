import {topology} from '../math/mesh.js'

const V=54412,B=342
export function packModel(b){
  if(b?.engine!=='epic'||b.vertexCount!==V||b.jointNames.length!==B||b.rawNames.length!==429||
     b.globalCount!==15||b.shapeCount!==379||b.triangles.length!==326460)
    throw Error('Template fitting requires the matching 5.9 body archive.')
  // Copy only the rig fields used by this worker. Typed array views into
  // a character archive must never transfer their shared backing store.
  const model={vertexCount:V,jointNames:b.jointNames,rawNames:b.rawNames,surface:b.surface,dependent:b.dependent}
  for(const name of ['base','globalBasis','basisOffsets','basisIds','basis','offsets','jointIds','weights',
    'jointBase','jointBasis','jointRotation','parents','triangles'])model[name]=b[name].slice()
  // The scan normals and template seam extension must use the same
  // triangulation, even if the import chart has cached neighborhoods.
  model.topology=b.surfaceFlow===2?topology(V,model.triangles):
    {offsets:b.topology.offsets.slice(),neighbors:b.topology.neighbors.slice()}
  if(b.scanProgram===1)model.scanProgram=1
  if(b.segmentDrivers)model.segmentDrivers={...b.segmentDrivers}
  return model
}
