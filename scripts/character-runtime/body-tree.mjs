import {readArray} from '../../src/character/arrays.js'
import {buildBodyParents,buildBodyTree} from '../../src/character/body-tree.js'

const types={offsets:'u4',jointIds:'u2',weights:'f4',parents:'i2',jointRotation:'f8'}
const bytes=view=>Buffer.from(view.buffer,view.byteOffset,view.byteLength)

// Only convert a previously fitted body whose full hierarchy can be
// reconstructed without an override. Keep every other byte verbatim.
export function installBodyTree({body,assets}){
  const spec=JSON.parse(assets.get('model.json')),shape=spec.body
  const input=assets.get('body.student')
  if(!shape||Object.hasOwn(shape,'bodyTree')||shape.bodySupport!==1||shape.bodyFrames?.version!==1||
     !Number.isSafeInteger(shape.layerBytes)||shape.layerBytes<=0||shape.layerBytes%4||
     !(input instanceof Uint8Array)||!shape.parameters||
     Object.keys(shape.parameters).length!==Object.keys(types).length||
     !Array.isArray(shape.jointNames)||shape.jointNames.length!==body.jointNames.length||
     shape.jointNames.some((name,i)=>name!==body.jointNames[i])||shape.vertexCount!==body.vertexCount)
    throw Error('Expected a fitted body with stored parents')

  const generated=buildBodyParents(shape.jointNames)
  const source=bytes(input),fields=shape.parameters
  let cursor=shape.layerBytes
  for(const [key,type] of Object.entries(types)){
    const span=fields[key]
    if(span?.[0]!==type||span[1]!==cursor)throw Error('Unexpected body layout for '+key)
    const packed=readArray(source,span),current=body[key]
    if(!(current instanceof packed.constructor)||!bytes(packed).equals(bytes(current)))
      throw Error('Stale body tree input '+key)
    cursor+=packed.byteLength
    while(cursor%4)if(source[cursor++]!==0)throw Error('Invalid body field padding')
  }
  if(cursor!==source.length||body.offsets.length!==shape.vertexCount+1||
     body.offsets[shape.vertexCount]!==body.weights.length||body.jointIds.length!==body.weights.length||
     body.jointRotation.length!==generated.length*4||!body.jointRotation.every(Number.isFinite)||
     !bytes(generated).equals(bytes(body.parents)))
    throw Error('Incompatible fitted body hierarchy')

  const start=fields.parents[1],removed=generated.byteLength
  const result=Buffer.concat([source.subarray(0,start),source.subarray(start+removed)])
  if(result.includes(bytes(generated)))throw Error('Duplicate stored body hierarchy')
  delete fields.parents
  fields.jointRotation[1]-=removed
  shape.bodyTree=1
  assets.set('body.student',result)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {generated:generated.length,removed}
}

// Install the segment-local skeleton only after the rig has a verified
// anatomical layout. Native motion labels and skin indices stay in order.
export function installSegmentTree({body,assets,pose}){
  const spec=JSON.parse(assets.get('model.json')),shape=spec.body
  if(shape.bodyTree!==1||Object.hasOwn(shape.parameters,'parents')||body.segmentDrivers||
     !Array.isArray(shape.jointNames)||shape.jointNames.length!==body.jointNames.length||
     shape.jointNames.some((name,i)=>name!==body.jointNames[i])||
     !bytes(buildBodyParents(shape.jointNames)).equals(bytes(body.parents)))
    throw Error('Expected a fitted anatomical body hierarchy')
  const {parents,segmentDrivers}=buildBodyTree(shape.jointNames,2)
  const pivots=new Set(Object.values(segmentDrivers))
  const driven=new Set(Object.values(pose.twists).flatMap(({swing,twist})=>[...(swing?.[0]??[]),...(twist?.[0]??[])]))
  // Native clips animate these controls by rotation. A joint which acquires
  // scale from the predictor would need a separate stretch track in glTF.
  if([...pivots].some(i=>!driven.has(i))||pose.rows.some(k=>k%9>=6&&pivots.has(Math.floor(k/9))))
    throw Error('Incompatible segment control channels')
  const changed=parents.filter((p,i)=>p!==body.parents[i]).length
  if(!changed||changed!==Object.keys(segmentDrivers).length)throw Error('Incomplete body hierarchy change')
  shape.bodyTree=2
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {changed,pivots:pivots.size,total:parents.length}
}
