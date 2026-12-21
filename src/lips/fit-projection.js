import {lipSeam} from './seam.js'
import {lipRims} from '../head/lip-shape.js'
import {customFaceCurves} from '../conform/custom/curves.js'

const keys=['upper','innerUpper','innerLower','lower']
function curve(name){
  const entry=customFaceCurves.find(c=>c.name==='crv_lip_'+name)
  if(!entry)throw Error('Lip alignment requires the fitting package.')
  return entry.indices
}
const sampleCount=24
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const angle=(a,b)=>Math.atan2(b[1]-a[1],b[0]-a[0])
const average=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2]
const finite=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)
function rotate([x,y],theta){
  const c=Math.cos(theta),s=Math.sin(theta)
  return [x*c-y*s,x*s+y*c]
}
function interpolate(path,x){
  for(let i=1;i<path.length;i++){
    const [l,a]=path[i-1],[r,b]=path[i]
    if(r>l&&x<=r)return a+(b-a)*Math.max(0,(x-l)/(r-l))
  }
  return path.at(-1)[1]
}
function sampled(path){
  return Array.from({length:sampleCount-1},(_,i)=>interpolate(path,(i+1)*100/sampleCount))
}
function frame(left,right){
  const width=distance(left,right),roll=angle(left,right),center=average(left,right)
  const unit=([x,y])=>rotate([(x-center[0])*100/width,(y-center[1])*100/width],-roll).map((v,i)=>i?v:v+50)
  return {width,roll,center,unit}
}
function target(trace){
  for(const k of keys){
    const p=trace?.[k]
    if(!Array.isArray(p)||p.length<3||!p.every(finite)||p[0][0]>=p.at(-1)[0])throw Error('Mark both corners and the four lip curves.')
  }
  const f=frame(trace.upper[0],trace.upper.at(-1))
  if(f.width<12)throw Error('Mark a wider mouth or use a closer crop.')
  const samples=keys.map(k=>sampled(trace[k].map(f.unit)))
  const [upper,a,b,lower]=samples
  if(!samples.every(row=>row.every(Number.isFinite))||Math.max(...lower.map((y,i)=>y-upper[i]))<3||
    upper.some((u,i)=>u>a[i]+2||a[i]>b[i]+2||b[i]>lower[i]+2))throw Error('Check the order and spacing of the lip curves.')
  return {...f,samples}
}

// Use two independent cutlines through the contact fold. The centre of
// the upper lip stays with the maxilla when the lower lip follows the jaw.
function paths(rig){
  const mirror=p=>[...p.slice(1).reverse().map(i=>rig.mirrorVertex(i)),...p]
  const rims=import.meta.env?.HUMANOIT_PROFILE_ONLY?lipRims:{
    upper:[...curve('philtrum_l')].reverse().slice(0,-1).concat(curve('upper_outer_l')),
    lower:curve('lower_outer_l')
  }
  return [
    mirror(rims.upper),
    ...lipSeam.map(mirror),
    mirror(rims.lower)
  ]
}

// Match precision/viewport.js's orthographic camera and YXZ rotations.
// Normalize to a corner frame before comparing, so roll cannot be
// fitted by lifting a single corner and translations do not affect shape.
export function lipProjection(rig,trace){
  const ids=paths(rig),ref=target(trace)
  const face=trace.face
  const portrait=finite(face?.eyeCenter)&&Number.isFinite(face.eyeWidth)&&face.eyeWidth>=ref.width*1.1&&face.eyeWidth<=ref.width*4
  const eyeAngle=Number.isFinite(face?.eyeAngle)?face.eyeAngle:ref.roll
  const eyeLevel=portrait?rotate([ref.center[0]-face.eyeCenter[0],ref.center[1]-face.eyeCenter[1]],-eyeAngle)[1]:0
  return {portrait,project(positions,{yaw=0,pitch=0}={},offset){
    const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch)
    const xy=id=>{
      const i=id*3
      const mm=k=>1000*(positions[k]+(offset?.[k]??0))
      const x=mm(i),y=mm(i+1)-1602,z=mm(i+2)-55
      return [cy*x-sy*z,-cp*y-sp*(sy*x+cy*z)]
    }
    const f=frame(xy(12074),xy(6135))
    const roll=ref.roll-f.roll,[x,y]=rotate(f.center,roll)
    const view={yaw,pitch,roll,height:f.width/.77,x:-x,y}
    const lines={},residual=[]
    const errors=ids.map((path,k)=>{
      const local=path.map(i=>f.unit(xy(i)))
      lines[keys[k]]=local.map(([u,v])=>{
        const [x,y]=rotate([u-50,v],ref.roll)
        return [ref.center[0]+ref.width*x/100,ref.center[1]+ref.width*y/100]
      })
      return sampled(local).map((v,i)=>v-ref.samples[k][i])
    })
    let total=0,count=0
    function match(d){
      residual.push(d)
      total+=Math.abs(d);count++
    }
    const [top,a,b,bottom]=errors,seam=[]
    for(let i=0;i<top.length;i++){
      match(top[i]);match(bottom[i])
      const gap=ref.samples[2][i]-ref.samples[1][i]
      seam.push((a[i]+b[i])*.5)
      if(gap>.9){
        match(a[i]);match(b[i])
        // Favor a localized opening over a wide, shallow slit.
        const side=Math.abs((i+1)*2/sampleCount-1)
        residual.push((.4+side)*(b[i]-a[i]+.28*gap*side))
      }
      else{
        match(seam[i])
        // Slight projected overlap at a seal is expected, particularly
        // at oblique angles. Penalize light leaks and large inversions.
        const opening=gap+b[i]-a[i]
        residual.push(Math.max(0,opening-1.2),Math.min(0,opening+1.8))
      }
    }
    // Differences at a few percent of mouth width preserve the cupid's
    // bow, tubercle and corner taper without chasing individual pixels.
    for(const row of [top,seam,bottom]){
      for(let i=2;i<row.length-2;i++){
        residual.push(.46*(row[i+2]-row[i-2]),.55*(row[i+2]+row[i-2]-2*row[i]))
      }
    }
    const placement={portrait}
    if(portrait){
      const l=xy(rig.mirrorVertex(3896)),r=xy(3896),mid=average(l,r)
      const scale=face.eyeWidth/distance(l,r)
      const level=rotate([f.center[0]-mid[0],f.center[1]-mid[1]],-angle(l,r))[1]
      placement.widthError=f.width*scale-ref.width
      placement.levelError=level*scale-eyeLevel
      // Width and level from a portrait remain soft constraints. Lens,
      // pose and individual outer-eye geometry all affect these ratios.
      residual.push(240*placement.widthError/ref.width,195*placement.levelError/ref.width)
    }
    return {lines,view,residual,placement,error:total/count*ref.width/100}
  }}
}

export function projectLips({data,head,rig=data.head,trace,view}){
  const pos=rig.apply({positions:data.anchor},head).positions
  return lipProjection(rig,trace).project(pos,view)
}
