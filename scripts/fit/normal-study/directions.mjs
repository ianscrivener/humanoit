// Check signed tangent directions on the *fitted* triangles. This uses
// world-space vectors and independently samples the original face texture.
// Migration in the editor uses a 2×2 tangent rotation in its bind frame.
import {Vector3} from 'three'

export function distribution(rows){
  if(!rows.length||!rows.every(Number.isFinite))throw Error('Missing or invalid samples.')
  rows.sort((a,b)=>a-b)
  return {samples:rows.length,mean:rows.reduce((a,b)=>a+b,0)/rows.length,
    median:rows[Math.floor(.5*rows.length)],p95:rows[Math.floor(.95*rows.length)],max:rows.at(-1)}
}
export function discrepancy(a,b){
  if(!a?.length||a.length!==b?.length||a.length%3)throw Error('Mismatched head vertices.')
  const mm=[]
  for(let j=0;j<a.length;j+=3){
    const d=Math.hypot(a[j]-b[j],a[j+1]-b[j+1],a[j+2]-b[j+2])*1000
    if(!Number.isFinite(d))throw Error('Invalid head position.')
    mm.push(d)
  }
  return distribution(mm)
}
const angle=(a,b)=>a.angleTo(b)*180/Math.PI
const uvCorners=(chart,k)=>{
  const at=j=>2*chart.indices[k+j],uv=chart.uv
  return [uv[at(0)],uv[at(0)+1],uv[at(1)],uv[at(1)+1],uv[at(2)],uv[at(2)+1]]
}
function tangent([u,v,r,s,x,y],ab,ac,n){
  const det=(r-u)*(y-v)-(x-u)*(s-v)
  if(!det)return
  const t=ab.clone().multiplyScalar((y-v)/det).addScaledVector(ac,(v-s)/det).normalize()
  const dV=ac.clone().multiplyScalar((r-u)/det).addScaledVector(ab,(u-x)/det)
  const b=new Vector3().crossVectors(n,t)
  if(b.dot(dV)<0)b.negate()
  return (out,r,g,z)=>out.copy(n).multiplyScalar(z).addScaledVector(t,r).addScaledVector(b,g)
}

export function directionCheck({positions,triangles,source,target,original,native,size,directX=false}){
  if(original.length!==4*size*size||native.length!==3*size*size)
    throw Error('Mismatched signed normal samples.')
  const sign=directX?-1:1,errors=[],inverted=[],reversed=[]
  const expected=new Vector3(),actual=new Vector3()
  const coord=x=>Math.max(0,Math.min(size-1,x*size-.5))
  const sample=(x,y,c)=>{
    const l=Math.floor(x),t=Math.floor(y),x1=Math.min(l+1,size-1),y1=Math.min(t+1,size-1)
    const row=j=>original[4*(j*size+l)+c]*(1-x+l)+original[4*(j*size+x1)+c]*(x-l)
    return row(t)*(1-y+t)+row(y1)*(y-t)-127.5
  }
  const point=i=>new Vector3().fromArray(positions,3*triangles[i])
  for(let k=0;k<target.indices.length;k+=3){
    const a=point(k),ab=point(k+1).sub(a),ac=point(k+2).sub(a)
    const n=new Vector3().crossVectors(ab,ac).normalize()
    const src=uvCorners(source,k),dst=uvCorners(target,k)
    const from=tangent(src,ab,ac,n),to=tangent(dst,ab,ac,n)
    if(!from||!to||n.lengthSq()<.99)continue
    const [x0,y0,x1,y1,x2,y2]=dst.map((value,i)=>(i%2?1-value:value)*size-.5)
    const det=(x1-x0)*(y2-y0)-(x2-x0)*(y1-y0)
    const left=Math.ceil(Math.min(x0,x1,x2)),right=Math.max(x0,x1,x2)
    const top=Math.ceil(Math.min(y0,y1,y2)),bottom=Math.max(y0,y1,y2)
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
      const w1=((x-x0)*(y2-y0)-(x2-x0)*(y-y0))/det
      const w2=((x1-x0)*(y-y0)-(x-x0)*(y1-y0))/det,w0=1-w1-w2
      if(Math.min(w0,w1,w2)<1e-6)continue
      const u=coord(w0*src[0]+w1*src[2]+w2*src[4])
      const v=coord(1-w0*src[1]-w1*src[3]-w2*src[5])
      const r=sample(u,v,0),g=sign*sample(u,v,1),z=sample(u,v,2)
      if(Math.hypot(r,g)<4)continue
      from(expected,r,g,z)
      const p=(y*size+x)*3,R=native[p]-127.5,G=sign*(native[p+1]-127.5),Z=native[p+2]-127.5
      errors.push(angle(expected,to(actual,R,G,Z)))
      inverted.push(angle(expected,to(actual,R,-G,Z)))
      reversed.push(angle(expected,to(actual,-R,G,Z)))
    }
  }
  return {signedDegrees:distribution(errors),invertedGreenDegrees:distribution(inverted),invertedRedDegrees:distribution(reversed)}
}
