import { Vector3 } from 'three'

export const TAU = Math.PI * 2
const sin = Math.sin, cos = Math.cos, min = Math.min, max = Math.max
export function smooth(a,b,t) {
  t=max(0,min(1,(t-a)/(b-a)))
  return t*t*(3-2*t)
}
const rays=80, levels=32, rows=levels+3
const sx=Float64Array.from({length:rays},(_,i)=>sin(i*TAU/rays))
const sz=Float64Array.from({length:rays},(_,i)=>cos(i*TAU/rays))
const invCos=Float64Array.from({length:rays/2-1},(_,i)=>1/cos((i+1-rays/4)*TAU/rays))
const V=()=>new Vector3()
const get=(p,i)=>V().fromArray(p,3*i)

// The neutral coordinates identify connected surfaces by topology, independent
// of height, shape and pose. Edges are stored once, not once per triangle.
function edges(body,long) {
  const {anchor,triangles}=body
  const seen=new Set(), trunk=[],arms=[],ids=[]
  const zone=new Uint8Array(anchor.length/3)
  for(let i=0;i<zone.length;i++){
    const x=Math.abs(anchor[3*i]),y=anchor[3*i+1]
    if(x<.226 && y>(long?.035:.245) && y<1.271) zone[i]=1
    else if(x>.233 && y>.72 && y<1.275) zone[i]=2
    if(zone[i])ids.push(i)
  }
  for(let i=0;i<triangles.length;i+=3)for(let j=0;j<3;j++){
    const a=triangles[i+j],b=triangles[i+(j+1)%3]
    if(!zone[a]||zone[a]!==zone[b])continue
    const k=min(a,b)*zone.length+max(a,b)
    if(seen.has(k))continue
    seen.add(k)
    ;(zone[a]===1?trunk:arms).push(a,b)
  }
  return {trunk:Int32Array.from(trunk),arms:Int32Array.from(arms),ids:Int32Array.from(ids)}
}

// Sample the body's actual waist measurement through its barycentric cuts.
// The hem follows the average heading of the thighs rather than world down.
function guide(m,bones,length,long) {
  const {positions:p,joints:j}=m
  const waist=m.tapes.waist.samples.map(([i,k,l,a,b,c])=>get(p,i).multiplyScalar(a).addScaledVector(get(p,k),b).addScaledVector(get(p,l),c))
  const top=waist.reduce((v,x)=>v.add(x),V()).multiplyScalar(1/waist.length)
  const up=V()
  for(let i=0;i<waist.length;i++)up.add(waist[i].clone().sub(top).cross(waist[(i+1)%waist.length].clone().sub(top)))
  up.normalize()
  const l=get(j,bones.thigh_l),r=get(j,bones.thigh_r)
  const hip=l.clone().lerp(r,.5)
  const knee=get(j,bones.calf_l).lerp(get(j,bones.calf_r),.5)
  if(up.dot(top.clone().sub(hip))<0)up.negate()
  const scale=max(.74,min(1.28,m.stature/174))
  top.addScaledVector(up,.0115*scale)
  const finish=long?knee.clone().lerp(get(j,bones.foot_l).lerp(get(j,bones.foot_r),.5),.535+.389*length):hip.clone().lerp(knee,.523+.126*length)
  const shin=hip.clone().sub(knee).normalize()
  const flex=long?0:1-smooth(.20,.92,up.dot(shin))
  const bottomUp=long?V().set(0,1,0):up.clone().lerp(shin,.715-.135*flex).normalize()
  const side=l.clone().sub(r).normalize()
  const axis=top.clone().sub(finish)
  // Intermediate pleat rings belong to a pencil of planes. The shared axis
  // stays outside the pattern even on a bent hip, so the rings cannot invert.
  const d0=axis.dot(up),d1=axis.dot(bottomUp)
  const span=top.distanceTo(hip)+hip.distanceTo(finish)
  const mid=top.distanceTo(hip)/max(.001,span)
  const offset=hip.clone().sub(top.clone().lerp(finish,mid))
  function frame(t,out) {
    const {n,x,z,o}=out
    n.copy(up).lerp(bottomUp,t).normalize()
    z.crossVectors(side,n).normalize()
    x.crossVectors(n,z).normalize()
    const s=t*d1/((1-t)*d0+t*d1)
    o.copy(top).lerp(finish,s)
    const bend=sin(Math.PI*t)*.86
    o.addScaledVector(offset,bend).addScaledVector(n,-bend*offset.dot(n))
    return out
  }
  return {frame,top,finish,span,scale,up,bottomUp,flex,seat:long?1-smooth(.22,.9,up.dot(shin)):0}
}

export const basis=()=>({n:V(),x:V(),z:V(),o:V()})
export function makeFit(body,bones,long=false) {
  const {trunk,arms,ids}=edges(body,long)
  const count=body.anchor.length/3
  const first=new Float64Array(count),step=new Float64Array(count),split=new Uint8Array(count)
  const planes=Array.from({length:rows},basis)
  const supports=new Float64Array(rows*rays)
  const cut=new Float64Array(rows*rays),stop=new Float64Array(rows*rays)
  const base=new Float64Array(rows*rays),limit=new Float64Array(rows*rays)
  const temp=new Float64Array(rows*rays)

  function update(m,length,volume=0) {
    const profile=guide(m,bones,length,long),p=m.positions
    const {scale,top,finish,up,bottomUp}=profile
    stop.fill(2)
    supports.fill(-1)
    for(let j=0;j<rows;j++)profile.frame(j/levels,planes[j])
    // The intersection planes vary linearly before normalisation. Each
    // vertex therefore changes side at most once, so an edge only needs
    // testing on the handful of rings between its endpoints' sign changes.
    for(let k=0;k<ids.length;k++){
      const i=ids[k],q=3*i
      const a=first[i]=(p[q]-top.x)*up.x+(p[q+1]-top.y)*up.y+(p[q+2]-top.z)*up.z
      const b=(p[q]-finish.x)*bottomUp.x+(p[q+1]-finish.y)*bottomUp.y+(p[q+2]-finish.z)*bottomUp.z
      const d=step[i]=(b-a)/levels
      const changes=(a>0)!==(a+(rows-1)*d>0)
      split[i]=changes?min(rows,max(1,d>0?Math.floor(-a/d)+1:Math.ceil(-a/d))):rows
    }
    function intersect(a,b,low,high,hand) {
      for(let j=low;j<high;j++){
        const start=j*rays,{x,z,o}=planes[j]
        const da=first[a]+j*step[a],db=first[b]+j*step[b]
        if((da>0)===(db>0))continue
        const w=da/(da-db),v=1-w,l=3*a,h=3*b
        const u=p[l]*v+p[h]*w-o.x,y=p[l+1]*v+p[h+1]*w-o.y,q=p[l+2]*v+p[h+2]*w-o.z
        const right=x.x*u+x.y*y+x.z*q, front=z.x*u+z.y*y+z.z*q
        if(!hand) {
          for(let i=0;i<rays;i++)supports[start+i]=max(supports[start+i],sx[i]*right+sz[i]*front)
        } else {
          const distance=Math.sqrt(right*right+front*front)
          if(distance>.39)continue
          const ray=Math.round(Math.atan2(right,front)*rays/TAU)+rays
          for(let d=-3;d<=3;d++){
            const id=start+((ray+d)%rays)
            stop[id]=min(stop[id],distance-(long?.021:.012)*scale+.0023*d*d)
          }
        }
      }
    }
    for(const part of [trunk,arms])for(let k=0;k<part.length;k+=2){
      const a=part[k],b=part[k+1]
      const lo=min(split[a],split[b]),hi=max(split[a],split[b])
      if((first[a]>0)===(first[b]>0)){
        if(lo<hi)intersect(a,b,lo,hi,part===arms)
      }else{
        intersect(a,b,0,lo,part===arms)
        if(hi<rows)intersect(a,b,hi,rows,part===arms)
      }
    }
    for(let j=0;j<rows;j++){
      const start=j*rays
      // In a deep squat the outer-thigh cross section can peak between two
      // cuts. Add local ease there while preserving the original standing hem.
      const squat=smooth(.71,1,profile.flex)*smooth(.05,.21,j/levels)*smooth(.87,.59,j/levels)
      const seam=(long?.01:.00625+.011*squat)*scale
      // Intersection of the support half-spaces encloses both legs, including
      // the gap between them, without shrinking into the body between samples.
      for(let i=0;i<rays;i++){
        let radius=2
        for(let k=0;k<invCos.length;k++){
          const id=(i+k+1+3*rays/4)%rays
          radius=min(radius,(supports[start+id]+seam)*invCos[k])
        }
        cut[start+i]=max(.043,radius)
      }
    }
    // Extend the hand limit a few rings beyond the fingertips. Without this
    // falloff a fold can double back as it regains its full depth at a fingertip.
    for(let j=0;j<rows;j++)for(let d=0;d<2;d++){
      const dir=d===0?1:-1
      let k=j*rays+(d===0?0:rays-1)
      let prev=stop[j*rays+(d===0?rays-1:0)]
      for(let i=0;i<rays+8;i++){
        if(i===rays)k-=rays*dir
        prev=stop[k]=min(stop[k],prev+.009*scale)
        k+=dir
      }
    }
    for(let k=rays;k<stop.length;k++)stop[k]=min(stop[k],stop[k-rays]+.007*scale)
    for(let k=stop.length-rays-1;k>=0;k--)stop[k]=min(stop[k],stop[k+rays]+.007*scale)
    // Hang from the widest section above each point and let the pleats
    // open gradually. The hand envelope compresses the fold before its lip.
    for(let i=0;i<rays;i++){
      let last=0
      const angle=i*TAU/rays
      const front=profile.flex*smooth(.04,.79,sz[i])
      const rear=profile.flex*smooth(.12,-.79,sz[i])
      for(let j=0;j<rows;j++){
        const k=j*rays+i,t=j/levels
        const lower=smooth(.28,.85,t)
        // Deep hip flexion shortens the front and draws the cloth across the
        // thighs. The skirt can turn inward there and fall clear at the back.
        const drop=max(cut[k],last-(.00026+.016*front)*scale)
        last=drop
        const roll=.009*sin(4*angle+.5+2.4*t)+.006*cos(8*angle+1-3*t)+.003*sin(11*angle-.1)
        const flare=scale*((.004*lower+(.026+(long?.035+.035*volume:0))*t*t*t+roll*smooth(.37,1,t))*(1-.94*front)+.034*rear*smooth(.52,1,t))
        const space=stop[k]
        const expansion=long?smooth(.009,.051,(space-cut[k])/scale):0
        const bodyRadius=cut[k]+(.0012+(long?.012*expansion*smooth(.29,.52,t)+.027*profile.seat*smooth(.09,.25,t):0))*scale
        const r=max(bodyRadius,drop+flare)
        base[k]=min(r,max(bodyRadius,space-.019*scale*lower))
        limit[k]=min(((long?.054+.021*volume:.037)-.024*front)*scale,max(.0038*scale,.88*(space-base[k])))
      }
    }
    for(let pass=0;pass<3;pass++){
      for(let k=0;k<base.length;k++){
        const j=k%rays
        const l=k+(j===0?rays-1:-1),r=k+(j===rays-1?1-rays:1)
        const a=k>=rays?k-rays:k,b=k+rays<base.length?k+rays:k
        temp[k]=max(cut[k],base[k]*.38+.19*(base[l]+base[r])+.12*(base[a]+base[b]))
      }
      base.set(temp)
      for(let k=0;k<limit.length;k++){
        const j=k%rays
        const l=k+(j===0?rays-1:-1),r=k+(j===rays-1?1-rays:1)
        const a=k>=rays?k-rays:k,b=k+rays<limit.length?k+rays:k
        temp[k]=min(limit[k]+.00035,limit[k]*.36+.16*(limit[l]+limit[r]+limit[a]+limit[b]))
      }
      limit.set(temp)
    }
    return profile
  }
  function radial(t,a,gather) {
    const row=max(0,min(rows-1.0001,t*levels)),j=row|0,b=row-j
    const col=(a*rays/TAU+rays*2)%rays,i=col|0,u=col-i
    const l=j*rays+i,r=i===rays-1?l-rays+1:l+1
    const x=base[l]+(base[r]-base[l])*u
    const y=base[l+rays]+(base[r+rays]-base[l+rays])*u
    const lo=limit[l]+(limit[r]-limit[l])*u
    const hi=limit[l+rays]+(limit[r+rays]-limit[l+rays])*u
    return x+(y-x)*b+gather*(lo+(hi-lo)*b)
  }
  return {update,radial}
}
