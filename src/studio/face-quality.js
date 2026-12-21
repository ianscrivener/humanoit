import {currentQuality,qualitySet} from './quality.js'
import {fidelityDefaults} from '../portrait/fidelity-settings.js'
import {fiberLOD} from '../portrait/fiber-light.js'

// Select the project's existing profile, including any artist adjustments.
// Output size here governs the separate root map, not the GLB color atlas.
export const faceTiers=[
  {label:'Fidelity',profile:0,fiberQuality:'high',fiberOutput:'both',fiberRootSize:2048},
  {label:'Balanced',profile:1,fiberQuality:'auto',fiberOutput:'strands',fiberRootSize:1024},
  {label:'Portable',profile:2,fiberQuality:'low',fiberOutput:'hybrid',fiberRootSize:512}
]

export function faceTier(look){
  if(!look.faceFidelity||!currentQuality(look.quality))return
  return faceTiers.find(t=>look.quality.selected===t.profile&&
    ['fiberQuality','fiberOutput','fiberRootSize'].every(key=>t[key]===(look[key]??fidelityDefaults[key])))
}

export function applyFaceTier(look,tier,profiles=look.quality??qualitySet()){
  const {profile,fiberQuality,fiberOutput,fiberRootSize}=tier
  const quality=structuredClone(profiles)
  quality.selected=profile
  delete quality.studio
  Object.assign(look,{quality,fiberQuality,fiberOutput,fiberRootSize})
}

// Count visible mesh buffers before frustum culling and shader fades. Do not
// use renderer.info.render here: its last pass may be a full-screen triangle.
function triangles(mesh){
  const {index,attributes,drawRange}=mesh.geometry
  const available=(index?.count??attributes.position.count)-drawRange.start
  return Math.floor(Math.max(0,Math.min(available,drawRange.count))/3)*(mesh.isInstancedMesh?mesh.count:1)
}

export function faceGeometry(figure){
  const layers=new Map()
  if(figure.portrait)figure.portrait.group.traverseVisible(mesh=>{
    const name=mesh.userData.fiberLayer
    if(!name||!mesh.isMesh||mesh.material.visible===false)return
    const data=mesh.userData.faceFibers
    const entry=layers.get(name)??{name,triangles:0,roots:0,shaved:0,fade:0}
    entry.triangles+=triangles(mesh)
    entry.roots+=data?.roots?.length??0
    entry.shaved+=data?.shavedRoots?.length??0
    entry.fade=Math.max(entry.fade,fiberLOD(mesh))
    layers.set(name,entry)
  })
  return {surface:triangles(figure.mesh),layers:[...layers.values()]}
}

const textureLabels={
  dermis:'Dermis',skinMicro:'Micro detail',skinSampleMap:'Skin sample',lipSurface:'Lip texture',
  customAlbedo:'Color atlas',customRelief:'Relief atlas',customLayers:'Layer atlas',
  bodyDetailMap:'Body detail'
}

export function boundSkinMaps(uniforms){
  const maps=[]
  for(const [key,{value}] of Object.entries(uniforms)){
    if(!value?.isTexture||!value.image||key==='skinDiffusion')continue
    if(key==='skinSampleMap'&&!uniforms.skinSample?.value.x)continue
    const {width,height,depth}=value.image
    if(!width||!height||width*height===1)continue
    maps.push([textureLabels[key]||value.name||key,width+' × '+height+(depth>1?' × '+depth:'')])
  }
  return maps
}
