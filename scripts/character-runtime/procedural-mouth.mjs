// Offline conversion only. Reuse attachment addresses so that earlier saves
// can still index the rest of the face. No cavity triangles, skin weights,
// neutral coordinates or per-point predictions carry over from the source.
import {Matrix4,Vector3} from 'three'
import {readArray} from '../../src/character/arrays.js'
import {bindMouth} from './mouth-binding.mjs'
import {generateMouth} from './mouth-shape.mjs'

export function installMouth(model){
  const mesh=generateMouth()
  return packMouth(model,mesh,bindMouth(model.head,mesh))
}

export function packMouth({assets,head},mesh,binding){
  const spec=JSON.parse(assets.get('model.json'))
  const {face,body:{headCount},portrait:{layout}}=spec
  if(Object.hasOwn(layout,'proceduralMouth'))throw Error('This preview already uses the procedural mouth.')
  const {positions,uv,triangles}=mesh
  const {teeth,toothUV}=layout
  const count=toothUV.length/2,slots=[]
  for(let i=0;i<count;i++)if(toothUV[2*i+1]<.6)slots.push(i)
  const n=slots.length
  if(!face.petiteFrame||!Number.isInteger(count)||!n||n!==binding.length||
     positions.length!==3*n||uv.length!==2*n||!positions.every(Number.isFinite)||
     !uv.every((x,i)=>Number.isFinite(x)&&x>=0&&(i%2?x<.6:x<=1))||
     !triangles.length||triangles.length%3||teeth.length%3||
     !triangles.every(i=>Number.isInteger(i)&&i>=0&&i<n)||new Set(triangles).size!==n||
     !teeth.every(i=>Number.isInteger(i)&&i>=0&&i<count))throw Error('Incompatible oral surface')
  const cavity=new Set(slots)
  // This also removes triangles straddling the former lining and gums.
  const keep=[]
  for(let i=0;i<teeth.length;i+=3){
    const a=teeth[i],b=teeth[i+1],c=teeth[i+2]
    if(!cavity.has(a)&&!cavity.has(b)&&!cavity.has(c))keep.push(a,b,c)
  }
  const removed=(teeth.length-keep.length)/3
  for(const i of triangles)keep.push(slots[i])
  layout.teeth=keep
  layout.proceduralMouth=1
  // Old region transforms rotate about the mean of the entire mouth
  // patch, including the lips. Preserve that single pivot separately from
  // the generated points so that coupling and animation use the same rest.
  const mouth=head.patches.find(p=>p.id==='mouth')
  if(mouth?.origin?.length!==3||!mouth.origin.every(Number.isFinite))throw Error('Missing mouth pivot')
  layout.mouthPivot=Array.from(mouth.origin)
  // Match bindFaceModel's Float32 accumulation in the precision fitter.
  const pivot=new Float32Array(3)
  for(const id of mouth.ids)for(let k=0;k<3;k++)pivot[k]+=head.mean[3*id+k]
  for(let k=0;k<3;k++)pivot[k]/=mouth.ids.length
  if(!pivot.every(Number.isFinite))throw Error('Missing mouth fit pivot')
  layout.mouthFitPivot=Array.from(pivot)

  const frame=new Matrix4().set(...head.fit,0,0,0,1)
  if(!(frame.determinant()>0)||head.fit.length!==12||
     head.attachments.length<3*count||head.fitAttachments.length<3*count||
     headCount+head.attachments.length/3!==head.skinOffsets.length-1)
    throw Error('Invalid oral attachment frame')
  frame.invert()
  const attachments=head.attachments.slice(),fitAttachments=head.fitAttachments.slice()
  const point=new Vector3(),rows=new Map()
  for(const [i,id] of slots.entries()){
    toothUV[2*id]=uv[2*i]
    toothUV[2*id+1]=uv[2*i+1]
    point.fromArray(positions,3*i).multiplyScalar(100).applyMatrix4(frame)
    point.toArray(attachments,3*id)
    point.toArray(fitAttachments,3*id)
    rows.set(headCount+id,binding[i])
  }
  const skin=replaceSkin(head,rows)
  const source=assets.get('face.student')
  const layers=Buffer.from(source.subarray(0,face.layerBytes))
  const cleared=clearPrediction(layers,head,face,rows)
  const bytes=repack(face,source,layers,{attachments,fitAttachments,...skin})
  assets.set('face.student',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {points:n,triangles:triangles.length/3,removed,cleared}
}

// The eye and lash rows follow the mouth and must move with the new
// sparse offsets, even though their joint IDs and weights stay identical.
export function replaceSkin({skinOffsets,skinIds,skinWeights,jointNames},rows,arches=false){
  const offsets=new Uint32Array(skinOffsets.length)
  for(let i=0;i<offsets.length-1;i++){
    const row=rows.get(i)
    offsets[i+1]=offsets[i]+(row?row.length:skinOffsets[i+1]-skinOffsets[i])
  }
  const ids=new Uint16Array(offsets.at(-1)),weights=new Float32Array(ids.length)
  for(let i=0;i<offsets.length-1;i++){
    let j=offsets[i]
    if(!rows.has(i)){
      ids.set(skinIds.subarray(skinOffsets[i],skinOffsets[i+1]),j)
      weights.set(skinWeights.subarray(skinOffsets[i],skinOffsets[i+1]),j)
      continue
    }
    let sum=0
    for(const [id,w] of rows.get(i)){
      if(!Number.isInteger(id)||id<0||id>=jointNames.length||!(w>0&&w<=1)||
         !arches&&w>=.9999&&/^FACIAL_C_Teeth(Upper|Lower)$/.test(jointNames[id]))throw Error('Invalid oral influence')
      ids[j]=id
      weights[j++]=w
      sum+=w
    }
    if(Math.abs(sum-1)>1e-6)throw Error('Invalid oral weight sum')
  }
  return {skinOffsets:offsets,skinIds:ids,skinWeights:weights}
}

// The face projection indexes joint positions before the surface points.
// Retain the existing patch row order for stored offsets and transforms,
// but erase the old mouth's xyz rows from every output basis vector.
function clearPrediction(layers,head,face,rows){
  let cleared=0
  for(const [i,{ids}] of head.patches.entries()){
    const layer=face.student[i]
    if(layer.position||layer.rows!==3*ids.length)throw Error('Unexpected oral predictor shape')
    const start=layer.offset+layer.rank*layer.cols*(layer.wide?8:4)
    const data=readArray(layers,[layer.float?'f4':'i2',start,layer.rows*layer.rank])
    for(const [k,id] of ids.entries())if(rows.has(id-head.jointNames.length)){
      for(let j=3*k;j<data.length;j+=layer.rows)data.fill(0,j,j+3)
      cleared++
    }
  }
  return cleared
}

// Pack fresh spans. Copying the old file and appending a new skin would
// leave the old binding in the file even with redirected descriptors.
export function repack(face,source,layers,changed){
  const blocks=[layers]
  let cursor=layers.length
  for(const [name,ref] of Object.entries(face.parameters)){
    const data=changed[name]??readArray(source,ref)
    const pad=(4-data.byteLength%4)%4
    face.parameters[name]=[ref[0],cursor,data.length]
    blocks.push(Buffer.from(data.buffer,data.byteOffset,data.byteLength),Buffer.alloc(pad))
    cursor+=data.byteLength+pad
  }
  return Buffer.concat(blocks)
}
