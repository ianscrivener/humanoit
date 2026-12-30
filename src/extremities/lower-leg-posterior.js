import {smooth} from '../math/mesh.js'
import {fibreSample,muscleDrive} from './calf-fibres.js'

// The posterior compartment is a stack, not four independent ellipses.
// In each transverse plane the outer face of soleus and the deep faces of
// both heads follow the same curved sheet. Below the bellies the exposed
// sheet narrows into the free tendon. All coordinates are in fitted radii.
export function posteriorSection(level){
  const {t,rings}=level
  const sheet=rings.find(r=>r.part.layer==='achilles')
  const medial=rings.find(r=>r.part.layer==='medial')
  const lateral=rings.find(r=>r.part.layer==='lateral')
  const soleus=rings.find(r=>r.part.layer==='soleus')
  const pad=rings.find(r=>r.part.kind==='pad'&&r.part.key==='achilles')
  if(!sheet&&!medial&&!lateral&&!soleus)return
  const proximal=smooth(.8,.94,t)
  const bend=.32*smooth(.13,.39,t)*smooth(.93,.6,t)
  const rear=sheet?-sheet.base[1]:.318-.046*Math.sin(Math.PI*proximal)
  const thickness=sheet?.base[3]??0
  // Store the interface even above the visible end of the sheet.
  const deep=rings.filter(r=>r.part.kind==='muscle'&&!r.part.layer&&r.part.key==='soleus')
  const surface={mid:rear,half:thickness,curve:bend,deep}
  const both=medial&&lateral
  const seam=both?(medial.base[0]+medial.base[2]+lateral.base[0]-lateral.base[2])/2:0
  const heads=[medial,lateral].filter(Boolean)
  for(const r of [...heads,soleus,sheet])if(r)r.surface=surface
  return (drive,cover,rz,fullness,fibres)=>{
    surface.mid=rear+.032*drive.soleus*smooth(.2,.45,t)*smooth(.86,.63,t)
    if(sheet&&Number.isFinite(cover[36])){
      const follow=smooth(.23,.035,t)
      surface.mid+=follow*((cover[36]-.008)/rz-surface.mid)
    }
    if(pad){
      // Let the pre-Achilles pad yield to the moving cord.
      const back=Math.min(-pad.v+pad.d,surface.mid-thickness-.019)
      const front=Math.min(-pad.v-pad.d,back-.018)
      pad.d=(back-front)/2;pad.v=-(front+back)/2
    }
    if(soleus){
      soleus.w=soleus.base[2]
      soleus.d=soleus.base[3]*(fibreSample(fibres[2],t,'scale')+.025*fullness)
    }
    for(const r of heads){
      const sign=r===medial?-1:1
      const [x,,width,depth]=r.base
      // Keep the inner margins together while the two bellies widen
      // independently. Shift fullness up the leg during shortening.
      const phase=(t-r.part.peak)/.14
      const full=muscleDrive(drive,'gastro',r.part.layer)*(1-.28*phase*phase)
      const edge=sign*x+width+.022*Math.max(0,full)
      const inner=Math.max(sign*x-width,sign*seam+.006)
      r.u=sign*(edge+inner)/2
      r.w=(edge-inner)/2
      const fibre=fibres[r===medial?0:1]
      r.d=depth*(fibreSample(fibre,t,'scale')+.04*fullness)
    }
  }
}

// A transverse dome with a flat contact side. The soleus wraps forward
// on both margins; the two superficial bellies taper obliquely onto the
// rear of the sheet, leaving the central and lower fascia visible.
export function posteriorDepth(r,x,c,s){
  const {mid,half,curve}=r.surface
  const z=mid-curve*x*x
  const layer=r.part.layer
  if(layer==='achilles')return z-half*s
  if(layer==='soleus'){
    let depth=z-half-.009-2*r.d*((1+s)*.5)**1.55*(1-.39*c*c)
    // Curve the deep face around the flexors. Their parabolic supports
    // bound the ellipses without a discontinuity at the lateral margins.
    for(const q of r.surface.deep){
      const u=(x-q.u)/q.w
      const limit=-q.v+q.d*(1-.5*u*u)+.012
      if(depth<limit+.035)depth=limit+.035*Math.exp((depth-limit)/.035-1)
    }
    return depth
  }
  const tilt=layer==='medial'?-.13:.11
  return z+half+.009+2*r.d*((1-s)*.5)**1.75*(1-.32*c*c+tilt*c)
}
