import {Vector3} from 'three'
import {jawMatrix} from './dental-frame.js'

// A support line on the lingual side of each crown bounds a convex
// corridor for the soft tongue. Build it once per edited dentition.
const corridors=new WeakMap()
function corridor(shape){
  const cached=corridors.get(shape)
  if(cached)return cached
  const {positions:p,crowns}=shape
  const rows=[0,14].map(offset=>{
    const row=crowns.slice(offset,offset+14)
    return row.map(({start,end},i)=>{
      const a=row[Math.max(0,i-1)].start*3,b=row[Math.min(13,i+1)].start*3
      const dx=p[b]-p[a],dz=p[b+2]-p[a+2]
      const length=Math.hypot(dx,dz)
      const x=-dz/length,z=dx/length
      let bound=Infinity,tip=Infinity,slope=Infinity
      for(let k=3*start;k<3*end;k+=3){
        const d=x*p[k]+z*p[k+2],h=(offset?-1:1)*(p[k+1]-1.536)
        bound=Math.min(bound,d)
        slope=Math.min(slope,d+.43*h)
        tip=Math.min(tip,h)
      }
      return {x,z,bound,tip,slope}
    })
  })
  corridors.set(shape,rows)
  return rows
}

// Fraction of the available radius occupied by a point. A second,
// inclined support plane follows the slope of the back of each incisor.
function occupancy(planes,centre,point,upper){
  let ratio=0
  const y=(upper?1:-1)*(point.y-1.536)
  for(const {x,z,bound,tip,slope} of planes){
    // Gradually release the constraint beyond the tip during speech.
    const release=Math.max(0,tip-y-.00085)
    const slack=release*release/(release+.002)*(upper?1.78:.62)
    const origin=centre.x*x+centre.z*z
    const limit=Math.max(.002,Math.max(bound,slope-.43*y)+slack-origin-.00026)
    ratio=Math.max(ratio,(x*point.x+z*point.z-origin)/limit)
  }
  return ratio
}

function smooth(value){
  const x=Math.min(1,Math.max(0,value))
  return x*x*(3-2*x)
}

// Fit the animated tongue and the adjoining oral lining in the posed
// jaw frames. The source animation stays untouched. Both the viewport
// and the exported expression targets read the same fitted points.
export function tongueFit(head,points,[upper,lower],shape){
  const [roof,floor]=corridor(shape)
  const local=jawMatrix(head.layout.jaws[1],points).invert()
  const toUpper=upper.clone().invert().multiply(lower)
  const centre=new Vector3(0,1.536,.077)
  const top=centre.clone().applyMatrix4(toUpper.clone().invert())
  centre.x=top.x*.5
  const at=new Vector3(),raw=new Vector3()
  const motion=new Vector3(0,1.536,.111).applyMatrix4(toUpper)
  const slide=Math.hypot(motion.x,Math.max(0,motion.z-.111))
  const pressure=smooth((slide-.0003)/.007)
  const opening=(1-pressure)*smooth((1.536-motion.y-.003)/.010)
  // Contract only the outer part of a cross-section. The curve and
  // its first derivative are continuous where contact starts.
  function limit(p,band){
    centre.y=p.y
    top.copy(centre).applyMatrix4(toUpper)
    at.copy(p).applyMatrix4(toUpper)
    const r=Math.max(occupancy(floor,centre,p,false),occupancy(roof,top,at,true))
    const edge=r-(1-band)
    if(edge>0)p.lerp(centre,1-(1-band+band*edge/(band+edge))/r)
    return p
  }
  function constrain(p,id){
    const blend=smooth((head.layout.toothUV[2*id+1]-.30)/.10)
    if(!blend)return p
    raw.copy(p)
    return limit(p.applyMatrix4(local),.14).applyMatrix4(lower).lerp(raw,1-blend)
  }

  // Spread pressure across the connected lining to avoid pinching
  // the tongue against the throat on diagonal jaw excursions.
  const ring=connection(head.layout)
  let src=new Float32Array(points.length),dst=new Float32Array(points.length)
  const p=new Vector3()
  for(const {id} of ring)constrain(p.fromArray(points,id*3),id).toArray(src,id*3)
  for(let step=0;step<22;step++){
    for(const {id,group,w} of ring){
      const weight=.65*(w+pressure*(1-w))*(1-.28*opening)
      const start=3*id
      let x=0,y=0,z=0
      for(const j of group){
        x+=src[j];y+=src[j+1];z+=src[j+2]
      }
      const s=weight/group.length
      dst[start]=src[start]*(1-weight)+x*s
      dst[start+1]=src[start+1]*(1-weight)+y*s
      dst[start+2]=src[start+2]*(1-weight)+z*s
    }
    const temp=src;src=dst;dst=temp
  }
  // Restore fullness lost to smoothing, then check the boundary
  // again on both arches. Keep a smaller margin on the final pass.
  const inv=lower.clone().invert()
  return (p,id)=>{
    p.fromArray(src,3*id).applyMatrix4(inv)
    const height=smooth((p.y-1.51)/.015)
    p.x=centre.x+(p.x-centre.x)*(1+(.05+.125*height)*(1-pressure)*(1-.58*opening))
    p.z+=(.00155+.00033*height)*(1-pressure)
    if(head.faceFidelity===true&&opening>0){
      // As the palate releases, the upper surface flattens into a
      // shallow central groove. Preserve the underside, tip and throat.
      const tissue=smooth((head.layout.toothUV[2*id+1]-.368)/.052)
      const body=smooth((p.z-.066)/.015)*(1-smooth((p.z-.100)/.012))
      const dorsal=opening*tissue*body*smooth((p.y-1.532)/.015)
      const x=p.x-centre.x,groove=Math.exp(-x*x/.000009)
      p.y+=dorsal*(-.0035-.0012*groove+.006*smooth(Math.abs(x)/.016))
      p.x+=dorsal*x*.10
    }
    limit(p,.10)
    p.y-=.0007*(1-pressure)
    // The centre lifts and the flanks settle when no longer constrained by
    // the palate. Move the whole column together to preserve its thickness.
    const back=1-smooth((p.z-.068)/.034)
    const flank=(p.x-centre.x)/.016
    p.y+=opening*back*(.00046-0.00375*flank*flank)
    return p.applyMatrix4(lower)
  }
}

export function liningIndices(layout){
  return connection(layout).map(({id})=>id)
}

const layers=new WeakMap()
function connection(layout){
  const found=layers.get(layout)
  if(found)return found
  const {teeth,toothUV}=layout,adjacent=new Map()
  for(let j=0;j<teeth.length;j+=3){
    const tri=teeth.subarray(j,j+3)
    if(tri.some(i=>toothUV[i*2+1]>=.6))continue
    for(const i of tri){
      if(!adjacent.has(i))adjacent.set(i,new Set())
      for(const k of tri)if(k!==i)adjacent.get(i).add(k*3)
    }
  }
  const ring=[...adjacent.keys()].map(id=>{
    const v=toothUV[2*id+1]
    const w=1-.76*smooth((v-.365)/.155)
    return {id,group:[...adjacent.get(id)],w}
  })
  layers.set(layout,ring)
  return ring
}
