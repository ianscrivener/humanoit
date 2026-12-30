import {Vector3,Matrix4,Quaternion} from 'three'
import {weld} from './pattern-weld.js'

// All drafting dimensions are millimetres. Ease and opening widths are
// circumferences of ONE leg, not the flat width of a folded trouser leg.
const clamp=(x,l,h)=>Math.max(l,Math.min(x,h))
const mix=(a,b,t)=>a+(b-a)*t
const ramp=(a,b,y)=>clamp((y-a)/(b-a),0,1)
const smooth=t=>t*t*(3-2*t)
const round=x=>Math.round(x*10)/10
export const trouserFits={
  Slim:{thighEase:55,kneeEase:45,hem:370},
  Regular:{thighEase:100,kneeEase:95,hem:435},
  Relaxed:{thighEase:145,kneeEase:140,hem:485}
}
export const trouserRanges={
  waistHeight:[-35,85,0],thighEase:[40,210,100],kneeEase:[30,210,95],
  hem:[300,650,435],length:[-110,45,0],break:[0,25,9],press:[0,100,80],pleat:[0,32,0],shoe:[0,35,24]
}
export function trouserSettings(input={}){
  return Object.fromEntries(Object.entries(trouserRanges).map(([k,[a,b,v]])=>
    [k,Number.isFinite(input[k])?clamp(input[k],a,b):v]))
}

// Sample in the unposed body so sitting or bending a knee never changes size.
function section(points,y,leg=false){
  const row=points.filter(p=>Math.abs(p.y-y)<14&&(!leg||p.x>0)).sort((a,b)=>a.x-b.x||a.z-b.z)
  if(row.length<4)throw Error('Cannot measure the trouser block on this body.')
  let girth=0
  for(const sign of [1,-1]){
    const hull=[]
    for(const p of row){
      while(hull.length>1){
        const a=hull.at(-2),b=hull.at(-1)
        if(sign*((b.x-a.x)*(p.z-b.z)-(b.z-a.z)*(p.x-b.x))<0)break
        hull.pop()
      }
      hull.push(p)
    }
    for(let i=1;i<hull.length;i++)girth+=Math.hypot(hull[i].x-hull[i-1].x,hull[i].z-hull[i-1].z)
  }
  const z=row.map(p=>p.z)
  return {girth:round(girth),rx:(row.at(-1).x-row[0].x)/2,front:Math.max(...z),back:Math.min(...z)}
}
export function measureTrousers(body,frame,settings={}){
  const p=frame.restPositions??frame.positions,j=frame.restJoints??frame.joints
  const y=name=>j[3*body.jointNames.indexOf(name)+1]*1000
  const hip=y('thigh_l'),knee=y('calf_l'),ankle=y('foot_l'),scale=(hip-ankle)/850
  if(!(scale>.45&&scale<2))throw Error('A fitted body with hip, knee and ankle joints is required.')
  const points=[]
  let fork=hip
  for(let i=0;i<p.length;i+=3){
    const x=p[i]*1000,h=p[i+1]*1000
    if(h>hip+220*scale||h<knee-270*scale||Math.abs(x)>245*scale)continue
    if(['hand','forearm','bicep'].some(k=>body.regions?.[k]?.[i/3]>.25))continue
    if(h>knee+.4*(hip-knee)&&Math.abs(x)<3*scale)fork=Math.min(fork,h)
    points.push({x,y:h,z:p[i+2]*1000})
  }
  if(fork>=hip-30*scale)fork=hip-108*scale
  const top=hip+92*scale+trouserSettings(settings).waistHeight
  const waist=section(points,top),seat=section(points,hip-22*scale)
  const thigh=section(points,fork-40*scale,true)
  const calf=Math.max(...[0,70,130,170,205].map(d=>section(points,knee-d*scale,true).girth))
  return {scale,top,hip,knee,ankle,waist,seat,thigh,calf,rise:top-fork+35*scale,inseam:fork-35*scale-ankle+9*scale}
}

const band=35
function dimensions(m,s){
  const {scale,top,hip,knee,rise,inseam}=m
  const waist=(m.waist.girth+55)/4,seat=(m.seat.girth+62)/4
  return {waist,seat,rise,hipLine:Math.min(top-hip+24*scale,rise*.65),knee:top-knee,
    thigh:(m.thigh.girth+s.thighEase)/2,kneeWidth:(m.calf+s.kneeEase)/2,
    hem:s.hem/2,bottom:rise+inseam+s.length}
}

export function draftTrousers(body,frame,options={}){
  const trousers=trouserSettings(options),m=measureTrousers(body,frame,trousers)
  const d=dimensions(m,trousers),panels=[],seams=[]
  const seam=(a,i,b,j,reverse=false)=>seams.push({a:{panel:a,edge:i},b:{panel:b,edge:j,...(reverse?{start:1,end:0}:{})}})
  for(const back of [false,true])for(const side of [-1,1]){
    const placement=back?'back':'front',leg=side>0?'Left':'Right'
    const id=placement+leg,belt='band'+id
    const x=290+Number(side>0)*540+Number(back)*1080
    const point=(u,y)=>({x:round(x+side*u),y:round(y)})
    const panel=(id,name,points)=>panels.push({id,name:leg+' '+name,placement,layout:{x,y:0},points})
    const {waist,seat,rise,hipLine,knee,thigh,kneeWidth,hem,bottom}=d
    const bias=back?9:-9,outer=(thigh+bias)/2,hipStart=outer-seat-bias
    const intake=back?clamp((seat-waist)*.55,9,22):trousers.pleat
    const inner=hipStart+(back?12:1),width=waist+bias,split=width*(back?.47:.43)
    // Two seams on the back close a wedge into each waist dart. A front
    // pleat instead gathers the extra cut width onto a shorter band span.
    const points=[point(inner,band)]
    if(back)points.push(point(inner+split,band),point(inner+split+intake/2,band+96),point(inner+split+intake,band))
    const outerEdge=points.length
    points.push(point(inner+width+intake,band),point(outer,hipLine),point(outer,rise),
      point((kneeWidth+bias)/2,knee),point((hem+bias)/2,bottom),
      point(-(hem+bias)/2,bottom),point(-(kneeWidth+bias)/2,knee),
      point(-outer,rise),point(hipStart,hipLine))
    const curve=(edge,u,y)=>{const p=point(u,y);Object.assign(points[edge],{cx:p.x,cy:p.y})}
    curve(outerEdge,outer, mix(band,hipLine,.46))
    curve(outerEdge+7,hipStart,rise-9)
    panel(id,placement,points)
    panel(belt,placement+' waistband',[{...point(inner,0),pin:true},point(inner+width,0),point(inner+width,band),
      ...(back?[point(inner+split,band)]:[]),point(inner,band)])
    if(back){
      seam(id,1,id,2,true)
      seam(id,0,belt,3,true)
      seam(id,3,belt,2,true)
    }else{
      seam(id,0,belt,2,true)
      if(intake)seams.at(-1).ease={side:'a',count:1,reach:100,profile:'pleat',press:trousers.press}
      for(const edge of [0,1,2,3,5,6])seam(id,outerEdge+edge,'back'+leg,4+edge)
      seam(belt,1,'bandback'+leg,1)
    }
    if(side>0){
      for(const edge of [7,8])seam(id,outerEdge+edge,placement+'Right',outerEdge+edge)
      seam(belt,back?4:3,'band'+placement+'Right',back?4:3)
    }
  }
  return {kind:'custom',trousers,panels,seams,pins:[],spacing:13}
}

// Convert the flat pattern to a wrap ready to sew. Above the fork, each
// quarter starts at the fly or centre back. Below it two panels wrap each
// leg. The added width of the fork turns under the body into the inseam.
export function trouserLayout(pattern,body,frame,fit){
  const s=pattern.trousers,m=measureTrousers(body,frame,s)
  const d=dimensions(m,s),{rise,knee,hipLine,bottom}=d
  const ease=1+.01*(fit.ease??0),clearance=(fit.offset??3)-3
  return panel=>{
    if(!/^(band)?(front|back)(Right|Left)$/.test(panel.id)||!panel.layout)return
    const side=panel.id.endsWith('Left')?1:-1,back=panel.placement==='back'
    const sign=back?-1:1,bias=back?9:-9,outer=(d.thigh+bias)/2,hipStart=outer-d.seat-bias
    const inner=hipStart+(back?12:1),width=d.waist+bias
    const intake=back?clamp((d.seat-d.waist)*.55,9,22):s.pleat
    const split=width*(back?.47:.43)
    return (dx,dy)=>{
      const x=dx*side
      const atHip=ramp(band,hipLine,dy),atFork=ramp(hipLine,rise,dy)
      const upper=ramp(rise,knee,dy),lower=ramp(knee,bottom,dy)
      const y=m.top-dy
      const delta=x-inner
      const dart=back&&dy>=band?clamp(delta-split-intake*.5*ramp(band,band+96,dy),0,intake*ramp(band+96,band,dy)):0
      const start=mix(inner,hipStart,atHip)
      const end=mix(inner+width+intake,outer,1-(1-atHip)**2)
      const u=panel.id.startsWith('band')?delta/width:(x-start-dart)/(end-start-(back?intake*ramp(band+96,band,dy):0))
      const q=Math.PI*.5*clamp(u,0,1)
      const h=ramp(0,hipLine,dy),rx=mix(m.waist.rx+12,m.seat.rx+10,h)+clearance
      const z0=mix((m.waist.front+m.waist.back)/2,(m.seat.front+m.seat.back)/2,h)
      const zRadius=mix((m.waist.front-m.waist.back)/2+13,(m.seat.front-m.seat.back)/2+11,h)+clearance
      const pelvisX=rx*Math.sin(q),pelvisZ=z0+sign*zRadius*Math.cos(q)
      const w=mix(mix(d.thigh,d.kneeWidth,upper),d.hem,lower)
      const a=clamp(x/(w+bias),-.5,.5)*Math.PI
      const radius=w*ease/Math.PI+clearance
      const legWidth=radius*mix(.92,.87,upper)
      const legX=Math.max(legWidth+3,mix(94,97,upper)*m.scale)+legWidth*Math.sin(a)
      const crease=s.press*.01*smooth(ramp(rise-35,rise+105,dy))*Math.exp(-Math.abs(a)*5)
      const legZ=mix(mix(23,7,upper),-11,lower)*m.scale-9*Math.sin(Math.PI*lower)
        +sign*radius*((2-legWidth/radius)*Math.cos(a)+.17*crease)
      const turn=smooth(atFork)
      // Invert the quadratic rise curve to find the centre seam at
      // this height. Both halves must meet at x=0 throughout the fly.
      const a0=rise-hipLine,root=atFork*a0/(a0-9+Math.sqrt((a0-9)**2-(a0-18)*atFork*a0))
      const boundary=mix(hipStart,-outer,root*root)
      const fly=ramp(boundary,boundary+62,x)
      const X=mix(pelvisX,legX*mix(fly,1,ramp(rise,rise+28,dy)),turn)
      const Z=mix(pelvisZ,legZ,smooth(ramp(hipLine+40,rise,dy)))
      const front=Math.max(0,Math.cos(a))*(back?0:1)
      const lift=(front*26-5)*ramp(bottom-105,bottom,dy)
      const fold=Math.exp(-(((bottom-dy-42)/26)**2))
      return {x:side*X*.001,y:(y+lift)*.001,z:(Z+front*s.break*fold)*.001}
    }
  }
}

// Carry the initial wrap into the pose. Only the band is constrained in
// NeDO. The rest of the leg is free once simulation starts.
function poseLegs(mesh,body,frame,m){
  const j=name=>new Vector3().fromArray(frame.joints,3*body.jointNames.indexOf(name))
  const across=j('thigh_l').sub(j('thigh_r')).normalize()
  function basis(origin,up){
    const z=across.clone().cross(up).normalize()
    const x=up.clone().cross(z).normalize()
    return new Matrix4().makeBasis(x,up,z).setPosition(origin)
  }
  const pelvis=j('thigh_l').lerp(j('thigh_r'),.5)
  const waist=basis(pelvis,j('spine_03').sub(j('pelvis')).normalize())
  const v=new Vector3(),u=new Vector3(),p=mesh.positions
  for(const side of [-1,1]){
    const suffix=side>0?'_l':'_r'
    const hip=j('thigh'+suffix),knee=j('calf'+suffix),foot=j('foot'+suffix)
    const thigh=basis(hip,hip.clone().sub(knee).normalize())
    const shin=basis(knee,knee.clone().sub(foot).normalize())
    const centre=side*hip.distanceTo(pelvis)
    const above=new Quaternion().setFromRotationMatrix(thigh)
    const below=new Quaternion().setFromRotationMatrix(shin)
    const rotation=new Quaternion()
    const flex=frame.seated?1:0
    for(let i=0;i<p.length;i+=3){
      if((mesh.groups[mesh.panelIds[i/3]].id.endsWith('Left')?1:-1)!==side)continue
      const x=p[i],y=p[i+1]*1000,z=p[i+2],height=(y-m.hip)*.001
      const bend=smooth(ramp(m.knee+95,m.knee-95,y))
      const leg=smooth(ramp(m.hip+50,m.hip-135,y))
      v.set(x-centre,height,z-.019).applyMatrix4(thigh)
      u.set(x-centre,(y-m.knee)*.001,z-.011).applyMatrix4(shin)
      v.lerp(u,bend)
      if(flex){
        // Smooth a bent knee along an arc. Linear blending alone flattens
        // the section and sends the rear of the knee through the calf.
        const dy=(y-m.knee)*.001,radius=.108
        if(Math.abs(dy)<radius){
          const t=ramp(radius,-radius,dy)
          const start=new Vector3(0,radius,0).applyQuaternion(above)
          const end=new Vector3(0,-radius,0).applyQuaternion(below)
          rotation.slerpQuaternions(above,below,t)
          v.set(x-centre,0,z-.011+.044*Math.sin(Math.PI*t)).applyQuaternion(rotation).add(knee)
          v.addScaledVector(start,(1-t)**2).addScaledVector(end,t*t)
        }
      }
      u.set(x,height+flex*.044*smooth(ramp(-.055,.085,height)),z-.019).applyMatrix4(waist)
      u.lerp(v,leg).toArray(p,i)
    }
  }
}

export function finishTrousers(mesh,pattern,{body,frame}){
  const m=measureTrousers(body,frame,pattern.trousers)
  poseLegs(mesh,body,frame,m)
  const p=mesh.positions
  for(const ids of weld(mesh).groups)if(ids.length>1){
    for(let k=0;k<3;k++){
      const value=ids.reduce((sum,i)=>sum+p[3*i+k],0)/ids.length
      for(const i of ids)p[3*i+k]=value
    }
  }
  if(!pattern.trousers.press)return
  const press=mesh.gatherPress??=new Float32Array(p.length/3)
  const crease=i=>Math.abs(mesh.rest2d[2*i])<1e-6&&-mesh.rest2d[2*i+1]*1000>m.rise+35
  const cuts=mesh.creases=[]
  for(let k=0;k<mesh.indices.length;k+=3)for(let a=0;a<3;a++){
    const i=mesh.indices[k+a],j=mesh.indices[k+(a+1)%3]
    if(i<j&&crease(i)&&crease(j)){
      cuts.push([i,j])
      press[i]=press[j]=pattern.trousers.press*.01
    }
  }
}

// Make a smooth proxy for a low dress shoe from the animated ankle. It is
// part of the collision body only. The wearer and shoe meshes are unchanged.
export function shoeClearance(body,frame,amount){
  const p=frame.positions.slice(),v=new Vector3()
  const j=name=>new Vector3().fromArray(frame.joints,3*body.jointNames.indexOf(name))
  for(const side of ['_l','_r']){
    const origin=j('foot'+side),up=j('calf'+side).sub(origin).normalize()
    const across=up.clone().cross(j('ball'+side).sub(origin)).normalize()
    const forward=across.clone().cross(up).normalize()
    for(let i=0;i<p.length;i+=3){
      v.fromArray(p,i).sub(origin)
      if(v.lengthSq()>.19**2)continue
      const y=v.dot(up),x=v.dot(across),z=v.dot(forward)
      if(Math.abs(x)>.072||y<-.08||y>.115)continue
      const weight=smooth(ramp(-.08,-.018,y))*smooth(ramp(.108,.026,y))
      const d=amount*.001*weight
      const r=Math.hypot(x,z*.68)||1
      v.addScaledVector(across,d*x/r).addScaledVector(forward,d*z/r)
      v.add(origin).toArray(p,i)
    }
  }
  return p
}
