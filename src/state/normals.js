import {readRuntime} from '../epic/package-reader.js'
// The installed package reader is also used by the private conversion.
// A fitted profile evaluates its measured responses from local records.
import {gunzipSync} from 'fflate'
import {fingerprint} from './source.js'
import {lodCounts} from './binary.js'
import {assembly} from '../dna/archive.js'
import {transfer} from '../dna/geometry.js'
import {stencilNormals,sampleAreas} from './normal-stencils.js'
import {fitAreas} from './normal-area.js'
import {fitProjection,centeredBind} from './normal-fit.js'
const sha='3f49a9020fda5464d3e9b7cd4ef182cae376f2f93b9329e6121548b646118b23'
let pending
export async function topology(){
  return unpackNormals(await readRuntime('epic/state-lods.bin'))
}
export async function unpackNormals(bytes){
  const data=gunzipSync(bytes)
  if(await fingerprint(data)!==sha)throw Error('Incorrect body normal topology.')
  const dv=new DataView(data.buffer,data.byteOffset,data.byteLength)
  let p=0
  const rows=[null]
  while(p<data.length){
    const n=dv.getUint32(p,true)
    p+=4
    rows.push(new Uint16Array(data.buffer,data.byteOffset+p,n))
    p+=2*n
  }
  return rows
}
export function fitNormalResponse(b,data,counts=lodCounts.slice(1)){
  if(data.version!==3||!Array.isArray(data.levels)||data.levels.length!==3||
     counts.length!==3||counts.some(n=>!Number.isInteger(n)||n<4||n>65535))
    throw Error('Invalid normal calibration')
  const fit=fitProjection(centeredBind(b))
  return data.levels.map((level,i)=>{
    const count=counts[i],project=fit(level,count),surface=fitAreas(level,count)
    return source=>sampleAreas(surface,project(source),count,true)
  })
}

// Solve the local response once, only if a Creator state is requested.
const fitted=new WeakMap()
export function fittedBodyNormals(b,positions,data){
  let model=fitted.get(data)
  if(!model||model.bind!==b.originMesh){
    model={bind:b.originMesh,evaluate:fitNormalResponse(b,data)}
    fitted.set(data,model)
  }
  return evaluateNormals(b,positions,(lod,p)=>model.evaluate[lod-1](p))
}

export async function bodyNormals(b,positions){
  if(import.meta.env?.HUMANOIT_PROFILE_ONLY){
    const {converted,conversionPin}=await import('../character/compatibility.js')
    const data=await converted('normals')
    if(conversionPin('normals')?.version===3&&data.version!==3)throw Error('State normal format does not match the local inventory')
    if(data.version===3)return fittedBodyNormals(b,positions,data)
    if(data.version===2){
      if(data.levels?.length!==3)throw Error('Invalid state normal levels')
      return evaluateNormals(b,positions,(lod,p)=>stencilNormals(data.levels[lod-1],p,lodCounts[lod]))
    }
    if(data.version!==1&&data.version!==undefined)throw Error('Unknown state normal format')
    return installedNormals(b,positions,data.faces,data)
  }
  pending??=topology().catch(e=>{pending=null;throw e})
  const [faces,a]=await Promise.all([pending,assembly()])
  return installedNormals(b,positions,faces,a)
}
function installedNormals(b,positions,faces,a){
  return evaluateNormals(b,positions,(lod,p)=>b.native.archiveNormals(lod,transfer(a,lod,p),faces[lod]))
}
function evaluateNormals(b,positions,lower){
  const cm=Float32Array.from(positions,v=>v*100)
  const normals=new Float32Array(3*lodCounts.reduce((sum,v)=>sum+v,0))
  let k=0
  for(let lod=0;lod<4;lod++){
    const layer=lod?lower(lod,cm):b.native.archiveNormals(0,cm)
    normals.set(layer,k)
    k+=layer.length
  }
  return {normals,lods:lodCounts}
}
