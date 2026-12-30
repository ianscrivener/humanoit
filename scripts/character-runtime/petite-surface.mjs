// Counts in the Petite point format, first head then body. Each region
// contains corner samples, edge samples and polygon centers in that order.
export const petiteBlocks=Object.freeze([5999,12024,6026,7576,15181,7606])

// In the first isolated profile only, the exported indices preceded all
// calibration arrays. Drop that entire prefix without decoding any indices.
// Network parameter offsets refer to separate student files and stay intact.
export function removeSurfacePrefix(spec,bytes){
  const {geometry,body,face,pose,skinning,athletic,definition}=spec
  const [type,start,count]=geometry.triangles
  const size=count*4
  if(type!=='u4'||start!==0||!Number.isSafeInteger(count)||count<=0||count%6||
     size!==geometry.bind[1]||size>=bytes.length)throw Error('Invalid legacy surface prefix')
  const spans=[geometry.bind,geometry.bindJoints,geometry.identity,body.unfitMesh,body.unfitJoints,
    ...face.patches.flatMap(p=>[p.points,p.gain]),pose.starts,pose.inputs,skinning.starts,skinning.inputs]
  if(athletic)spans.push(athletic.raw,athletic.v,athletic.j)
  if(definition)spans.push(definition)
  for(const span of spans){
    if(!Array.isArray(span)||!Number.isSafeInteger(span[1])||span[1]<size||span[1]>bytes.length)
      throw Error('Invalid legacy calibration offset')
  }
  for(const span of spans)span[1]-=size
  delete geometry.triangles
  geometry.blocks=petiteBlocks
  return Buffer.from(bytes.subarray(size))
}
