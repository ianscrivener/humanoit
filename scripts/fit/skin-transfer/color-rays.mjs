// Colour measurements only. All quantities are computed in linear light.
// No brightness residual or single-view pixel is a skin control.
import {Vector3} from 'three'
import {logDelta} from './analysis.mjs'
import {ramp} from './pigment.mjs'
import {rasterize,readHit,splat} from './projection.mjs'

const srgb=Float64Array.from({length:256},(_,i)=>i<=10?i/(255*12.92):((i/255+.055)/1.055)**2.4)
const gamma=x=>Math.round(Math.min(1,Math.max(0,x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055))*255)
const Y=(r,g,b)=>.2126*r+.7152*g+.0722*b
const value=(p,j)=>Y(srgb[p[j]],srgb[p[j+1]],srgb[p[j+2]])
const gap=(a,b,j)=>Math.max(Math.abs(a[j]-b[j]),Math.abs(a[j+1]-b[j+1]),Math.abs(a[j+2]-b[j+2]))
const extract=(pixels,j)=>[pixels[j],pixels[j+1],pixels[j+2]]

// Coordinates are millimetres on the undeformed template. Overlapping
// smooth fields replace the old rectangular measurement zones. The label
// with greatest support is only a name for summaries and held-out checks.
export function tissue({region,x,y,z,rim}){
  if(!region||/^(Neck|Throat|Back|Under chin|Crown|Nose base|Eyes|Lip seam|Lips|.* ear)$/.test(region))return
  const a=Math.abs(x)
  const distance=(u,v,r,s)=>Math.hypot((a-u)/r,(y-v)/s)
  const lobe=(u,v,r,s)=>ramp(1.24,.64,distance(u,v,r,s))
  const avoid=(u,v,r,s)=>ramp(.84,1.20,distance(u,v,r,s))
  const cheek=lobe(37,-21,30,26)
  const nose=Math.max(lobe(0,-9,14,30),lobe(0,-27,19,13))
  const forehead=lobe(0,46,61,25),glabella=lobe(0,18,13,18)
  const q=Math.max(cheek,nose,forehead,glabella)
  if(!q)return
  const eyes=avoid(32,10,24,14)*avoid(34,24,27,9)
  const nostrils=avoid(8,-35,8,5)*avoid(0,-40,16,5)
  const mouth=avoid(0,-62,34,17)*avoid(0,-49,24,9)*ramp(-2,-7,rim)
  const skin=q*eyes*nostrils*mouth*ramp(55,93,z)*ramp(-53,-29,y)*ramp(69,55,y)*ramp(71,54,a)
  if(skin<.01)return
  const name=q===nose?'nose':q===forehead?'forehead':q===glabella?'glabella':x>0?'left cheek':'right cheek'
  return {name,skin}
}

// Hold the native pigment's linear luminance fixed. Red/green and
// blue/green can change. No exposure, darkness or shadow is copied.
export function atFixedLight(rgb,r,b){
  const [red,green,blue]=rgb.map(c=>srgb[c])
  const R=red*Math.exp(r),B=blue*Math.exp(b)
  const scale=Y(red,green,blue)/Math.max(1e-7,Y(R,green,B))
  if(Math.max(R,green,B)*scale>1)return null
  return [R,green,B].map(x=>gamma(x*scale))
}

function margin(flags,w,h,scale){
  // Chamfer distance in screen pixels, measured to the nearest groom.
  const out=Float32Array.from(flags,v=>v?0:Infinity)
  for(const step of [1,-1]){
    for(let i=step===1?0:flags.length-1;i>=0&&i<flags.length;i+=step){
      const x=i%w,y=Math.floor(i/w)
      if(x-step>=0&&x-step<w)out[i]=Math.min(out[i],out[i-step]+1)
      if(y-step>=0&&y-step<h){
        const k=i-step*w
        out[i]=Math.min(out[i],out[k]+1)
        if(x>0)out[i]=Math.min(out[i],out[k-1]+Math.SQRT2)
        if(x<w-1)out[i]=Math.min(out[i],out[k+1]+Math.SQRT2)
      }
    }
  }
  for(let i=0;i<out.length;i++)out[i]=ramp(1.6,3.2,out[i]/scale)
  return out
}

export function measureRays(mesh,chart,v,passes,groom){
  const {width:w,height:h,camera,photo}=v,n=w*h
  const {pigment,specular,scatter,noScatter,noShadow,relights,lit:render=v.render,bare=v.bare}=passes
  const exclude=passes.risk?Uint8Array.from(v.exclude,(b,i)=>b|passes.risk.exclude[i]):v.exclude
  const confidence=passes.risk?Uint8Array.from(v.confidence,(b,i)=>Math.min(b,passes.risk.confidence[i])):v.confidence
  if(![w,h].every(q=>Number.isInteger(q)&&q>=32&&q<=2048)||!camera?.isOrthographicCamera||
    !Array.isArray(relights)||relights.length!==2||
    [photo,render,bare,pigment,specular,scatter,noScatter,noShadow,...relights].some(p=>p?.length!==4*n)||
    exclude?.length!==n||confidence?.length!==n||groom&&groom.length!==n)
    throw Error('Missing measured view, orthographic camera, material probe or mask.')
  const ray=rasterize(mesh,camera,w,h),hit={},rejected={},eligible={},projected={}
  const scale=h/((camera.top-camera.bottom)*1000),r=Math.max(1,Math.round(scale))
  const risk=Uint8Array.from(exclude,(f,i)=>f&32||groom?.[i]||gap(render,bare,4*i)>4?1:0)
  const hair=margin(risk,w,h,scale)
  const weights=new Float32Array(n)
  const states=new Uint8Array(n),samples=[],ids=new Int32Array(n).fill(-1)
  const reject=(why,i)=>{rejected[why]=(rejected[why]??0)+1;states[i]=1}
  for(let i=0;i<n;i++){
    if(!readHit(mesh,ray,i,hit))continue
    const zone=tissue(hit)
    if(!zone)continue
    const {name,skin}=zone
    projected[name]=(projected[name]??0)+1
    if(exclude[i]){reject('lab',i);continue}
    if(confidence[i]<128){reject('confidence',i);continue}
    if(!hair[i]){reject(groom?.[i]?'externalHair':'groomMargin',i);continue}
    if(hit.facing<.33){reject('grazing',i);continue}
    const x=i%w,y=(i/w)|0,j=4*i
    if(x<r||x>=w-r||y<r||y>=h-r||[i-1,i+1,i-w,i+w].some(k=>Math.abs(ray.depth[k]-ray.depth[i])>2.5)){
      reject('visibility',i);continue
    }
    let coverage=0
    splat(hit,chart,(_,q)=>coverage+=q)
    if(coverage<.6){reject('chart',i);continue}
    if([photo,render,pigment].some(p=>p[j+3]<250||Math.min(p[j],p[j+1],p[j+2])<20||
      Math.max(p[j],p[j+1],p[j+2])>246)){
      reject('range',i);continue
    }
    const lit=value(render,j),ref=value(photo,j)
    const glint=value(specular,j),sss=Math.max(value(scatter,j)/4,Math.abs(value(noScatter,j)-lit))
    if(glint>Math.min(.024,.06*lit)){reject('specular',i);continue}
    if(sss>Math.min(.004,.017*lit)){reject('scattering',i);continue}
    if(Math.abs(value(noShadow,j)-lit)>Math.min(.008,.03*lit)){reject('shadow',i);continue}
    if(Math.abs(Math.log2(ref/lit))>.6){reject('exposure',i);continue}
    // Chromatic changes caused by taking out subsurface scattering, sheen,
    // shadows or moving the lamps are ambiguous even at low total energy.
    let drift=0
    for(const p of [noShadow,noScatter,...relights]){
      const [,r,b]=logDelta(p,render,j)
      drift=Math.max(drift,Math.hypot(r,b))
    }
    const d=c=>Math.log(Math.max(.001,1-srgb[specular[j+c]]/Math.max(.001,srgb[render[j+c]])))
    const specColor=Math.hypot(d(0)-d(1),d(2)-d(1))
    if(drift>.06||specColor>.055){reject('lightColor',i);continue}
    // Unresolved stubble, dark hair and thin folds are unreliable pigment.
    const trough=(p,t)=>[r,r*w,r*(w-1),r*(w+1)].some(s=>
      Math.min(value(p,j-4*s),value(p,j+4*s))>1.10*t)
    if(trough(photo,ref)||trough(render,lit)){reject('line',i);continue}
    const [,red,blue]=logDelta(photo,render,j)
    if(Math.abs(red)>.5||Math.abs(blue)>.55){reject('ambiguousHue',i);continue}
    const observed=extract(photo,j),predicted=extract(render,j),native=extract(pigment,j)
    const unlit=atFixedLight(native,red,blue)
    if(!unlit){reject('saturation',i);continue}
    const q=skin*hair[i]*(confidence[i]/255)*ramp(.3,.65,hit.facing)*ramp(.58,.94,coverage)*
      ramp(.062,.027,drift)*ramp(.057,.023,specColor)*ramp(.61,.4,Math.abs(Math.log2(ref/lit)))
    if(q<.02){reject('weak',i);continue}
    weights[i]=q;states[i]=2
    eligible[name]=(eligible[name]??0)+1
    ids[i]=samples.length
    samples.push({i,name,q,x:hit.x,y:hit.y,z:hit.z,red,blue,observed,predicted,native,unlit,
      drift,specColor,exposure:Math.log2(ref/lit),triangle:ray.triangle[i],u:ray.u[i],v:ray.v[i]})
  }
  return {samples,weights,states,ray,ids,camera,report:{rejected,projected,eligible}}
}

// A front hit must also be visible from the measured profile camera.
// Compare the same point in world space and in the neutral template
// before grouping local samples. Never substitute a nearby visible cheek
// for an occluded nose. The reverse test is run independently.
export function matchedRays(mesh,source,target,peer){
  const p=new Vector3(),q=new Vector3(),{width:w,height:h}=target.ray
  const {positions,index}=mesh,rows=[],hit={}
  for(const a of source.samples){
    const i=a.i,k=3*a.triangle,u=source.ray.u[i],v=source.ray.v[i]
    p.fromArray(positions,3*index[k]).multiplyScalar(1-u-v)
    p.addScaledVector(q.fromArray(positions,3*index[k+1]),u)
    p.addScaledVector(q.fromArray(positions,3*index[k+2]),v)
    p.applyMatrix4(target.camera.matrixWorldInverse)
    const depth=-1000*p.z
    p.applyMatrix4(target.camera.projectionMatrix)
    const x=Math.floor((1+p.x)*w*.5),y=Math.floor((1-p.y)*h*.5)
    if(x<0||y<0||x>=w||y>=h)continue
    const j=y*w+x,b=target.samples[target.ids[j]]
    if(peer&&readHit(mesh,target.ray,j,hit)){
      const dz=Math.abs(depth-target.ray.depth[j]),d=Math.hypot(a.x-hit.x,a.y-hit.y,a.z-hit.z)
      if(dz<=2.5&&d<=3)peer(a,j,hit,dz,d)
    }
    if(!b||b.name!==a.name||Math.abs(depth-target.ray.depth[j])>.95||
       Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)>1.1)continue
    rows.push(a)
  }
  return rows
}
