// Private calibration. Only fitted coordinates and responses to known loads
// are saved. The projection and area observations below receive functions,
// never a driver or a connectivity table.
import {centeredBind,displacement} from '../../src/state/normal-fit.js'
import {areaFitter,localLoads,extendedLoads} from '../../src/state/normal-area.js'
import {projectSamples,sampleAreas,stencilNormals} from '../../src/state/normal-stencils.js'
import {fitNormalResponse} from '../../src/state/normals.js'
import {fitNormalSupport} from './normal-support.mjs'
import {normalStencils} from './normal-stencils.mjs'

const twice=p=>p.map(x=>2*x)
function observeProjection(bind,project){
  const rest=project(bind),stretch=project(twice(bind))
  const loads=[],measured=[0,1].map(seed=>{
    const field=displacement(bind.length,seed)
    return [project(field),project(twice(field))]
  })
  // A sample exactly coincident at both scales can use a spatial lookup.
  const cloud=new Set()
  const key=(p,k)=>p[k]+','+p[k+1]+','+p[k+2]
  for(let k=0;k<bind.length;k+=3)cloud.add(key(bind,k))
  for(let k=0;k<rest.length;k+=3){
    if(stretch[k]===2*rest[k]&&stretch[k+1]===2*rest[k+1]&&stretch[k+2]===2*rest[k+2]&&cloud.has(key(rest,k)))continue
    for(const pair of measured)for(const p of pair)loads.push(p[k],p[k+1],p[k+2])
  }
  return {rest,stretch,loads:Float64Array.from(loads)}
}

// A displacement parallel to X measures the Y and Z components of the
// area derivative. A second displacement parallel to Y gives its X term.
function observeAreas(rest,area){
  const count=rest.length/3,reference=area(rest),all=new Float32Array(rest.length*extendedLoads)
  for(let i=0;i<extendedLoads;i++){
    const u=displacement(count,2+i)
    const a=rest.slice(),b=rest.slice()
    for(let j=0;j<count;j++){
      a[3*j]+=u[j]
      b[3*j+1]+=u[j]
    }
    const x=area(a),y=area(b)
    for(let j=0;j<count;j++){
      const k=3*j,h=3*(extendedLoads*j+i)
      all[h]=reference[k+2]-y[k+2]
      all[h+1]=x[k+2]-reference[k+2]
      all[h+2]=y[k]-reference[k]
    }
  }
  const tests=new Uint8Array(count),fit=areaFitter(rest)
  let cursor=0
  for(let i=0;i<count;i++){
    const start=3*i*extendedLoads
    const short=fit(i,all.subarray(start,start+3*localLoads))
    const size=tests[i]=short?localLoads:extendedLoads
    all.copyWithin(cursor,start,start+3*size)
    cursor+=3*size
  }
  return {tests,strain:all.slice(0,cursor)}
}

export function rebuildNormals(body,input){
  if(input.version!==2){
    if(input.version!==1)input=fitNormalSupport(body,input).record
    input=normalStencils(body,input).record
  }
  if(input.levels?.length!==3)throw Error('Invalid calibration levels for state normals')
  const bind=centeredBind(body),counts=input.levels.map(q=>q.copies?.length)
  const levels=input.levels.map((level,i)=>{
    const count=counts[i]
    const points=observeProjection(bind,p=>projectSamples(level,p,count,Float64Array))
    const areas=observeAreas(points.rest,p=>sampleAreas(level,p,count))
    return {...points,...areas}
  })
  const record={version:3,levels}
  // Test the compact record on an unseen deformation before installation.
  const fitted=fitNormalResponse(body,record,counts)
  const shape=displacement(bind.length,extendedLoads+2).map((v,i)=>Math.fround(bind[i]+.25*v))
  let peak=0
  for(let i=0;i<counts.length;i++){
    const check=stencilNormals(input.levels[i],shape,counts[i]),predicted=fitted[i](shape)
    for(let k=0;k<check.length;k++)peak=Math.max(peak,Math.abs(check[k]-predicted[k]))
  }
  if(!(peak<1e-5))throw Error('Normal calibration failed its held-out deformation')
  return {record,summary:{counts,peak,extended:levels.map(q=>q.tests.filter(k=>k>localLoads).length)}}
}
