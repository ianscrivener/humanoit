import {HEAD,JOINTS,TEETH,EYE,readHead} from '../head/archive.js'
import {readFaceFitModel} from './face-fit-model.js'
import {fitRegions} from './face-fit-regions.js'

export async function creatorFaceModel(db){
  return db??readHead()
}

const parts={head:HEAD,teeth:TEETH,eyeLeft:EYE,eyeRight:EYE}
function valid(points,count){
  if(points.length!==3*count)return false
  for(let i=0;i<points.length;i++){
    if(!Number.isFinite(points[i])||Math.abs(points[i])>=1000)return false
  }
  return true
}

export async function solveFace(target){
  if(!target?.head)throw Error('Select a head before solving facial regions.')
  for(const [key,count] of Object.entries(parts)){
    const points=target[key]
    if(points==null)continue
    if(!valid(points,count))throw Error('Invalid '+key+' points. Check the template units.')
  }
  const model=await readFaceFitModel()
  const observed=new Uint8Array(model.mean.length/3)
  const displacement=new Float64Array(model.mean.length)
  let start=JOINTS
  for(const [key,count] of Object.entries(parts)){
    const points=target[key]
    if(points){
      if(key==='teeth'&&model.teethMask)observed.set(model.teethMask,start)
      else observed.fill(1,start,start+count)
      for(let i=0;i<points.length;i++)displacement[3*start+i]=points[i]-model.mean[3*start+i]
    }
    start+=count
  }
  const {change,patches}=fitRegions(model,observed,displacement)
  if(!change.every(Number.isFinite)||patches.some(row=>!row.every(x=>Number.isFinite(x)&&Math.abs(x)<500)))
    throw Error('The facial solve failed. Check pose and alignment.')
  // Each mesh needs a distinct buffer for transfer out of the face worker.
  const delta={}
  let k=0
  for(const [name,count] of Object.entries({joints:JOINTS,...parts})){
    delta[name]=Float32Array.from(change.subarray(k,k+3*count))
    k+=3*count
  }
  return {delta,patches}
}
