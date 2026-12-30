// Materials for a GLB without images. The mesh, UVs, skin and shape keys
// stay as they are. Names, tints and other values that need no image stay too.

// The image alone draws the outline of a lash or hair card. Without it the
// card is an opaque flake, so callers leave these meshes out.
export function imageCard(material){
  return [].concat(material).every(m=>(m.transparent||m.alphaTest>0)&&!!(m.map||m.alphaMap))
}

function plain(source){
  const out=source.clone()
  // These factors scale an image. On its own a factor of one would turn the
  // whole part into bare metal, glass or a lamp.
  if(source.metalnessMap)out.metalness=0
  if(source.transmissionMap)out.transmission=0
  if(source.emissiveMap)out.emissive.set(0)
  // Anisotropic highlights follow the tangents removed below.
  if(source.anisotropy)out.anisotropy=0
  // Coverage from an image or from vertex alpha is gone. A lens keeps the
  // opacity and transmission of its own material.
  if(!source.transparent||source.map||source.alphaMap||source.vertexColors){
    out.transparent=false
    out.opacity=1
    out.alphaTest=0
  }
  for(const [key,value] of Object.entries(out))if(value?.isTexture)out[key]=null
  out.vertexColors=false
  return out
}

// Run on the export copy only. Returns the new materials for disposal.
export function removeTextures(root){
  const materials=new Map()
  const replace=source=>{
    if(!materials.has(source))materials.set(source,plain(source))
    return materials.get(source)
  }
  root.traverse(mesh=>{
    if(!mesh.isMesh)return
    mesh.material=Array.isArray(mesh.material)?mesh.material.map(replace):replace(mesh.material)
    // Viewers multiply COLOR_0 into the material, and only a normal map
    // reads the tangents.
    mesh.geometry.deleteAttribute('color')
    mesh.geometry.deleteAttribute('tangent')
  })
  return [...materials.values()]
}
