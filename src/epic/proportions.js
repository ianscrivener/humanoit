import {clamp,extent,normals,smooth} from '../math/mesh.js'
import {footProportions,footProfile} from './foot-profile.js'
import {sharedControl,splitArms} from './arm-controls.js'
import {readMeasures} from './tapes.js'

// Relative to the fitted identity, before posing. Linear dimensions are
// percentages, landmark shifts are millimetres in the standing bind frame.
export const primaryProportions=[
  ['head','Head size',-12,35],['headWidth','Head width',-15,20],['neck','Neck width',-32,20],
  ['shoulderY','Shoulder height',-60,30,'mm'],['shoulder','Shoulder span',-22,18],
  ['underarm','Underarm fullness',-8,16,'mm'],['arm','Arm length',-20,25],['upper','Upper arm width',-30,30],
  ['lower','Forearm width',-30,30],['hand','Hand size',-26,20],
  ['chestSide','Upper rib flare',-8,24,'mm'],['chest','Rib width',-24,28],['waist','Waist width',-30,30],['hip','Hip width',-22,32],
  ['pelvisY','Pelvis height',-55,65,'mm'],['kneeY','Knee height',-50,55,'mm'],
  ['thigh','Thigh width',-22,30],['knee','Knee width',-25,25],
  ['calf','Calf width',-30,30],['ankle','Ankle width',-25,30],['foot','Foot size',-22,20],
  ['ribDepth','Rib depth',-25,30],['waistDepth','Waist depth',-25,30],
  ['seatDepth','Hip depth',-20,30],['legDepth','Thigh depth',-22,30],['shinDepth','Shin depth',-25,30],
  ['headZ','Head forward',-45,45,'mm'],['ribZ','Chest forward',-40,40,'mm'],
  ['waistZ','Waist forward',-36,36,'mm'],['seatZ','Hips forward',-40,40,'mm'],
  ['kneeZ','Knees forward',-40,40,'mm'],['ankleZ','Ankles forward',-30,30,'mm']
].map(([id,label,min,max,unit='%'])=>({id,label,min,max,unit,step:1,default:0}))

export const proportions=[...primaryProportions,...footProportions]

// Existing fits (including rigged saves) rely on the original arm mask.
// Only start a new mapping when there is no authored proportion field.
export function editProportions(detail){
  const values=detail.proportions??={}
  if(!Object.keys(values).length)detail.proportionVersion=2
  return values
}

export function checkProportions(values){
  if(!values||typeof values!=='object'||Array.isArray(values))throw Error('Invalid body proportions')
  for(const [key,v] of Object.entries(values)){
    const id=sharedControl(key)
    const field=proportions.find(p=>p.id===id)
    if(!field||!Number.isFinite(v)||v<field.min||v>field.max)throw Error('Invalid body proportion '+key)
  }
}

const mix=(x,y,t)=>x+(y-x)*t
// Piecewise smooth changes across neighbouring anatomical stations. Keep
// the crown and soles fixed and taper each limb into the common trunk.
export function proportionField(data,rest,settings,version=2){
  const pair=splitArms(settings)
  if(!pair)return field(data,rest,settings,version)
  const left=field(data,rest,pair.left,version),right=field(data,rest,pair.right,version)
  const warp=(p,i,anchor,unit)=>(p[i]<0?right:left)(p,i,anchor,unit)
  // Local contours historically measure both arm profiles against the left
  // bind joints. Keep that exact reference for the right profile, transformed
  // with the right settings, so changing left reach cannot move right edges.
  const reference=rest.joints.slice()
  const rightFrame={}
  for(const name of ['upperarm_l','lowerarm_l','hand_l']){
    const i=data.jointNames.indexOf(name)*3
    if(i<0)continue
    right(reference,i,data.jointBase,data.jointBase ? .01 : 1)
    rightFrame[name]=Array.from(reference.subarray(i,i+3))
  }
  return Object.assign(warp,{rightFrame})
}

function field(data,rest,settings,version){
  const fitFoot=footProfile(rest,data,settings)
  const v=Object.fromEntries(primaryProportions.map(p=>[p.id,(settings[p.id]??0)/(p.unit==='mm'?1000:100)]))
  const joint=name=>{
    const k=data.jointNames.indexOf(name)*3
    return Array.from(rest.joints.subarray(k,k+3))
  }
  const [,hy,hz]=joint('head'),top=extent(rest.positions)[1]
  const [ax,ay,az]=joint('upperarm_l'),[ex,ey,ez]=joint('lowerarm_l'),[wx,wy,wz]=joint('hand_l')
  const [px,py]=joint('thigh_l'),[kx,ky]=joint('calf_l'),[fx,fy,fz]=joint('foot_l')
  const mid=(py+ay)*.5
  const neckBase=hy-.082
  function segment(x,y,z,dx,dy,dz){
    return clamp((x*dx+y*dy+z*dz)/(dx*dx+dy*dy+dz*dz),0,1)
  }
  function warp(a,i,anchor=a,unit=1){
    const side=Math.sign(a[i]),x=Math.abs(a[i]),y=a[i+1],z=a[i+2]
    const leg=smooth(py,py-.16,y),foot=smooth(fy+.1,fy,y)
    const shin=smooth(ky+.13,ky-.08,y),knee=smooth(fy,ky,y)
    const waist=smooth(py,mid,y),chest=smooth(mid,ay-.07,y),neck=smooth(ay-.02,hy-.06,y)
    const skull=smooth(neckBase,hy,y)
    const torso=mix(mix(v.hip,v.waist,waist),v.chest,chest)
    const depth=mix(mix(v.seatDepth,v.waistDepth,waist),v.ribDepth,chest)
    const forward=mix(mix(v.seatZ,v.waistZ,waist),v.ribZ,chest)
    const legX=mix(mix(fx,kx,knee),px,smooth(ky,py,y))
    const width=mix(mix(v.ankle,v.calf,smooth(fy,ky-.16,y)),v.knee,smooth(ky-.16,ky,y))
    const legWidth=mix(width,v.thigh,smooth(ky,py-.2,y))
    const shift=mix(v.kneeY*knee,v.pelvisY,smooth(ky,py,y))
    const up=mix(shift,v.shoulderY,smooth(py,ay,y))
    const collar=smooth(ay-.13,ay+.04,y)
    const frame=mix(v.neck,v.shoulder,smooth(ax*.25,ax,x))
    let X=x+mix(x*mix(torso,frame,collar),(x-legX)*legWidth*smooth(0,px*.65,x),leg)
    let Y=y+up
    let Z=z+mix(z*mix(depth,v.neck,neck)+forward,
      z*mix(v.legDepth,v.shinDepth,shin)+mix(v.ankleZ,v.kneeZ,knee)*smooth(py,ky,y),leg)
    X=mix(X,fx+(x-fx)*(1+v.foot),foot)
    Z=mix(Z,fz+v.ankleZ+(z-fz)*(1+v.foot),foot)
    X=mix(X,x*(1+v.head+v.headWidth),skull)
    // Distribute the extra head height down the spine instead of
    // compressing a short band at the base of the skull.
    const skullLine=hy-.055
    Y=mix(Y,y+(Math.max(y,skullLine)-top)*v.head,smooth(ay-.04,skullLine,y))
    // Allow a rounded cap instead of a hard corner at the deltoid.
    Y+=Math.min(0,v.shoulder)*.07*smooth(ax*.47,ax+.04,x)*smooth(ay-.03,ay+.065,y)
    Z=mix(Z,z+(z-hz)*v.head+v.headZ,smooth(ay-.04,hy-.012,y))
    // The fingertips hang at pelvis height. Separate the distal arms from
    // the hips in the template, where there is a clear lateral gap even
    // when a fitted identity brings the hands close to the body. Preserve
    // the fitted shoulder blend above the forearm.
    const templateX=Math.abs(anchor[i])*unit,templateY=anchor[i+1]*unit
    const shoulder=smooth(ax*.65,ax+.08,x)
    const arm=version===1?shoulder*smooth(py-.12,py+.08,y):
      mix(smooth(.21,.28,templateX),shoulder,smooth(1,1.12,templateY))
    if(arm){
      const along=segment(x-ax,y-ay,z-az,ex-ax,ey-ay,ez-az)
      const fore=segment(x-ex,y-ey,z-ez,wx-ex,wy-ey,wz-ez)
      const hand=smooth(.76,1,fore)
      const size=mix(mix(v.upper,v.lower,smooth(ex-.06,ex+.06,x)),v.hand,hand)
      function offset(value,start,elbow,wrist){
        const center=mix(start,elbow,along)+(wrist-elbow)*fore
        const axis=mix(center,wrist,hand)
        return (axis-start)*v.arm+(value-axis)*size
      }
      X=mix(X,x+ax*v.shoulder+offset(x,ax,ex,wx),arm)
      Y=mix(Y,y+v.shoulderY+offset(y,ay,ey,wy),arm)
      // The inward-facing arm and the ribs need independent clearance.
      const inner=smooth(.18,.44,along)*smooth(.95,.53,along)*
        smooth(.012,-.035,x-mix(ax,ex,along))*smooth(ax*.9,ax+.036,x)
      X-=inner*v.underarm
      Z=mix(Z,z+v.ribZ+offset(z,az,ez,wz),arm)
    }
    // Flare the lateral rib surface in front of the arm. This can
    // close a gap in projection without pushing the arm through the ribs.
    const rib=smooth(ax*.42,ax*.82,x)*smooth(ax*1.2,ax*.88,x)*
      smooth(ay-.2,ay-.11,y)*smooth(ay,ay-.075,y)*smooth(az,az+.056,z)
    X+=v.chestSide*rib
    a[i]=side*X;a[i+1]=Y;a[i+2]=Z
    fitFoot?.(a,i)
  }
  return warp
}

export function shapeProportions(data,rest,settings,version=2){
  if(!settings||!Object.values(settings).some(Boolean))return rest
  const warp=proportionField(data,rest,settings,version)
  const positions=rest.positions.slice(),joints=rest.joints.slice()
  for(let i=0;i<positions.length;i+=3)warp(positions,i,data.anchor)
  // The template joint archive uses centimetres, while anchors use metres.
  const unit=data.jointBase ? .01 : 1
  for(let i=3;i<joints.length;i+=3)warp(joints,i,data.jointBase,unit)
  const cm=Float32Array.from(positions,x=>x*100)
  const values=readMeasures(data,rest.samples,cm,rest.raw)
  return {...rest,positions,joints,values,normals:normals(positions,data.triangles),
    ...(warp.rightFrame&&{rightArmFrame:warp.rightFrame})}
}
