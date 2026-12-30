import {transferFrames} from '../dna/geometry.js'

// A nonzero copy address is one-based. Only the remaining points need
// a tangent frame. Do not infer an unused frame from a pinned position.
export function projectSamples({copies,drivers,weights,offsets},source,count,Type=Float32Array){
  if(!(copies instanceof Uint16Array)||copies.length!==count||copies.some(i=>3*i>source.length)||
     !(drivers instanceof Uint16Array)||drivers.length!==3*copies.reduce((sum,id)=>sum+!id,0)||
     drivers.some(i=>3*i>=source.length)||
     ![weights,offsets].every(a=>a instanceof Float32Array&&a.length===drivers.length&&a.every(Number.isFinite)))
    throw Error('Invalid state normal frames')
  const fitted=transferFrames(drivers,weights,offsets,source,new Type(drivers.length)),points=new Type(3*count)
  for(let i=0,k=0;i<count;i++){
    const id=copies[i],from=id?source:fitted,start=id?3*(id-1):k
    for(let j=0;j<3;j++)points[3*i+j]=from[start+j]
    if(!id)k+=3
  }
  return points
}

// Sum the oriented area around each point in double precision. Subtract
// the center first so the integral is stable for small features.
export function stencilNormals(level,source,count){
  return sampleAreas(level,projectSamples(level,source,count),count,true)
}

// The private converter observes changes in oriented area before normalization.
export function sampleAreas(level,p,count,unit=false){
  const {sizes,neighbors}=level
  if(!(sizes instanceof Uint8Array)||sizes.length!==count||sizes.some(k=>k<3)||
     !(neighbors instanceof Uint16Array)||neighbors.length!==sizes.reduce((s,k)=>s+k,0)||
     neighbors.some(i=>i>=count))throw Error('Invalid state normal rings')
  const out=unit?new Float32Array(3*count):new Float64Array(3*count)
  for(let i=0,k=0;i<count;i++){
    const a=3*i,end=k+sizes[i]
    let b=3*neighbors[end-1],x=0,y=0,z=0
    let bx=p[b]-p[a],by=p[b+1]-p[a+1],bz=p[b+2]-p[a+2]
    for(;k<end;k++){
      const c=3*neighbors[k]
      if(c===a||b===c)throw Error('Invalid state normal ring')
      const cx=p[c]-p[a],cy=p[c+1]-p[a+1],cz=p[c+2]-p[a+2]
      x+=by*cz-bz*cy
      y+=bz*cx-bx*cz
      z+=bx*cy-by*cx
      bx=cx;by=cy;bz=cz;b=c
    }
    const inv=unit?1/(Math.hypot(x,y,z)||1):1
    out[a]=x*inv;out[a+1]=y*inv;out[a+2]=z*inv
  }
  return out
}
