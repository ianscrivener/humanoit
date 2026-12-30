// Private conversion of the articulated eye. Keep the existing addresses
// for sculpts, but resample a smooth periodic curve at each latitude.
import {Vector3} from 'three'
import {EYE} from '../../src/head/archive.js'

const around=32,bands=24,step=2*Math.PI/around
const invalid=()=>{throw Error('Incompatible eye calibration')}

function latitudes(p,tri){
  if(p.length!==3*EYE||!p.every(Number.isFinite)||tri.length!==6*(EYE-2))invalid()
  const edges=Array.from({length:EYE},()=>new Set())
  for(let i=0;i<tri.length;i+=3)for(let j=0;j<3;j++){
    const a=tri[i+j],b=tri[i+(j+1)%3]
    if(a===b||!edges[a]||!edges[b])invalid()
    edges[a].add(b);edges[b].add(a)
  }
  const poles=Array.from(edges.keys()).filter(i=>edges[i].size===around)
  if(poles.length!==2)invalid()
  const [front,back]=poles.sort((a,b)=>p[3*b+2]-p[3*a+2])
  const point=i=>new Vector3().fromArray(p,3*i)
  const axis=point(front).sub(point(back)).normalize()
  if(axis.z<.8)invalid()
  const right=new Vector3(0,1,0).cross(axis).normalize()
  const up=axis.clone().cross(right)
  const rows=[[front]],seen=new Set([front])
  for(let row=1;row<=bands;row++){
    const next=new Set()
    for(const id of rows.at(-1))for(const j of edges[id])if(!seen.has(j))next.add(j)
    if(next.size!==around||next.has(back))invalid()
    const center=new Vector3()
    for(const id of next)center.addScaledVector(point(id),1/around)
    const ids=new Array(around)
    for(const id of next){
      const v=point(id).sub(center)
      const k=(Math.round(Math.atan2(v.dot(up),v.dot(right))/step)+around)%around
      if(ids[k]!==undefined)invalid()
      ids[k]=id;seen.add(id)
    }
    rows.push(ids)
  }
  if(seen.size!==EYE-1||rows.at(-1).some(i=>!edges[back].has(i)))invalid()
  rows.push([back])
  return rows
}

// Project onto four angular harmonics. Keep the astigmatic shape and
// broad corneal curvature without keeping small individual facet errors.
function contour(points,ids,out){
  for(let k=0;k<3;k++){
    let mean=0
    for(const id of ids)mean+=points[3*id+k]/around
    for(const id of ids)out[3*id+k]=mean
    for(let h=1;h<=4;h++){
      let a=0,b=0
      for(const [i,id] of ids.entries()){
        const v=2*(points[3*id+k]-mean)/around
        a+=v*Math.cos(i*step*h);b+=v*Math.sin(i*step*h)
      }
      for(const [i,id] of ids.entries())
        out[3*id+k]+=a*Math.cos(i*step*h)+b*Math.sin(i*step*h)
    }
  }
}

// Reverse the spiral near the pupil to balance normals on the front.
// Opposite diagonals on successive rear bands avoid a seam at the back.
function triangulate(rows){
  const faces=[]
  for(let j=0;j<rows.length-1;j++){
    const a=rows[j],b=rows[j+1]
    for(let i=0;i<around;i++){
      const n=(i+1)%around
      if(a.length===1)faces.push(a[0],b[i],b[n])
      else if(b.length===1)faces.push(a[i],b[0],a[n])
      else if(j<=2||j>=13&&j%2===1)faces.push(a[i],b[i],b[n],a[i],b[n],a[n])
      else faces.push(a[i],b[i],a[n],a[n],b[i],b[n])
    }
  }
  return Uint16Array.from(faces)
}

export function refitGlobe(points,triangles){
  const rows=latitudes(points,triangles)
  const out=Float64Array.from(points),center=new Vector3()
  for(const ids of rows)if(ids.length>1)contour(points,ids,out)
  const p=new Vector3()
  for(let i=0;i<out.length;i+=3)center.addScaledVector(p.fromArray(out,i),1/EYE)
  // Increase diameter by 0.012 percent about the measured centre.
  // Apply once at conversion, independently of gaze and frame rate.
  for(let i=0;i<out.length;i+=3)
    p.fromArray(out,i).sub(center).multiplyScalar(1.00012).add(center).toArray(out,i)
  const positions=Float32Array.from(out),delta=positions.map((v,i)=>v-points[i])
  let peak=0
  for(let i=0;i<out.length;i+=3)peak=Math.max(peak,p.fromArray(delta,i).length()*10)
  if(!(peak<.01))throw Error('Eye refit exceeded 0.01 mm')
  return {positions,delta,rings:rows.flat(),triangles:triangulate(rows),peak}
}
