// Recover the head frame from the actual welded body. A stored preset can
// already carry a sculpted head, so measuring its width directly would
// count that face twice. Recover only the four basis landmarks iteratively.
// All other vertices get a single correction in the final frame.
import {Matrix4,Vector3} from 'three'
export function framePoints({left,right,forehead,chin}){
  return [left?.cheek,right?.cheek,forehead,chin]
}
export function headFrame(a,landmarks){
  const ids=landmarks&&framePoints(landmarks)
  if(!ids?.every(i=>Number.isInteger(i)&&i>=0&&3*i+2<a.length))throw Error('Invalid head frame landmarks.')
  return frameFrom(ids.map(id=>new Vector3().fromArray(a,3*id)))
}
function frameFrom([left,right,brow,nose]){
  const x=left.sub(right),scale=x.length()
  x.normalize()
  const z=x.clone().cross(brow.sub(nose)).normalize()
  return new Matrix4().makeBasis(x,z.clone().cross(x),z).scale(new Vector3().setScalar(scale))
}
function linear({x,y,z},m){
  return new Vector3(m[0]*x+m[4]*y+m[8]*z,m[1]*x+m[5]*y+m[9]*z,m[2]*x+m[6]*y+m[10]*z)
}
function transform(out,source,i,m,a,b){
  const x=a[i]-b[i],y=a[i+1]-b[i+1],z=a[i+2]-b[i+2]
  for(let j=0;j<3;j++)out[i+j]=source[i+j]+m[j]*x+m[4+j]*y+m[8+j]*z
}
export function restoreHeadFrame(anchor,positions,rawProjection,initial,active,landmarks){
  if(!active||!rawProjection)return rawProjection
  const before=initial?.anchor||anchor,now=active.anchor
  const bindInverse=headFrame(anchor,landmarks).invert()
  const driver=framePoints(landmarks).map(id=>{
    const i=id*3,origin=new Vector3().fromArray(positions,i)
    const diff=new Vector3().fromArray(before,i).sub(new Vector3().fromArray(now,i))
    const inverse=new Vector3().fromArray(anchor,i).sub(new Vector3().fromArray(before,i))
    return {origin:origin.add(linear(diff,rawProjection)),inverse}
  })
  let m=rawProjection
  for(let step=0;step<14;step++){
    const next=frameFrom(driver.map(({origin,inverse})=>linear(inverse,m).add(origin))).multiply(bindInverse).elements
    const err=next.reduce((s,x,i)=>Math.max(s,Math.abs(m[i]-x)),0)
    if(!Number.isFinite(err)||Math.hypot(...next.slice(0,3))<.05||Math.hypot(...next.slice(0,3))>10)return rawProjection
    m=next
    if(err<1e-9)break
  }
  const difference=m.map((x,i)=>x-rawProjection[i])
  for(let i=0;i<now.length;i+=3)transform(positions,positions,i,difference,now,before)
  return m
}
