import {digitNormals} from './smoothing.js'
import {clamp,smooth} from '../math/mesh.js'
import {footCageMap} from './foot-anatomy-map.js'
import {residualFrame} from './foot-residual.js'

// Footsie 2's shape operators in local millimetres. The origin is below
// the ankle, positive x points to the little toe on either foot.
const centres=[141,146,142,134,119]
const roots=[125.3,125.2,125.7,120.7,112.8]
const tips=[172,171,162,150,138]
const radii=[8.5,6.2,5.3,4.6,4.8]
const bell=(d,r)=>Math.exp(-.5*d*d/(r*r))

const ray=(x,nx,digit)=>x<-24&&nx<0?0:x>44&&nx>0?4:digit
export function toeBaseSample(x,y,z,nx,nz,j,end,room,nail){
  if(z<96||z>165||y<.5||y>32||nail>=1)return
  if(j<0)return
  const exposed=x<-24&&nx<0||x>44&&nx>0
  const flank=nx*smooth(.1,.78,Math.abs(nx))*smooth(.84,.35,Math.abs(nz))
  const mask=smooth(.5,5,y)*smooth(32,19,y)*(1-nail)
  const falloff=bell(z-centres[j],radii[j])*smooth(end-6,end-13,z)
  const width=flank*mask*falloff*(exposed?(j===0?1.35:1.1):.84*room*smooth(roots[j],centres[j],z))

  // A short oblique roll across the fifth joint changes the tangency of
  // the ball and toe. Widening either side alone leaves a pointed notch.
  const t=z-118.15,h=y-10.46-.9*t
  const roll=smooth(43,48,x)*smooth(1,4.8,y)*smooth(19,14,y)*smooth(101,108,z)*
    smooth(133,126,z)*(1-nail)*bell(t,3.56)*bell(h,2.9)
  if(!width&&!roll)return
  return {width,x:1.85*roll,y:(-.12-.033*t)*roll,z:(-.12+.29*t)*roll}
}

export function registeredToeBase(data,side,fit){
  if(fit[side].toeBase)return fit[side].toeBase
  const map=footCageMap(data,fit,side),records=[]
  const {position:p,normal:n,functional,ref,toe}=fit
  const {plates,joints}=fit[side]
  const span=1000*Math.hypot(joints[6]-joints[3],joints[8]-joints[5])
  for(let i=0;i<map.length;i++){
    const k=i*3,x=p[k],y=p[k+1],z=p[k+2]
    const j=ray(x,n[k],toe[i]-1)
    if(j<0)continue
    const delta=toeBaseSample(x,y,z,n[k],n[k+2],j,
      plates[j].center[2],functional[9*i+8],ref[4*i+3])
    if(!delta)continue
    // Yield near the fourth web, as in the lab's pre-contact sculpt.
    const web=clamp((4.55-Math.abs(x-37.8+.18*(y-10)))/2.95,0,1)
    const arc=clamp((z-120)/4,0,1)*clamp((130.75-z)/4.55,0,1)
    const depth=clamp(y/4,0,1)*clamp((20-y)/6,0,1)
    delta.width*=1-smooth(0,1,web*arc*depth)
    records.push({k:map[i]*3,...delta})
  }
  return {records,span}
}

// Other identities use their native, unposed template. Bind once, before
// edits, so the field cannot slide across a toe as the controls change.
function native(data,site){
  const {anchor:p,jointBase:j}=data
  const ankle=site.root,ball=site.bone('ball')
  const {sin,cos,length}=residualFrame(j,ankle,ball)
  const n=digitNormals(data),records=[],scale=121/(length*.01)
  for(const {k,parts} of site.vertices){
    if(p[k+1]>.045||data.nailMask?.[k/3])continue
    const dx=p[k]-j[3*ankle]*.01,dz=p[k+2]-j[3*ankle+2]*.01
    const x=site.sign*(dx*cos-dz*sin)*scale,z=(dx*sin+dz*cos)*scale
    const nx=site.sign*(n[k]*cos-n[k+2]*sin),nz=n[k]*sin+n[k+2]*cos
    let digit=-1,share=0
    for(const [d,w] of parts)if(w>share){digit=d;share=w}
    const id=ray(x,nx,digit)
    if(id<0)continue
    const delta=toeBaseSample(x,p[k+1]*scale,z,nx,nz,id,tips[id],smooth(.35,.9,share),0)
    if(delta)records.push({k,...delta})
  }
  return {records,span:121}
}

export function applyToeBase(data,site,c,positions,joints,fit){
  const frame=residualFrame(joints,site.root,site.bone('ball'))
  if(!frame)return
  if(!site.toeBase||site.toeBase.fit!==fit){
    const field=fit?registeredToeBase(data,site.sign===1?'left':'right',fit):native(data,site)
    site.toeBase={fit,...field}
  }
  const {records,span}=site.toeBase
  const {sin,cos,length}=frame
  const unit=.01*length/span
  const fill=c.toeBaseFullness*unit,curve=c.littleToeCurve*unit
  for(const {k,width,x,y,z} of records){
    const u=site.sign*(width*fill+x*curve),v=z*curve
    positions[k]+=cos*u+sin*v
    positions[k+1]+=y*curve
    positions[k+2]+=cos*v-sin*u
  }
}
