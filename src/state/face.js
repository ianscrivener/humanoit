// Convert between editor units and the stored patch state.
// Translations are mm relative to each region's centroid in the editor.
// The file stores absolute cm, plus a unit quaternion in xyzw order.
import {Euler,Matrix4,Quaternion} from 'three'
import {faceSettings} from '../head/catalog.js'
import {bodyNormals} from './normals.js'
export {bodyNormals}
import {readFaceState,writeFaceState} from './binary.js'
import {originalBytes,fingerprint,originalName} from './source.js'

// A saved face has one XYZ displacement per editable sample. Extra border
// rows take their local displacement from the same neighbour as the shape
// decoder. Write only the original slots so older readers can still open it.
function expandOffsets({ids,border},offsets){
  if(!offsets.length)return new Float32Array(3*ids.length)
  if(!border)return offsets
  const values=new Float32Array(3*ids.length)
  let cursor=0
  for(let i=0;i<border.length;i++)if(!border[i]){
    for(let k=0;k<3;k++)values[3*i+k]=offsets[cursor++]
  }
  if(cursor!==offsets.length)throw Error('Incompatible sculpt offsets')
  for(let i=0;i<border.length;i++)if(border[i]){
    const at=3*(border[i]-1)
    values.copyWithin(3*i,at,at+3)
  }
  return values
}

function archiveOffsets(border,offsets){
  if(!border)return offsets
  const result=new Float32Array(border.reduce((n,v)=>n+(v?0:3),0))
  let cursor=0
  for(let i=0;i<border.length;i++)if(!border[i]){
    for(let k=0;k<3;k++)result[cursor++]=offsets[3*i+k]
  }
  return result
}

export function decodeFace(db,id,s){
  if(!/^dna:[a-f0-9]{64}$/.test(id))throw Error('Invalid face archive identifier.')
  if(s.markers.length>512)throw Error('The sculpt tool handles up to 512 landmarks.')
  if(s.factor<0||s.factor>2)throw Error('This face detail scale is outside the supported range.')
  const patches=s.patches.map(({center,quaternion,scale,weights,offsets},i)=>{
    const t=Array.from(center,(v,k)=>(v-db.regions.origins[i*3+k])*10)
    const q=new Quaternion().fromArray(quaternion).normalize()
    const e=new Euler().setFromQuaternion(q,'ZYX')
    return {translation:t,rotation:[e.x,e.y,e.z].map(v=>v*180/Math.PI),scale,weights,unit:1,offsets:expandOffsets(db.patches[i],offsets)}
  })
  // The source's EvaluateBodyState and body normals are independent of the
  // patch solve. Preserve them in the attachment for subsequent re-export.
  return {id,patches,markers:s.markers,archive:true}
}

export function encodeFace(db,states,delta,landmarks,h){
  const evaluated=db.mean.map((v,i)=>v+delta[i])
  const symmetry=h.symmetry!==false
  const markers=landmarks.map(m=>m.vertex)
  let factor=Math.max(0,Math.min(2,h.detailScale??1))
  const matrices=states.map(p=>new Matrix4().makeRotationFromQuaternion(p.quaternion).elements)
  const patches=states.map(({scale,translation,quaternion,weights,details},i)=>{
    const center=Float32Array.from(translation,(v,k)=>v*.1+db.regions.origins[i*3+k])
    const offsets=new Float32Array(db.patches[i].ids.length*3)
    for(const {patch,amount} of details){
      const w=amount*patch.unit
      for(let k=0;k<offsets.length;k++)offsets[k]+=w*patch.offsets[k]
    }
    return {scale,center,quaternion:quaternion.toArray(),weights:Float32Array.from(weights),offsets}
  })
  // Preserve patch-local details that cancel across overlaps. Only bake
  // the additional precision, anatomy or high-frequency residual. Without
  // this inverse transform subsequent gizmo rotation would tear a seam.
  const projected=db.regions.geometry(states,factor)
  if(delta.some((v,i)=>Math.abs(v-projected[i])>2e-6)){
    if(factor<.001){
      for(const p of patches)for(let k=0;k<p.offsets.length;k++)p.offsets[k]*=factor
      factor=1
    }
    for(const {ids,index} of db.patches){
      const {offsets,scale}=patches[index],m=matrices[index]
      const inv=1/(scale*factor)
      for(let i=0;i<ids.length;i++){
        const k=ids[i]*3,x=delta[k]-projected[k],y=delta[k+1]-projected[k+1],z=delta[k+2]-projected[k+2]
        offsets[i*3]+=(x*m[0]+y*m[1]+z*m[2])*inv
        offsets[i*3+1]+=(x*m[4]+y*m[5]+z*m[6])*inv
        offsets[i*3+2]+=(x*m[8]+y*m[9]+z*m[10])*inv
      }
    }
  }
  // Serialize writes DeformedVertices with unscaled local offsets. The
  // global scale is a separate editor setting applied on evaluation.
  const actual=states.map((p,i)=>{
    const region=db.patches[i]
    patches[i].offsets=archiveOffsets(region.border,patches[i].offsets)
    const offsets=expandOffsets(region,patches[i].offsets)
    return {...p,details:[{patch:{unit:1,offsets},amount:1}]}
  })
  const unscaled=db.regions.geometry(actual,1)
  const points=db.mean.map((v,i)=>v+unscaled[i])
  return {version:3,patches,points,evaluated,markers,factor,symmetry,evaluateBody:true,orientation:0}
}

export async function importCreatorFace(b,bytes,metadata={}){
  const s=readFaceState(bytes),hash=await fingerprint(bytes)
  if(metadata.id&&metadata.id!==hash)throw Error('Face file digest mismatch.')
  const id='dna:'+hash
  await b.head.openFaceState(id,s)
  const head=faceSettings(id)
  head.symmetry=s.symmetry
  head.detailScale=s.factor
  return {id,head,name:originalName(hash,'face')||metadata.name?.replace(/\.[^.]+$/,'')||'Imported face'}
}
const equal=(a,b)=>a.length===b.length&&a.every((value,i)=>value===b[i])
export async function exportCreatorFace(b,h,positions,source){
  const data=await b.head.archiveFace(h)
  const original=source||await originalBytes(h.preset,'face')
  const wrapper=await bodyNormals(b,positions)
  if(original){
    const base=readFaceState(original)
    const preset=faceSettings(h.preset)
    preset.detailScale=base.factor
    const initial=b.head.neutral(preset).modelVertices
    if(equal(data.evaluated,initial)&&data.factor===base.factor&&data.symmetry===base.symmetry&&equal(data.markers,base.markers)){
      // Preserve the exact original patch bytes when just the body changed.
      // A stock v2 record can differ slightly from our scalar evaluation
      // due to SIMD, and the editor stores positions in metres internally.
      const a=base.normals,c=wrapper.normals
      let squared=0
      if(a.length===c.length)for(let i=0;i<a.length;i++)squared+=(a[i]-c[i])**2
      if(base.orientation===0&&a.length===c.length&&Math.sqrt(squared*3/a.length)<5e-5)return new Uint8Array(original)
      return writeFaceState({...base,...wrapper,orientation:0})
    }
    data.evaluateBody=base.evaluateBody
  }
  return writeFaceState({...data,...wrapper})
}
