import {Vector3} from 'three'
import {bodyColliders} from './cloth-contact.js'
import {shoulderHeight} from './jacket-builder.js'
import {grid,mix,smooth,bell,crease,settle,snap,tape} from './sand-finish.js'

const {sin,cos,PI,sqrt}=Math
// Stretch fabric bridges hollows across the chest. Trace the front convex
// envelope of horizontal skin sections, then ease along the vertical grain.
// Use only data supplied to both the editor and the stretch refit worker.
function frontPanel({triangles},{positions:p},waist,mm){
  const step=10,start=-60,end=350,rows=Array.from({length:1+(end-start)/step},()=>[])
  for(let i=0;i<triangles.length;i+=3){
    for(let e=0;e<3;e++){
      const a=3*triangles[i+e],b=3*triangles[i+(e+1)%3]
      const low=(p[a+1]-waist)/mm,high=(p[b+1]-waist)/mm
      if(high<=low||high<=start||low>end)continue
      for(let j=Math.max(0,Math.ceil((low-start)/step));j<rows.length&&start+j*step<high;j++){
        const t=(start+j*step-low)/(high-low)
        const x=mix(p[a],p[b],t)/mm,z=mix(p[a+2],p[b+2],t)/mm
        if(Math.abs(x)<165&&z>0)rows[j].push({x,z})
      }
    }
  }
  const outlines=rows.map(row=>{
    const line=[]
    for(const pt of row.sort((a,b)=>a.x-b.x||a.z-b.z)){
      while(line.length>1){
        const a=line.at(-2),b=line.at(-1)
        if((b.x-a.x)*(pt.z-b.z)<(b.z-a.z)*(pt.x-b.x))break
        line.pop()
      }
      line.push(pt)
    }
    return line
  })
  function section(j,x,fallback){
    const line=outlines[j]
    if(!line?.length)return fallback
    const margin=Math.min(x-line[0].x,line.at(-1).x-x)
    if(margin<=0)return fallback
    for(let i=1;i<line.length;i++){
      const a=line[i-1],b=line[i]
      if(x<=b.x&&b.x>a.x){
        const depth=mix(a.z,b.z,(x-a.x)/(b.x-a.x))
        return mix(fallback,depth,smooth(margin/20))
      }
    }
    return fallback
  }
  return (x,h,fallback)=>{
    const row=(h-start)/step,j=Math.floor(row)
    const a=section(j-1,x,fallback),b=section(j,x,fallback)
    const c=section(j+1,x,fallback),d=section(j+2,x,fallback)
    return mix(a+2*b+c,b+2*c+d,row-j)*.25
  }
}

// Quarter pattern at the fitting waist, in mm. The upper half turns into
// a set-in sleeve. Each armhole course is also the first sleeve course.
export function sandTop(b,body,frame,item){
  const joint=name=>new Vector3().fromArray(frame.joints,body.jointNames.indexOf(name)*3)
  const {whole,sleeves,cuffs}=item.regions
  const mm=(joint('neck_01').y-b.waist)/329
  const ease=whole.fit.ease*.86+whole.fit.offset-3
  const crown=shoulderHeight(body,frame,b.waist,mm)+5
  const frontAt=frontPanel(body,frame,b.waist,mm)
  const clearance=whole.fit.offset*.001/mm+whole.fit.ease*.86
  const panels=[],finish=[]
  const n=48,low=42,cap=42,neck=21,m=low+cap
  for(const sign of [-1,1]){
    const suffix=sign>0?'_l':'_r'
    const arm=joint('upperarm'+suffix),elbow=joint('lowerarm'+suffix),wrist=joint('hand'+suffix)
    const shoulder=sign*arm.x/mm
    for(const face of [1,-1]){
      const front=face>0,flip=sign!==face
      const torso=grid(b,'jersey',n,m,(u,v,i,j)=>{
        const a=u*PI*.5,r=sin(a)
        const hem=20-8*r*r-(front?0:8*cos(a))-(whole.fit.length-100)*2.6
        const h=mix(hem,205,Math.min(j/low,1))
        const t=Math.max(0,(j-low)/cap)
        const span=114+48*Math.pow(Math.max(0,h/205),2.5)+ease
        const mid=48-33*smooth(h/190)
        const tip=front?142:-41-37*smooth(h/207)
        const flat=front?2.35:2.65
        const depth=sqrt(1-r**flat)
        const base=new Vector3(r*span,h,mix(mid,tip+face*ease,depth))
        if(j>low){
          const k=Math.min(1,i/neck)*PI*.5,l=Math.max(0,(i-neck)/(n-neck))
          const x=76*sin(k)+l*(shoulder-76)
          const y=mix(329,crown-3,l)-(front?54:17)*cos(k)
          const z=6+face*(front?91:68)*cos(k)
          // Round the shoulder across the grain. The two shoulder edges
          // meet tangentially and taper down to the underarm seam.
          const lift=mix(t,sin(t*PI*.5),.38+.62*smooth(u/.45))
          const sleeve=smooth((u-.46)/.54)
          const curve=mix(lift,.5-.5*cos(PI*t),sleeve)
          base.x=mix(base.x,x,t)-9*sin(PI*t)*sleeve
          base.y=mix(h,y,curve)
          base.z=mix(base.z,z,t)+face*sin(PI*t)*mix(9,48+ease*.45,sleeve)
        }
        if(front){
          // Fade into the shared armhole, neckline and side seams.
          const weight=(1-smooth((r-.65)/.35))*(1-smooth((t-.14)/.86))
          const z=frontAt(sign*base.x,base.y,base.z-clearance)
          base.z=mix(base.z,z+clearance,weight)
        }
        return new Vector3(sign*base.x*mm,b.waist+base.y*mm,base.z*mm)
      },flip)
      // Tension and shade follow the actual rise above each course.
      const rise=(x,h,z)=>smooth((frontAt(x,h+24,z)-frontAt(x,h-24,z)-4)/16)
      torso.fold=(u,v,p)=>{
        const h=(p.y-b.waist)/mm,x=p.x/mm
        const pull=h-122+3*sin(x/62)+7*u
        const side=h-36-65*u+sign*5
        return smooth((h-24)/23)*(
          (front?2.6*rise(x,h-20,p.z/mm):1.1)*crease(pull/7)*bell(u/.36)
          +bell((u-.68)/.22)*(2.5*crease(side/8)+1.85*crease((side+21)/7))
          +4.8*bell((h-299)/31)*crease((Math.abs(x)-126+.37*(h-310))/7)
          +1.45*bell((h-308)/22)*crease((Math.abs(x)-98-.56*(h-304))/6))
      }
      panels.push(torso)
      const tip=shoulder+19+(sign*wrist.x/mm-shoulder)*sleeves.fit.length*.01
      const join=tip-23*cuffs.fit.length*.01
      const count=132
      const sleeve=grid(b,'sleeves',cap,count,(u,v,i,j)=>{
        const root=torso[low+i][n].p
        if(!j)return root.clone()
        const a=u*PI,c=-cos(a),s=sin(a)
        const x=mix(sign*root.x/mm,join,v)
        const t=(x-shoulder)/(sign*wrist.x/mm-shoulder)
        const center=arm.clone().lerp(elbow,Math.min(1,t*2)).lerp(wrist,Math.max(0,2*t-1))
        const fullness=2+ease*.33+sleeves.fit.ease*.42
        const ry=31+17*bell(t/.2)+5*bell((t-.58)/.18)-8*smooth((t-.73)/.24)
        const rz=32+10*bell(t/.2)+2*bell((t-.58)/.18)-7*smooth((t-.73)/.24)
        const blend=smooth(v/.22)
        const y=center.y+mm*((ry+fullness)*c-5*sin(t*PI)+3*bell((t-.14)/.17))
        const z=center.z+face*mm*(rz+fullness)*s
        return new Vector3(sign*x*mm,mix(root.y,y,blend),mix(root.z,z,blend))
      },!flip)
      sleeve.fold=(u,v,p)=>{
        const a=u*PI,c=-cos(a),s=sin(a)
        const x=sign*p.x/mm,phase=x+sign*5+14*c+9*s*sin(7*v)+6*sin(3*a+v*9)
        const upper=x-36*c+sign*6+6*s
        const roll=x+12*sin(2*a+sign+9*v)+5*c+sign*3
        return smooth(v/.07)*smooth((1-v)/.038)*(
          6.4*crease((upper-216)/7.7)*bell((u-.48)/.42)
          +3.2*crease((x-19*c-186)/7)*bell((u-.32)/.36)
          +3.85*crease((x-27*c-269+sign*6)/9)*bell((u-.42)/.26)
          +bell((v-.52)/.12)*(1.3*sin(phase*.223)+.65*sin(phase*.38+3*a))
          +bell((v-.94)/.136)*(2.38*sin(roll*.196)+1.15*sin(phase*.31+5*a)))
      }
      panels.push(sleeve)
      const cuff=grid(b,'cuffs',cap,7,(u,v,i)=>{
        const root=sleeve[count][i].p
        const p=new Vector3(sign*tip*mm,wrist.y-25*mm*cos(PI*u),wrist.z+face*28*mm*sin(PI*u))
        return root.clone().lerp(p,v)
      },!flip)
      panels.push(cuff)
      finish.push(()=>{
        const side=flip?-1:1
        // The raised arms screen the side panels from ambient light.
        for(const row of torso)for(const [i,v] of row.entries()){
          const h=(v.p.y-b.waist)/mm
          const shade=.43*smooth((i-25)/19)*bell((h-188)/96)
            +(front ? .27*rise(v.p.x/mm,h,v.p.z/mm)*bell(i/20) : 0)+.16*bell((h-35)/3)
          b.occlusion[v.id]=Math.min(.78,b.occlusion[v.id]+shade)
        }
        for(const [j,row] of sleeve.entries())for(const [i,v] of row.entries()){
          const shade=(.28+.36*bell(j/26))*(1-smooth(i/(cap*.57)))
          b.occlusion[v.id]=Math.min(.82,b.occlusion[v.id]+shade)
        }
        tape(b,'hem',torso[0],15,side)
        tape(b,'hem',torso[m].slice(0,neck+1),9,-side)
        tape(b,'hem',cuff.at(-1),5,side)
        tape(b,'seams',sleeve[count],2,side,false)
        tape(b,'seams',torso.slice(low).map(row=>row[n]),1.25,side,false)
        tape(b,'seams',torso.slice(3,m).map((row,j)=>{
          const f=22+10*smooth((j-18)/32)-1.5*smooth((j-59)/17)
          const a=row[Math.floor(f)],c=row[Math.ceil(f)]
          return {p:a.p.clone().lerp(c.p,f%1),normal:a.normal.clone().lerp(c.normal,f%1).normalize()}
        }),1.7,side,false)
        if(front){
          tape(b,'seams',torso[m].slice(neck),2,side,false)
          tape(b,'seams',sleeve.map(row=>row[7]),2,side,false)
          snap(b,torso[m-11][31],.0061)
          snap(b,sleeve[3][cap],.0052)
          snap(b,cuff[3][cap],.0045)
        }
      })
    }
  }
  settle(b,panels,bodyColliders(body,frame)[0].tree,Math.max(.0026,whole.fit.offset*.001))
  for(const fn of finish)fn()
}
