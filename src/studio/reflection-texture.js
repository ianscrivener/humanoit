import {DataTexture,RGBAFormat,HalfFloatType,LinearFilter,LinearSRGBColorSpace,CubeUVReflectionMapping,REVISION} from 'three'

// Three r181 CubeUV atlas layout. Include the Three revision and our filter
// version in the persistent cache identity; no cross-version assumptions.
export const reflectionKey=(id,sourceWidth,width)=>'pmrem-v1-three'+REVISION+':'+id+':'+sourceWidth+':'+width
export function reflectionDimensions(width){
  const cube=2**Math.floor(Math.log2(Math.max(64,width)/4))
  return {width:3*Math.max(cube,112),height:4*cube}
}
export function validReflection(entry,width){
  const size=reflectionDimensions(width)
  return entry?.width===size.width&&entry.height===size.height&&entry.data instanceof Uint16Array&&entry.data.length===size.width*size.height*4
}
export function reflectionTexture(entry,width){
  if(!validReflection(entry,width))throw Error('Invalid reflection map geometry.')
  const texture=new DataTexture(entry.data,entry.width,entry.height,RGBAFormat,HalfFloatType)
  texture.mapping=CubeUVReflectionMapping // already filtered; Three must not generate another PMREM
  texture.colorSpace=LinearSRGBColorSpace
  texture.minFilter=texture.magFilter=LinearFilter
  texture.generateMipmaps=false;texture.flipY=false;texture.needsUpdate=true
  return texture
}
