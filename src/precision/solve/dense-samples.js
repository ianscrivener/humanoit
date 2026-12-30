// Interior correspondence for a scan fit. Each triangle supplies three
// independent measurements. The centre is deliberately reserved for review.
// Nothing here depends on a face landmark, skin colour or a camera angle.
import {DoubleSide,Ray,Vector3} from 'three'
import {clamp,smooth} from '../../math/mesh.js'

const dot=(n,i,d,j)=>n[i]*d[j]+n[i+1]*d[j+1]+n[i+2]*d[j+2]
const blend=(values,a,b,c)=>(4*values[a]+values[b]+values[c])/6
const dist=(p,a,b)=>Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2])

// The nearest vertices of a narrow groove may all land on its banks.
// Test continuity *along* the feature in the scan, independently of the
// orientation and sampling phase of either mesh. The same test rejects a
// single cone even when every barycentric sample is on its triangle fan.
function continuity(bvh,flag){
  const ray=new Ray(),p=new Vector3(),axis=p.clone(),a=p.clone(),b=p.clone(),v=p.clone()
  function witness(r,sign){
    ray.origin.copy(p).addScaledVector(v,r*sign).addScaledVector(axis,r)
    const hits=bvh.raycast(ray,DoubleSide,0,2*r)
    if(!hits.length)return 0
    const start=hits[0].distance
    for(const hit of hits)if(flag(hit.faceIndex)||hit.face.normal.dot(axis)<.5||
      Math.abs(hit.distance-start)>.005)return 0
    return smooth(.24,.09,Math.abs(start-r)/r)
  }
  return (base,direction,i,step,r)=>{
    axis.fromArray(direction,3*i).normalize()
    p.fromArray(base,3*i).addScaledVector(axis,step)
    a.set(0,1,0)
    if(Math.abs(axis.y)>.8)a.set(1,0,0)
    a.cross(axis).normalize()
    b.crossVectors(axis,a)
    ray.direction.copy(axis).negate()
    let best=0
    for(let k=0;k<12&&best<1;k++){
      const angle=k*Math.PI/12
      v.copy(a).multiplyScalar(Math.cos(angle)).addScaledVector(b,Math.sin(angle))
      const first=witness(r,1)
      if(first>best)best=Math.max(best,Math.min(first,witness(r,-1)))
    }
    return best
  }
}

export function surfaceEvidence({match,parts,base,n,d,c,direction,mask,reason,active,lip,bvh,flag,offsets}){
  const {outer:t,hidden,links}=parts,count=d.length
  const total=new Uint16Array(count),hits=new Uint16Array(count)
  const sum=new Float64Array(count),error=sum.slice(),trust=sum.slice()
  const point=new Float64Array(3),axis=point.slice(),plane=axis.slice(),path=axis.slice()
  const travel=new Float64Array(1),score=travel.slice()
  const rows=[],report={probes:0,hits:0,corroborated:0,recovered:0,excluded:{}}
  // Project the three unknown travels onto the measured scan tangent
  // plane. An oblique corner cannot contribute as much as a parallel one.
  function sample(a,b,c0){
    total[a]++
    const A=3*a,B=3*b,C=3*c0
    for(let k=0;k<3;k++){
      point[k]=blend(base,A+k,B+k,C+k)
      axis[k]=blend(n,A+k,B+k,C+k)
    }
    const len=Math.hypot(...axis)
    if(len<.7)return
    for(let k=0;k<3;k++)path[k]=axis[k]/=len
    report.probes++
    const miss=match(point,axis,0,travel,score,lip[a]&&lip[b]&&lip[c0],path,plane)
    if(miss){report.excluded[miss]=(report.excluded[miss]??0)+1;return}
    report.hits++
    const aa=dot(plane,0,direction,A)*2/3,bb=dot(plane,0,direction,B)/6,cc=dot(plane,0,direction,C)/6
    const goal=travel[0]*dot(plane,0,path,0)
    if(aa<.3||bb<.04||cc<.04||!c[a]||!c[b]||!c[c0])return
    const residual=Math.abs(aa*d[a]+bb*d[b]+cc*d[c0]-goal)
    const weight=score[0]*smooth(.65,.18,residual)
    if(weight<.05)return
    hits[a]++
    sum[a]+=weight;error[a]+=weight*residual
    rows.push({a,b,c:c0,aa,bb,cc,goal,weight})
  }
  for(let f=0;f<t.length;f+=3){
    const a=t[f],b=t[f+1],k=t[f+2]
    if(hidden?.[f/3]||!(mask[a]||mask[b]||mask[k]))continue
    if(mask[a])sample(a,b,k)
    if(mask[b])sample(b,k,a)
    if(mask[k])sample(k,a,b)
  }
  const support=continuity(bvh,flag)
  for(const i of active){
    if(!c[i]||hits[i]<3||reason[i]&&reason[i]!=='spike')continue
    const coverage=smooth(.48,.88,sum[i]/total[i]),agreement=smooth(.32,.11,error[i]/sum[i])
    let span=0,near=Infinity,count=0
    for(const j of links[i]){
      if(!c[j]||dot(n,3*i,n,3*j)<.7)continue
      span+=dist(base,3*i,3*j);count++
      near=Math.min(near,Math.abs(d[j]-d[i]))
    }
    if(count<3)continue
    const radius=clamp(.9*span/count,.85,2.25)
    const clean=smooth(.35,.88,c[i])
    const prior=dot(offsets,3*i,direction,3*i)
    const suspect=!!reason[i]||near>.12*radius||Math.abs(prior-d[i])>.12
    trust[i]=coverage*agreement*clean
    if(suspect){
      const band=support(base,direction,i,d[i],radius)
      const evidence=band*clean*smooth(.28,.68,sum[i]/total[i])*smooth(.47,.22,error[i]/sum[i])
      trust[i]=Math.max(trust[i]*(reason[i]?band:smooth(.32,.12,near/radius)),evidence)
      if(reason[i]&&trust[i]<=.6)trust[i]=0
    }
    if(trust[i]>.5)report.corroborated++
    if(reason[i]==='spike'&&trust[i]>.6){
      reason[i]=undefined;report.recovered++
    }
  }
  // Regularized point-to-plane least squares, one scalar per vertex.
  // A diagonal prior anchors the exact vertex hits. A partial brush never
  // creates an artificial cliff in the solve; apply weights once afterwards.
  const step=d.slice(),diag=sum.slice().fill(0),rhs=diag.slice(),off=Array(count)
  const add=(i,j,k,x,y,z,goal,w)=>{
    if(!trust[i])return
    const a=x*w
    diag[i]+=a*x;rhs[i]+=a*goal
    const row=off[i]??=new Map()
    row.set(j,(row.get(j)??0)+a*y);row.set(k,(row.get(k)??0)+a*z)
  }
  for(const {a,b,c:k,aa,bb,cc,goal,weight} of rows){
    add(a,b,k,aa,bb,cc,goal,weight)
    add(b,k,a,bb,cc,aa,goal,weight)
    add(k,a,b,cc,aa,bb,goal,weight)
  }
  for(let pass=0;pass<8;pass++){
    let peak=0
    for(let k=0;k<active.length;k++){
      const i=active[pass%2?active.length-1-k:k]
      if(!off[i])continue
      const prior=.45*diag[i]+.2
      let r=rhs[i]+prior*d[i]
      for(const [j,a] of off[i])r-=a*step[j]
      const v=clamp(r/(diag[i]+prior),d[i]-.32,d[i]+.32)
      peak=Math.max(peak,Math.abs(v-step[i]))
      step[i]=v
    }
    if(peak<.0001)break
  }
  return {trust,step,report}
}
