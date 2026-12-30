import {clamp,smooth} from '../math/mesh.js'
import {profile} from './lower-leg-contours.js'

const names=['medial','lateral','soleus']
const slices=64
const mix=(a,b,f)=>a+(b-a)*f

export function muscleDrive(drive,key,layer){
  if(key==='gastro'&&layer==='medial')return drive.medial??drive.gastro
  if(key==='gastro'&&layer==='lateral')return drive.lateralHead??drive.gastro
  return drive[key]??0
}

// A low-resolution material cage for each belly. Keep this in the pose
// pipeline, not in the optional inspector: installing a study pack or opening
// a viewport must never change a saved character, export or cached motion.
function fibre(id,section,{paths,peaks}){
  const path=paths[id],peak=peaks[id]
  const deep=id==='soleus'
  const lift=new Float32Array(slices+1),fascia=new Float32Array(slices+1)
  const lo=path[0][0]/100,hi=path.at(-1)[0]/100
  const rows=Array.from({length:slices+1},(_,i)=>{
    const t=i/slices,at=clamp(t,lo,hi)
    const [x,z,w,d]=profile(path,Math.min(at*100,path.at(-1)[0]))
    const [,,rx,rz]=section(at)
    const radius=Math.sqrt(rx*rz*w*d)
    const weight=smooth(lo,peak,t)*smooth(hi,peak,t)
    // Series extension moves the myotendinous junction. It vanishes
    // toward both the heel and the proximal attachment.
    const tendon=smooth(.065,lo,t)*smooth(peak+.045,lo,t)
    return {t,x,z,w,d,radius,weight,tendon,shift:0,scale:1,lift:0}
  })
  // Contract along the fibres. Distribute the change in length between
  // neighbouring stations, without moving the heel or the origin.
  function update(drive,glide){
    const effort=deep?drive.soleus:muscleDrive(drive,'gastro',id)
    const contraction=effort*(deep?.32:.36)
    const slide=(deep?-.32:1)*(.023*drive.slide+glide)
    const travel=drive[id+'Travel']??0
    for(const r of rows)r.shift=r.weight*(slide+contraction*(peak-r.t))+r.tendon*travel
    for(let i=0;i<=slices;i++){
      const r=rows[i],a=rows[Math.max(i-1,0)],b=rows[Math.min(i+1,slices)]
      const stretch=1+(b.shift-a.shift)/(b.t-a.t)
      // Cross-sectional area * length stays constant. Compare to the
      // neutral thickness at the material station now under this skin point.
      r.scale=1/Math.sqrt(clamp(stretch,.55,1.8))
    }
    let j=0
    for(let i=0;i<=slices;i++){
      const r=rows[i]
      while(j<slices-1&&rows[j+1].t+rows[j+1].shift<r.t)j++
      const a=rows[j],b=rows[j+1]
      const u=(r.t-a.t-a.shift)/(b.t+b.shift-a.t-a.shift)
      lift[i]=mix(a.radius*a.scale,b.radius*b.scale,u)-r.radius
    }
    // Spread stress along the fascia, not across the groove between
    // the heads. A wider second pass removes transverse rings where the
    // moving fascicles narrow abruptly into their attachments.
    for(let i=0;i<=slices;i++){
      const a=Math.max(0,i-2),b=Math.min(slices,i+2)
      fascia[i]=(lift[a]+lift[b]+4*(lift[Math.max(i-1,0)]+lift[Math.min(i+1,slices)])+6*lift[i])/16
    }
    const w=drive.medial!=null?3:0
    for(let i=0;i<=slices;i++){
      rows[i].lift=.5*fascia[i]+.25*(fascia[Math.max(i-w,0)]+fascia[Math.min(i+w,slices)])
    }
  }
  return {rows,deep,update}
}

// Interpolate the same moving sections for the detailed atlas and the
// schematic inspector. No per-vertex integrator and no advancing on a seek.
export function fibreSample(layer,t,key){
  const k=clamp(t,0,1)*slices,i=Math.min(slices-1,Math.floor(k))
  return mix(layer.rows[i][key],layer.rows[i+1][key],k-i)
}

export function calfFibres(section,length,points,area,layout){
  const layers=names.map(id=>fibre(id,section,layout))
  const links=[]
  for(const p of points){
    for(const layer of layers){
      const k=p.t*slices,i=Math.min(slices-1,Math.floor(k)),u=k-i
      const a=layer.rows[i],b=layer.rows[i+1]
      if(!a.weight&&!b.weight)continue
      // A broad deep soleus transmits more through its exposed margins.
      // The paired superficial heads push primarily along their own radii.
      const x=mix(a.x,b.x,u),z=mix(a.z,b.z,u)
      const w=mix(a.w,b.w,u),d=mix(a.d,b.d,u)
      const dx=(p.a-x)/(w+.22),dz=(p.b-z)/(d+.23)
      const gain=layer.deep?.46+.87*p.a*p.a:1.55
      const weight=gain*Math.exp(-.77*(dx*dx+dz*dz))
      if(weight>.002)links.push({p,a,b,u,weight})
    }
  }
  function update(drive,glide=0){
    for(const layer of layers)layer.update(drive,glide/length)
    return layers
  }
  function push(drive,glide){
    update(drive,glide)
    // A taut cord is more exposed as the adjacent bellies draw up.
    const loaded=drive.medial!=null
    const cord=drive.achilles*(loaded?.04+.07*(drive.gastro+drive.soleus):.048)
    const inner=.31+1.03*smooth(.08,.72,drive.medial??drive.gastro)
    const outer=.31+1.03*smooth(.08,.72,drive.lateralHead??drive.gastro)
    const medial=drive.medialTravel??0,lateral=drive.lateralTravel??0
    const iShift=.56*inner*medial,oShift=.56*outer*lateral
    const strap=1.5*drive.anterior
    // Only the superficial margins follow the two junctions here.
    // The deeper soleus already acts through the bulk displacement.
    const free=drive.free??1
    const contour=3.2*free
    const channel=.34+1.5*(drive.taut??drive.achilles)
    const shin=.27+1.13*drive.anterior
    const longus=drive.longus??drive.lateral,brevis=drive.brevis??drive.lateral
    // Dorsiflexion draws the strap taut even without a plant.
    const ankle=.29+1.33*drive.lateral+.72*(drive.reach??0)*(1-drive.lateral)
    const roll=3.27*(longus-brevis)
    const mm=length/400*free
    for(const p of points){
      const m=p.activeModes
      // These superficial margins ride *on* the bulk solution. Don't
      // subtract their low frequencies when swapping in a solid calf.
      const border=m.lip*mix(inner,outer,m.outerMix)+m.shift*mix(iShift,oShift,m.outerMix)
      p.mark=mm*p.margin*(border+m.channel*channel+m.tibial*shin+m.fibular*.32+strap*m.strap)
      p.mark+=mm*(p.margin*(3.66*m.longus*longus+3.08*m.brevis*brevis+m.rock*roll)+m.ankle*ankle)
      p.mark+=contour*p.size*(m.innerRim*medial+m.outerRim*lateral)
      p.lift=p.size*(m.planes+m.front*drive.anterior+m.side*drive.lateral+m.cord*cord)
      if(loaded){
        p.lift+=p.size*(m.inner*drive.medial+m.outer*drive.lateralHead+m.deep*drive.soleus)
        p.lift+=p.belly*(p.a*drive.out+p.b*drive.front)
      }
    }
    // A low soleus insertion can reach the ankle. Blend its moving
    // field out at the same boundary as the other loaded contours.
    for(const {p,a,b,u,weight} of links)p.lift+=(loaded?p.fade:1)*weight*mix(a.lift,b.lift,u)
    // Redistribute under the fascia. Do not turn a local contraction into
    // net inflation, even on meshes with very uneven sampling.
    let flux=0,skin=0
    for(const p of points){flux+=p.flux*p.lift;skin+=p.flux*p.mark}
    for(const p of points){
      p.mark-=p.balance*skin/area
      p.lift+=p.mark-p.balance*flux/area
    }
  }
  return {update,push}
}
