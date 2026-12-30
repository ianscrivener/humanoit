import {decodeBeardSites} from './beard-sites.js'
import {decodeLengths} from './strand-lengths.js'

// Small, editable groom fields in follicle space. No pixels, image locations
// or detector landmarks travel with a preset. Each half stores row-major
// triples of relative density and confidence-weighted tangent, in percent.
// x points outward on either side, y up. Brow coordinates follow the arch.
// Lower face coordinates are in neutral head millimetres relative to 1.6 m.
export const photoGrids={
  brow:{width:25,height:3,x0:0,x1:1,y0:-.7,y1:.7},
  mustache:{width:11,height:5,x0:0,x1:28,y0:-61,y1:-43},
  beard:{width:13,height:13,x0:0,x1:66,y0:-97,y1:-25}
}

export function normalizeGroomPhoto(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return null
  const fields={}
  for(const [key,{width,height}] of Object.entries(photoGrids)){
    const halves=value[key]
    if(halves===undefined)continue
    if(!Array.isArray(halves)||halves.length!==2)return null
    const pair=Array.from(halves,side=>{
      if(!Array.isArray(side)||side.length!==3*width*height)return null
      for(let i=0;i<side.length;i++){
        const n=side[i]
        if(!Number.isInteger(n)||(i%3?Math.abs(n)>100:n<0||n>200))return null
      }
      return side.slice()
    })
    if(!pair.some(Boolean)||pair.some((v,i)=>!v&&halves[i]!==null))return null
    fields[key]=pair
  }
  for(const layer of ['beard','mustache']){
    const key=layer+'Sites',field=value[key]
    if(field===undefined)continue
    if(!fields[layer]?.every(Boolean)||!decodeBeardSites(field))return null
    fields[key]={version:1,data:field.data.slice()}
    if(layer==='mustache'&&field.centerFill!==undefined){
      if(!Number.isFinite(field.centerFill)||field.centerFill<0||field.centerFill>100)return null
      fields[key].centerFill=field.centerFill
    }
  }
  // Sparse rows sorted by stable candidate ID. Each is a local density
  // multiplier, weighted direction, contributing view mask and lock ID.
  if(value.locks!==undefined){
    const rows=value.locks
    if(!Array.isArray(rows)||!rows.length||rows.length>5120)return null
    let prev=-1
    fields.locks=[]
    for(const row of rows){
      if(!Array.isArray(row)||row.length!==6||!Array.from(row).every(Number.isInteger))return null
      const [id,d,x,y,mask,lock]=row
      if(id<=prev||id>=5120||d<0||d>200||Math.hypot(x,y)>101||
        ![1,2,3,4,5].includes(mask)||lock<0||lock>=5120||
        (id<2560)!==(lock<2560)||(id<2560?mask&2:mask&4))return null
      prev=id
      fields.locks.push(row.slice())
    }
  }
  if(value.lengths!==undefined){
    const cuts=value.lengths
    if(!cuts||typeof cuts!=='object'||Array.isArray(cuts)||!Object.keys(cuts).length)return null
    fields.lengths={}
    for(const [layer,field] of Object.entries(cuts)){
      if(!(layer==='brow'?fields.locks:fields[layer+'Sites'])||!decodeLengths(layer,field))return null
      fields.lengths[layer]={version:1,data:field.data.slice()}
    }
  }
  return Object.keys(fields).length?fields:null
}

// Lift the measured x/y direction to the neutral skin triangle. Projecting
// a z=0 arrow onto a steep temple would shorten the lateral component twice.
function tangentDepth(anchor,{j,k,l},dx,dy){
  const a=anchor[k]-anchor[j],b=anchor[l]-anchor[j]
  const c=anchor[k+1]-anchor[j+1],d=anchor[l+1]-anchor[j+1]
  const det=a*d-b*c
  if(Math.abs(det)<1e-12)return 0
  const u=(d*dx-b*dy)/det,v=(a*dy-c*dx)/det
  return u*(anchor[k+2]-anchor[j+2])+v*(anchor[l+2]-anchor[j+2])
}

export function samplePhoto(look,region,side,x,y,id,anchor,root){
  if(look.faceFidelity!==true)return
  const field=sampleGrid(look,region,side,x,y)
  const rows=look.faceGroomPhoto?.locks
  if(region!=='brow'||!rows||!Number.isInteger(id))return field
  let l=0,r=rows.length
  while(l<r){
    const m=(l+r)>>1
    if(rows[m][0]<id)l=m+1
    else r=m
  }
  if(rows[l]?.[0]!==id)return field
  const [,d,u,v,views,lock]=rows[l],length=Math.hypot(u,v)
  const confidence=Math.min(1,length*.01)
  const label={source:'inferred',views,lock,confidence}
  const density=Math.min(2,(field?.density??1)*d*.01)
  const dx=length?u/length:1,dy=length?v/length:0
  const dz=anchor&&root?tangentDepth(anchor,root,dx*side,dy):0
  const scale=1/Math.hypot(1,dz)
  return {density,dx:dx*scale,dy:dy*scale,dz:dz*scale,confidence,label}
}

function sampleGrid(look,region,side,x,y){
  const a=look.faceGroomPhoto?.[region]?.[+(side>0)]
  if(!a||!Number.isFinite(x)||!Number.isFinite(y))return
  const {width,height,x0,x1,y0,y1}=photoGrids[region]
  const u=Math.max(0,Math.min(width-1,(x-x0)/(x1-x0)*(width-1)))
  const v=Math.max(0,Math.min(height-1,(y-y0)/(y1-y0)*(height-1)))
  const i=Math.min(width-2,Math.floor(u)),j=Math.min(height-2,Math.floor(v))
  const s=u-i,t=v-j,b=3*(j*width+i),r=width*3
  const interp=k=>.01*((1-t)*((1-s)*a[b+k]+s*a[b+3+k])+t*((1-s)*a[b+r+k]+s*a[b+r+3+k]))
  const density=interp(0),dx=interp(1),dy=interp(2),w=Math.hypot(dx,dy)
  // Interpolate vectors before normalization. Opposing evidence cancels
  // rather than flipping a stroke halfway across a cell.
  if(w<.001)return {density,dx:1,dy:0,confidence:0}
  return {density,dx:dx/w,dy:dy/w,confidence:Math.min(1,w)}
}
