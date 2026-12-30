import {backSurface,backControls} from './back-surface.js'
import {fairTorso} from '../survey/fair.js'
import {clamp,normals,smooth} from '../math/mesh.js'
import {sharedControl,splitArms} from './arm-controls.js'
import {readMeasures} from './tapes.js'

// Offsets are in millimetres on the bind mesh. Profiles follow anatomical
// landmarks, so the same edit survives posing and changes of stature.
const trunk=['Hip crease','Upper hips','Pelvis','Lower abdomen','Abdomen','Navel',
  'Lower waist','Waist','Upper waist','Lower ribs','Rib cage','Mid chest',
  'Upper chest','Upper ribs','Collarbone','Shoulders','Neck base','Neck']
const leg=['Above ankle','Lower shin','Shin','Lower calf','Mid calf','Upper calf',
  'Below knee','Knee base','Knee','Above knee','Lower thigh','Thigh base',
  'Mid thigh','Upper thigh','High thigh','Thigh root']
const arm=['Shoulder cap','Deltoid','Upper biceps','Biceps','Lower biceps','Elbow',
  'Upper forearm','Forearm','Lower forearm','Above wrist','Wrist']
const axes={outside:'Outer edge',inside:'Inner edge',front:'Front surface',back:'Back surface'}
export const contourGroups={}
export const contourProfiles=[]
function field(group,id,label,limit,axis){
  const item={id,label,min:-limit,max:limit,step:.01,unit:'mm',default:0,axis,group}
  ;(contourGroups[group]??=[]).push(item)
  return item
}
const back='Back & shoulders'
const blend=field(back,'backBlend','Back and shoulder smoothing',100)
blend.min=0;blend.unit='%';blend.step=1
for(const [id,label,limit] of backControls)field(back,id,label,limit,'relief')
field(back,'rearArm','Rear arm fullness',7)
const posture='Joint placement'
field(posture,'upperArmLength','Upper arm length',20)
field(posture,'forearmLength','Forearm length',20)
field(posture,'slope','Shoulder slope',14)
field(posture,'cap','Shoulder cap height',14)
field(posture,'rise','Inseam height',16)
function profile(area,labels,names){
  for(const name of names){
    const fields=labels.map((label,i)=>field(area+' · '+label,area+name+i,name==='depth'?'Depth radius':axes[name],
      name==='depth'?10:area==='Arm'?9:area==='Leg'?12:16,name))
    contourProfiles.push(fields)
  }
}
profile('Torso',trunk,['outside','front','back'])
profile('Leg',leg,Object.keys(axes))
profile('Arm',arm,['outside','inside','depth'])
export const contourControls=Object.values(contourGroups).flat()
const byId=new Map(contourControls.map(c=>[c.id,c]))
export function checkContour(values){
  if(!values||typeof values!=='object'||Array.isArray(values))throw Error('Invalid contour')
  for(const [id,n] of Object.entries(values)){
    const c=byId.get(sharedControl(id))
    if(!c||!Number.isFinite(n)||n<c.min||n>c.max)throw Error('Invalid contour control '+id)
  }
}

// Interpolating cubic with continuous tangents. Clamp the ends to hold
// the first and last stations through their short transition zones.
function curve(settings,area,axis,count){
  const v=Array.from({length:count},(_,i)=>(settings[area+axis+i]??0)*.001)
  return level=>{
    const k=clamp(level,0,count-1),i=Math.min(count-2,Math.floor(k)),t=k-i
    const a=v[Math.max(i-1,0)],b=v[i],c=v[i+1],d=v[Math.min(i+2,count-1)]
    return b+(c-b)*t*t*(3-2*t)+.5*t*(1-t)*((c-a)*(1-t)+(b-d)*t)
  }
}
const mix=(a,b,t)=>a+(b-a)*t
// Keep the two sides ordered when a radius shrinks near the midline.
// Smoothstep has peak slope 1.5, so use it for at most half the taper
// width. Ease any remaining inward displacement against the available
// gap, with slope at most 0.8. Both stages retain a positive derivative.
function widthOffset(x,offset,taper){
  const weight=smooth(0,taper,x),limit=taper*.5
  if(offset>=-limit)return offset*weight
  const first=limit*weight,extra=-offset-limit
  const t=Math.min(1,.4*(x-first)/extra)
  return -first-extra*t*(2-t)
}
const direction=(a,b)=>{
  const d=b.map((x,i)=>x-a[i]),l=Math.hypot(...d)
  return d.map(x=>x/l)
}

export function contourField(data,rest,settings){
  const pair=splitArms(settings)
  const left=profileField(data,rest,pair?.left??settings)
  if(!pair&&!rest.rightArmFrame)return left
  const right=profileField(data,rest,pair?.right??settings,rest.rightArmFrame)
  return (p,i,anchor)=>(p[i]<0?right:left)(p,i,anchor)
}

function profileField(data,rest,settings,frame){
  const pt=name=>{
    if(frame?.[name])return frame[name]
    const i=3*data.jointNames.indexOf(name)
    return Array.from(rest.joints.subarray(i,i+3))
  }
  const [ax,ay,az]=pt('upperarm_l'),[ex,ey,ez]=pt('lowerarm_l'),[wx,wy,wz]=pt('hand_l')
  const [px,py,pz]=pt('thigh_l'),[kx,ky,kz]=pt('calf_l')
  const [fx,fy,fz]=pt('foot_l'),[,ny,nz]=pt('neck_02'),[,hy]=pt('head')
  const l0=mix(fy,ky,.19),l1=mix(ky,py,.80)
  const rib=pt('spine_05')
  const upper=direction([ax,ay,az],[ex,ey,ez]),fore=direction([ex,ey,ez],[wx,wy,wz])
  const armLength=Math.hypot(ex-ax,ey-ay,ez-az),foreLength=Math.hypot(wx-ex,wy-ey,wz-ez)
  const scale=py/.93
  const lengthA=(settings.upperArmLength??0)*.001,lengthB=(settings.forearmLength??0)*.001
  const slope=(settings.slope??0)*.001,cap=(settings.cap??0)*.001,rise=(settings.rise??0)*.001
  const axis=(name,count)=>key=>curve(settings,name,key,count)
  const [outside,anterior,posterior]=['outside','front','back'].map(axis('Torso',trunk.length))
  const [lateral,medial,shin,calf]=Object.keys(axes).map(axis('Leg',leg.length))
  const [outerArm,innerArm,depthArm]=['outside','inside','depth'].map(axis('Arm',arm.length))
  return (p,i,anchor)=>{
    const side=Math.sign(p[i]),x=Math.abs(p[i]),y=p[i+1],z=p[i+2]
    if(y<fy||y>=hy)return
    const width=anchor?Math.abs(anchor[i]):x
    const limb=smooth(anchor ? .17 : ax*.85,anchor ? .235 : ax+.065*scale,width)*
      Math.max(smooth(py+.02*scale,py+.19*scale,y),smooth(.26*scale,.32*scale,width))
    let dx=0,dy=0,dz=0
    if(limb<1){
      const legMix=smooth(l1+.04*scale,l1-.045*scale,y)
      const support=smooth(fy+.042*scale,l0,y)
      const core=(1-limb)*support*smooth(hy,ny-.01*scale,y)
      const t=clamp((y-fy)/(ky-fy),0,1),u=clamp((y-ky)/(py-ky),0,1)
      const cx=mix(mix(fx,kx,t),px,u)
      const cz=mix(mix(fz,kz,t),pz,u)
      const center=mix(mix(cz,rib[2],smooth(py,ay-.08*scale,y)),nz,smooth(ay-.08*scale,ny,y))
      const halfDepth=scale*mix(.052,.090,smooth(ky,py,y))*mix(1,.50,smooth(ay-.05*scale,ny,y))
      const front=smooth(-halfDepth*.82,halfDepth*.82,z-center)
      const legLevel=8*clamp((y-l0)/(ky-l0),0,1)+7*clamp((y-ky)/(l1-ky),0,1)
      const torsoLevel=(y-l1)/(ny-l1)*(trunk.length-1)
      const outer=smooth(cx-.032*scale,cx+.032*scale,x)
      const widthT=widthOffset(x,outside(torsoLevel),.035*scale)
      const widthL=widthOffset(x,mix(-medial(legLevel),lateral(legLevel),outer),.013*scale)
      dx+=core*mix(widthT,widthL,legMix)
      dz+=core*mix(mix(-posterior(torsoLevel),anterior(torsoLevel),front),
        mix(-calf(legLevel),shin(legLevel),front),legMix)
      // Lift only the bridge between the thighs, preserving both hip pivots.
      dy+=rise*(1-limb)*smooth(.084*scale,0,x)*smooth(.112*scale,0,Math.abs(y-l1))
    }
    // Separate the collar slope from the cap. Neither slider moves the
    // centre of the elbow or the socket at the base of the neck.
    const shoulder=smooth(ay-.035*scale,ay+.035*scale,y)*smooth(ny,ay+.067*scale,y)
    dy+=shoulder*(slope*smooth(.02*scale,.09*scale,x)*smooth(ax+.04*scale,ax*.73,x)
      +cap*smooth(ax*.51,ax,x)*smooth(ax+.136*scale,ax+.058*scale,x))
    if(limb>0){
      const a=((x-ax)*upper[0]+(y-ay)*upper[1]+(z-az)*upper[2])/armLength
      const b=((x-ex)*fore[0]+(y-ey)*fore[1]+(z-ez)*fore[2])/foreLength
      const bend=smooth(.82,1.18,a)
      const level=5*mix(a,1+b,bend)
      // A smooth radial frame in the front plane rotates with the bind arm.
      const nx=-mix(upper[1],fore[1],bend),ny=mix(upper[0],fore[0],bend)
      const n=Math.hypot(nx,ny)||1
      const dist=((x-ex)*nx+(y-ey)*ny)/n
      const w=smooth(-.12,.12,a)*smooth(1.12,.92,b)
      const edge=mix(-innerArm(level),outerArm(level),smooth(-.024*scale,.024*scale,dist))
      // Cross the tangent with the frontal normal. A bent forearm in
      // bind space points partly forward, so global Z is not its depth.
      const uz=mix(upper[2],fore[2],bend),len=Math.hypot(n,uz)
      const sx=-uz*ny/(n*len),sy=uz*nx/(n*len),sz=n/len
      const sagittal=(x-ex)*sx+(y-ey)*sy+(z-ez)*sz
      const depth=w*depthArm(level)*(2*smooth(-.026*scale,.026*scale,sagittal)-1)
      const extension=lengthA*clamp(a,0,1),reach=lengthB*clamp(b,0,1)
      dx+=limb*(w*edge*nx/n+sx*depth+extension*upper[0]+reach*fore[0])
      dy+=limb*(w*edge*ny/n+sy*depth+extension*upper[1]+reach*fore[1])
      dz+=limb*(sz*depth+extension*upper[2]+reach*fore[2])
    }
    if(anchor&&settings.rearArm&&width>.17&&width<.30){
      const h=anchor[i+1],d=anchor[i+2]
      const triceps=smooth(.179,.208,width)*smooth(.28,.239,width)*
        smooth(1.11,1.205,h)*smooth(1.34,1.247,h)*smooth(-.032,-.076,d)
      dx-=settings.rearArm*.001*triceps
      dz-=settings.rearArm*.0005*triceps
    }
    p[i]+=side*dx;p[i+1]+=dy;p[i+2]+=dz
  }
}

export function shapeContour(data,rest,settings){
  if(!settings||!Object.values(settings).some(Boolean))return rest
  const warp=contourField(data,rest,settings)
  const positions=rest.positions.slice(),joints=rest.joints.slice()
  for(let i=0;i<positions.length;i+=3)warp(positions,i,data.anchor)
  for(let i=3;i<joints.length;i+=3)warp(joints,i)
  if(settings.backBlend)fairTorso(data,positions,0,0,0,settings.backBlend*.01)
  backSurface(data,joints,positions,settings)
  const cm=Float32Array.from(positions,x=>x*100)
  return {...rest,positions,joints,values:readMeasures(data,rest.samples,cm,rest.raw),
    normals:normals(positions,data.triangles)}
}
