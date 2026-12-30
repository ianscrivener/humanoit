import {Vector3} from 'three'
import {muscleDrive} from './calf-fibres.js'
import {lowerLeg} from './lower-leg.js'
import {shinBones,calfPeaks,paths,profile,insertionSteps} from './lower-leg-contours.js'
import {heelAttachment} from './lower-leg-heel.js'
import {posteriorSection,posteriorDepth} from './lower-leg-posterior.js'

// Original schematic cross sections, NOT segmentation data. Rows are
// stations (% ankle to knee), lateral and anterior offsets, then half axes
// in units of the fitted section. The two gastrocnemius heads end at
// different levels over a common, deeper soleus. No foot atlas required.
const shapes=[
  ...shinBones,
  ['muscle','Tibialis posterior','soleus',[
    [16,-.41,-.12,.035,.04],[37,-.04,-.062,.15,.16],[66,.09,.079,.175,.15],[87,.18,.035,.025,.036]]],
  ['muscle','Flexor hallucis longus','soleus',[
    [14,-.32,-.19,.04,.05],[32,.14,-.13,.165,.142],[56,.321,-.08,.158,.15],[74,.339,-.04,.032,.04]]],
  ['muscle','Flexor digitorum longus','soleus',[
    [12,-.57,-.15,.04,.05],[40,-.41,-.035,.16,.16],[68,-.325,.025,.14,.13],[81,-.31,.015,.056,.045]]],
  ['muscle','Soleus','soleus',paths.soleus],
  ['muscle','Gastrocnemius · medial head','gastro',paths.medial,calfPeaks.medial],
  ['muscle','Gastrocnemius · lateral head','gastro',paths.lateral,calfPeaks.lateral],
  ['muscle','Tibialis anterior','anterior',paths.anterior],
  ['muscle','Extensor digitorum longus','anterior',[
    [15,.399,.56,.051,.04],[43,.528,.428,.13,.217],[66,.527,.384,.149,.267],
    [79,.49,.337,.12,.218],[91,.455,.232,.053,.061]]],
  ['muscle','Fibularis longus','lateral',paths.outer],
  ['muscle','Fibularis brevis','lateral',[
    [10,.539,-.26,.034,.044],[27,.641,-.207,.139,.197],[45,.605,-.159,.077,.157],[63,.587,-.091,.034,.044]]],
  ['tendon','Achilles tendon and aponeurosis','achilles',paths.achilles],
  ['tendon','Tibialis anterior tendon','anterior',[
    [0,-.27,.757,.108,.06],[12,-.123,.807,.082,.051],[23,-.044,.787,.077,.056],[36,.092,.735,.038,.046]]],
  ['tendon','Extensor digitorum tendon','anterior',[
    [0,.116,.787,.13,.057],[14,.276,.69,.093,.051],[23,.354,.668,.059,.041],[34,.425,.604,.032,.04]]],
  ['tendon','Fibular tendons','lateral',[
    [0,.529,-.297,.103,.066],[9,.591,-.36,.087,.063],[22,.717,-.354,.071,.053],[34,.799,-.207,.047,.04]]],
  ['pad','Pre-Achilles fat pad','achilles',[
    [0,.018,-.48,.28,.13],[8,0,-.394,.364,.23],[18,.02,-.38,.309,.18],[27,0,-.307,.127,.071]]],
  ['pad','Medial subcutaneous fat','soleus',[
    [21,-.663,-.18,.045,.17],[43,-.794,-.114,.124,.296],[67,-.849,.012,.086,.286],
    [78,-.839,.071,.09,.234],[88,-.747,.095,.061,.153]]],
  ['pad','Lateral subcutaneous fat','lateral',[
    [31,.727,-.362,.051,.085],[51,.801,-.303,.093,.178],[68,.81,-.288,.089,.165],[83,.775,-.26,.052,.1]]]
]

const tau=Math.PI*2
const posterior=new Map(['medial','lateral','soleus','achilles'].map(key=>[paths[key],key]))
const peaks={soleus:calfPeaks.soleus,anterior:calfPeaks.anterior,lateral:calfPeaks.lateralShin}
const mix=(a,b,w)=>a+(b-a)*w

// Clip overlapping cross sections to a shared tangent. Rigid bones keep
// priority. The softer surface yields first near the interface, retaining
// the curved side away from its neighbour.
function separate(a,b){
  const dx=b.u-a.u,dz=b.v-a.v
  if(Math.abs(dx)>=a.w+b.w||Math.abs(dz)>=a.d+b.d)return
  const ax=dx/(a.w*a.w+b.w*b.w),az=dz/(a.d*a.d+b.d*b.d)
  const len=Math.hypot(ax,az)
  if(!len)return
  const x=ax/len,z=az/len,dist=dx*x+dz*z
  const ra=Math.hypot(a.w*x,a.d*z),rb=Math.hypot(b.w*x,b.d*z)
  const overlap=ra+rb+.008-dist
  if(overlap<=0)return
  const share=a.part.kind==='bone'?0:ra/(ra+rb)
  if(share)a.limits.push([x,z,Math.max(.006,ra-share*overlap)])
  b.limits.push([-x,-z,Math.max(.006,rb-(1-share)*overlap)])
}

function structure([kind,label,key,rows,peak=peaks[key]],levels,sign,layout,resolution){
  const layer=posterior.get(rows),count=layer?resolution:24
  if(layer){
    rows=layout.paths[layer]
    peak=layout.peaks[layer]??peak
  }
  const lo=Math.round(rows[0][0]),hi=rows.at(-1)[0]
  const n=(hi-lo+1)*count,faces=[]
  const positions=new Float32Array(3*(n+2))
  const part={kind,label,key,peak,layer,count,positions,activation:0,thickness:0}
  const uv=part.uv=new Float32Array(2*(n+2))
  for(let j=lo;j<=hi;j++){
    const start=(j-lo)*count
    levels.get(j).rings.push({part,start,base:profile(rows,Math.max(j,rows[0][0])),limits:[]})
    for(let i=0;i<count;i++){
      const a=start+i,b=start+(i+1)%count
      uv[2*a]=.5+.5*Math.cos(tau*i/count)
      uv[2*a+1]=(j-lo)/(hi-lo)
      if(j===lo)faces.push(n,a,b)
      if(j===hi)faces.push(n+1,b,a)
      else faces.push(a,a+count,b,b,a+count,b+count)
    }
  }
  uv.set([.5,0,.5,1],2*n)
  if(sign<0)faces.reverse()
  part.indices=new Uint32Array(faces)
  return part
}

// Intersect the displayed triangles with planes perpendicular to the tibia.
// The first positive hit along each ray is the cover, even at a bent knee.
// This also keeps the insertion on the back of a rotating heel, where the
// rest-pose ellipse does not approximate the skin well.
export function coverField(body,levels,index){
  const {triangles,anchor}=body,sign=index?-1:1,faces=[],v=new Vector3()
  const count=48,quarter=count/4
  const cos=Array.from({length:count},(_,i)=>Math.cos(i*tau/count))
  const sin=Array.from({length:count},(_,i)=>Math.sin(i*tau/count))
  for(const row of levels.values())row.cover=new Float32Array(count)
  for(let i=0;i<triangles.length;i+=3){
    const k=3*triangles[i]
    if(sign*anchor[k]>0&&anchor[k+1]<.6)faces.push(k,3*triangles[i+1],3*triangles[i+2])
  }
  const vertices=Uint32Array.from(new Set(faces))
  const local=new Float32Array(anchor.length)
  return function solve(p,{ankle,up,length,out,front}){
    for(const row of levels.values())row.cover.fill(Infinity)
    for(const k of vertices){
      v.fromArray(p,k).sub(ankle)
      local[k]=v.dot(out);local[k+1]=100*v.dot(up)/length;local[k+2]=v.dot(front)
    }
    for(let i=0;i<faces.length;i+=3){
      let a=faces[i],b=faces[i+1],c=faces[i+2]
      if(local[a+1]>local[b+1])[a,b]=[b,a]
      if(local[b+1]>local[c+1])[b,c]=[c,b]
      if(local[a+1]>local[b+1])[a,b]=[b,a]
      for(let j=Math.max(-insertionSteps,Math.ceil(local[a+1]));j<=98&&j<local[c+1];j++){
        const {cover,section:[cx,cz]}=levels.get(j)
        const d=j<local[b+1]?a:c
        const u=(j-local[a+1])/(local[c+1]-local[a+1])
        const w=(j-local[d+1])/(local[b+1]-local[d+1])
        const x=mix(local[a],local[c],u)-cx,z=mix(local[a+2],local[c+2],u)-cz
        const dx=mix(local[d],local[b],w)-cx-x,dz=mix(local[d+2],local[b+2],w)-cz-z
        // A segment contained in one half-plane cannot hit a ray in
        // the opposite half. Keep the axes and fall back to the full
        // fan for a radial cut or a range that wraps through angle zero.
        const area=x*dz-z*dx
        let first=0,last=count-1
        if(Math.abs(area)>1e-12){
          const eps=1e-10
          const above=z>eps&&z+dz>eps,below=z< -eps&&z+dz< -eps
          if(above)last=2*quarter
          if(below)first=2*quarter
          if(x< -eps&&x+dx< -eps){
            first=Math.max(first,quarter)
            last=Math.min(last,3*quarter)
          }else if(x>eps&&x+dx>eps){
            if(below)first=3*quarter
            if(above)last=quarter
          }
        }
        for(let r=first;r<=last;r++){
          const vx=cos[r],vz=sin[r],den=vx*dz-vz*dx
          const f=(x*vz-z*vx)/den
          if(!(f>=0&&f<=1))continue
          const hit=area/den
          if(hit>0&&hit<cover[r])cover[r]=hit
        }
      }
    }
  }
}

export function createLowerLegAnatomy(body,side,rest,resolution=48){
  const index=side==='right'?1:0
  const leg=lowerLeg(body,rest,index)
  if(!leg)throw Error('Lower leg anatomy requires a fitted leg with ankle and knee joints.')
  const {section,map}=leg
  const levels=new Map()
  for(let j=0;j<=98;j++)levels.set(j,{t:j/100,rings:[],section:section(j/100),cortex:section(j/100,true)})
  // The insertion uses the distal cross section at the ankle, evaluated first.
  for(let j=-1;j>=-insertionSteps;j--)levels.set(j,{t:j/100,rings:[],section:section(0)})
  const parts=shapes.map(spec=>structure(spec,levels,index?-1:1,leg.layout,resolution))
  for(const level of levels.values())level.posterior=posteriorSection(level)
  const heel=heelAttachment(leg)
  if(heel)parts.push(...heel.parts)
  const origin=new Vector3(),v=new Vector3()
  const solve=coverField(body,levels,index)
  function update(frame){
    const sample=leg.sample(frame,frame.dynamics?.loads??frame.footLoads)
    const {space,delta,support}=sample
    const state=frame.calfMotion?.[index]
    const drive=state?.drive??sample.drive
    const fibres=leg.fibres.update(drive,state?.glide)
    const {out,front,ankle,up,length}=space
    solve(leg.envelope(frame,space),space)
    for(const p of parts){
      p.activation=muscleDrive(drive,p.key,p.layer)
      if(p.key==='achilles'&&p.kind==='tendon')p.support=support
      if(p.key==='gastro')p.excursion=1000*delta[p.layer]
      p.pressure=p.kind==='pad'?p.activation:0
      p.thickness=Infinity
      p.ground=Infinity
    }
    heel?.update(frame,space)
    for(const {t,rings,section:[cx,cz,rx,rz],cortex,cover,posterior} of levels.values()){
      origin.copy(ankle).addScaledVector(up,t*length).addScaledVector(out,cx).addScaledVector(front,cz)
      for(let i=0;i<rings.length;i++){
        const r=rings[i],{part,base}=r
        const [u,z,w,d]=base,activity=part.activation
        if(part.layer){r.u=u;r.w=w;r.d=d;continue}
        const bulge=part.kind==='muscle'?activity*(.12-.24*Math.abs(t-part.peak)):0
        r.u=u;r.v=z;r.w=w*(1+bulge)
        r.d=d*(1+bulge-(part.kind==='pad'?.13*activity:0))
        // A deeper posterior muscle belly moves the centre of the
        // fitted section back, not the fibular shaft with it.
        if(part.kind==='bone'&&cortex){
          const [x0,z0,xs,zs]=cortex
          const shift=part.key==='fibula'?Math.max(0,-z0-.022*length):0
          r.u=(x0-cx+u*xs)/rx;r.v=(z0-cz+z*zs+shift)/rz
          r.w=w*xs/rx;r.d=d*zs/rz
        }
        if(part.key==='soleus'&&part.kind==='muscle')r.v-=.035*activity
        if(part.key==='anterior')r.v+=.032*activity
        r.limits.length=0
      }
      posterior?.(drive,cover,rz,state?.fullness??0,fibres)
      for(let i=0;i<rings.length;i++)if(!rings[i].part.layer){
        for(let k=0;k<i;k++)if(!rings[k].part.layer)separate(rings[k],rings[i])
      }
      for(const ring of rings){
        const {part,start:offset,u,v:z,w,d,limits}=ring
        const {count}=part
        const p=part.positions
        const cap=offset===0?6:3*(offset+count)===p.length-6?3:0
        if(t<0&&heel){
          const ankleRing=levels.get(0).rings.find(r=>r.part===part)
          for(let i=0;i<count;i++){
            const angle=tau*i/count
            heel.attach(v,p,3*(ankleRing.start+i),-t*100/insertionSteps,w*rx*Math.cos(angle),d*rz*Math.sin(angle))
            v.toArray(p,3*(offset+i))
            part.ground=Math.min(part.ground,v.y*1000)
          }
          if(cap)heel.insertion.toArray(p,p.length-cap)
          continue
        }
        for(let i=0;i<count+(cap?1:0);i++){
          const angle=tau*i/count
          const c=i===count?0:Math.cos(angle),s=i===count?0:Math.sin(angle)
          const x=w*c,y=d*s
          let f=1
          for(const [a,b,limit] of limits){
            const side=x*a+y*b
            if(side>limit*.79){
              const q=(side/limit-.79)/.21
              f=Math.min(f,limit*(1-.21*Math.exp(-q))/side)
            }
          }
          const h=(u+x*f)*rx,k=(part.layer?-posteriorDepth(ring,u+x,c,s):z+y*f)*rz
          const radius=Math.hypot(h,k)
          const bin=(1+Math.atan2(k,h)/tau)*cover.length
          const n=Math.floor(bin),r=mix(cover[n%cover.length],cover[(n+1)%cover.length],bin-n)
          const skin=Number.isFinite(r)?r:Math.min(rx,rz)
          const limit=Math.max(.002,skin-(frame.kneel?.0035:.002))
          const shrink=part.kind!=='bone'&&radius>limit-.004?(limit-.004*Math.exp(-(radius-limit+.004)/.004))/radius:1
          const j=i===count?p.length-cap:3*(offset+i)
          v.copy(origin).addScaledVector(out,h*shrink).addScaledVector(front,k*shrink).toArray(p,j)
          part.thickness=Math.min(part.thickness,1000*(skin-radius*shrink))
          part.ground=Math.min(part.ground,1000*p[j+1])
        }
      }
    }
  }
  return {map,parts,update,current:leg.current,skinLift:leg.skinLift}
}
