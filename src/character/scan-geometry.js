// Calibration and live binding must choose exactly the same supporting
// triangle and arc weights from the same fitted surface.
import {anchorTable,scanPoint} from '../conform/custom/anchors.js'

export function scanDistance({triangles:t,vertexCount:n,originMesh:p}){
  if(!Number.isInteger(n)||n<3||p?.length!==3*n||!t?.length||t.length%3)
    throw Error('Invalid scan calibration mesh')
  for(let i=0;i<p.length;i++)if(!Number.isFinite(p[i]))throw Error('Invalid scan calibration mesh')
  for(let i=0;i<t.length;i++)if(!Number.isInteger(t[i])||t[i]<0||t[i]>=n)throw Error('Invalid scan calibration mesh')
  return (i,j)=>Math.hypot(p[3*i]-p[3*j],p[3*i+1]-p[3*j+1],p[3*i+2]-p[3*j+2])
}

// A dense membership pass avoids doing a hash lookup at every corner.
function selected(n,ids){
  const keep=new Uint8Array(n)
  for(const i of ids)keep[i]=1
  return keep
}

export function fitAnchors(body,headCount,points,length=scanDistance(body)){
  const {triangles:t,originMesh:p,vertexCount:n}=body
  const ids=new Set(points.map(m=>m.index)),best=new Map()
  if(!Number.isInteger(headCount)||headCount<1||headCount>n||ids.size!==points.length)
    throw Error('Invalid scan point inventory')
  const keep=selected(n,ids)
  // Prefer the shortest bisector among well-shaped incident faces. Below
  // 0.10 normalized area (about 70% of equilateral), penalize slivers.
  // Limit travel to 3% of the shorter edge and cap it in physical units
  // to retain the accuracy of old point and calibrated camera files.
  for(let e=0;e<t.length;e++){
    const i=t[e]
    if(!keep[i])continue
    const j=t[e%3===2?e-2:e+1],k=t[e%3===0?e+2:e-1]
    const head=i<headCount
    if((j<headCount)!==head||(k<headCount)!==head)continue
    const a=length(j,k),b=length(i,k),c=length(i,j),s=(a+b+c)/2
    const area2=s*(s-a)*(s-b)*(s-c)
    if(!(area2>0))continue
    const span=Math.sqrt(b*c*((b+c)**2-a*a))/(b+c)
    const quality=Math.min(.1,Math.sqrt(area2)/(a*a+b*b+c*c))/span
    if(!(quality>(best.get(i)?.quality??0)))continue
    const move=Math.min(head ? .00002 : .00009,.03*Math.min(b,c),.1*span)
    const f=move/(span*(b+c))
    best.set(i,{quality,anchor:[j,k,b*f,c*f]})
  }
  let maxMm=0,sum=0
  const marks=points.map(mark=>{
    const {index:i}=mark,anchor=best.get(i)?.anchor
    if(!anchor||mark.anchor!==undefined)throw Error('Missing or duplicate scan anchor')
    const q=scanPoint(p,i,anchor),mm=1000*Math.hypot(...q.map((v,k)=>v-p[3*i+k]))
    if(!(mm>0&&mm<=.090001))throw Error('Invalid scan anchor displacement')
    sum+=mm*mm;maxMm=Math.max(maxMm,mm)
    return {...mark,anchor}
  })
  anchorTable(marks,n,headCount)
  return {marks,summary:{count:marks.length,maxMm,rmsMm:Math.sqrt(sum/marks.length)}}
}

// Redistribute each feature along its measured arc, preserving both
// corners and knot count so existing point-by-point camera rays still fit.
// Limit the shift to 8% of a segment and 0.04 mm on the neutral surface.
export function fitScanCurves(body,curves,headCount,distance=scanDistance(body)){
  let moved=0,knots=0,maxMm=0
  for(const path of curves){
    const {indices}=path,n=indices.length
    if(n<3||indices.some(i=>!Number.isInteger(i)||i<0||i>=headCount))
      throw Error('Invalid scan curve')
    const lengths=new Float64Array(n)
    for(let j=1;j<n;j++){
      const segment=distance(indices[j],indices[j-1])
      if(!(segment>0))throw Error('Empty scan curve segment')
      lengths[j]=lengths[j-1]+segment
    }
    knots+=n
    path.arc=Array.from(lengths,(d,j)=>{
      if(!j||j===n-1)return 0
      const correction=j*lengths[n-1]/(n-1)-d
      if(!correction)return 0
      const sign=Math.sign(correction),step=Math.abs(lengths[j+sign]-d)
      const move=Math.min(.08*step,.00004,.5*Math.abs(correction))
      moved++
      maxMm=Math.max(maxMm,1000*move)
      return sign*move/step
    })
  }
  return {paths:curves.length,knots,moved,maxMm}
}

export function fittedStations({triangles:t,originMesh:p},ids){
  if(!t?.length||t.length%3||!p?.length||p.length%3)throw Error('Invalid tape mesh')
  const best=new Map(),keep=selected(p.length/3,ids)
  const length=(i,j)=>Math.hypot(p[i]-p[j],p[i+1]-p[j+1],p[i+2]-p[j+2])
  for(let e=0;e<t.length;e++){
    const id=t[e]
    if(!keep[id])continue
    const i=3*id,j=3*t[e%3===2?e-2:e+1],k=3*t[e%3===0?e+2:e-1]
    const a=length(j,k),b=length(i,k),c=length(i,j),s=(a+b+c)*.5
    // Pick the least elongated incident triangle using its normalized
    // inradius. Take a very small step along the interior angle bisector.
    const span=Math.max(a,b,c)
    const score=(s-a)*(s-b)*(s-c)/(s*span*span)
    if(!(score>(best.get(id)?.score??0)))continue
    const inset=Math.min(2**-26,1e-9/span)
    best.set(id,{score,row:[e,inset*b/(2*s),inset*c/(2*s)]})
  }
  return (id,fixed=false)=>{
    const {row}=best.get(id)??{}
    if(!row)throw Error('No supporting triangle for tape station')
    return fixed?[row[0],0,0]:row
  }
}
