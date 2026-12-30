import {alignFlow} from './line-field.js'
import * as T from 'three'
import {shortCuts,shortCut} from './short-cuts.js'
import {cascade} from './cascade.js'
import {random,smooth} from '../portrait/surface.js'
import {hairline} from '../portrait/scalp.js'
import {refinementRows,validRefinement,refineFollowers} from './lock-refine.js'

export const N=24, stride=N*3, guides=480
// Scalp solves store the surface first and the residual fill last.
export const surfaceCount=count=>Math.floor(count*.65)
export const cuts={silk:'Silk',bob:'Bob',waves:'Waves',coils:'Curls',tail:'Ponytail',braid:'Braid',cascade:'Cascade',lob:'Layered lob',...shortCuts}
export const knownCut=cut=>Object.hasOwn(cuts,cut)||cut==='custom'
export const regions=['All','Fringe','Sides','Back']
const {sin,cos,PI,abs,max,min}=Math
export function settings(cut='waves'){
  const short=Object.hasOwn(shortCuts,cut)
  return {cut,coverage:100,renderMode:'hybrid',density:cut==='cascade'?8000:12000,width:cut==='cascade'?132:100,length:100,volume:0,part:0,curl:0,clump:35,frizz:cut==='cascade'?7:14,
    gloss:cut==='cascade'?36:45,roots:32,tips:15,stiffness:53,damping:16,friction:100,wind:0,hold:cut==='cascade'?41:cut==='braid'?60:cut==='tail'?55:20,edits:[],zones:{},
    ...short&&{density:20000,width:cut==='buzz'?176:cut==='crew'?156:132,renderMode:'strands',hold:86,gloss:cut==='slickBack'?58:cut==='crew'?15:28,frizz:2,clump:8,roots:16,tips:5}}
}
export const validLockGroupName=name=>typeof name==='string'&&name.length>0&&name.length<=64&&
  name.trim()===name&&!/[\x00-\x1f\x7f]/.test(name)

// Check archives and saved projects before allocating buffers or replacing a working style.
// These retired recipes only contain edits. Keep them in old projects
// without trying to fit those strand IDs to another hairstyle.
export const retiredCut=cut=>cut==='Hair_M_BobStraight'||cut==='Hair_S_Casual'
export function validateGroom(g,hasWig,{project=false}={}){
  if(!project&&retiredCut(g?.cut))throw Error('This hairstyle is no longer available. Choose a different hairstyle.')
  const check=ok=>{if(!ok)throw Error('Invalid hairstyle data. Open a complete .hair style or bundled project.')}
  const num=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b
  const limits={length:[35,160],curl:[0,100],part:[-100,100],volume:[-30,100],hold:[0,98]}
  check(g&&typeof g.cut==='string'&&(knownCut(g.cut)||project&&retiredCut(g.cut)))
  check(g.strandOnly===undefined||typeof g.strandOnly==='boolean')
  if(g.strandOnly)check(g.cut==='custom'&&g.pending===false)
  check(g.source===undefined||g.source==='authored'&&g.strandOnly===true)
  for(const key of ['endHeight','edgeHeight','tipVariation'])if(g[key]!==undefined)
    check(g.strandOnly&&Number.isInteger(g[key])&&(key==='tipVariation'?num(g[key],0,15):num(g[key],500,1750)))
  check(Number.isInteger(g.density)&&num(g.density,1,20000))
  for(const [key,[lo,hi]] of Object.entries({...limits,width:[30,210],clump:[0,100],frizz:[0,100],
    gloss:[0,100],roots:[0,100],tips:[0,100],stiffness:[0,100],damping:[1,100],wind:[-100,100]}))check(num(g[key],lo,hi))
  check(g.zones&&typeof g.zones==='object'&&!Array.isArray(g.zones))
  for(const [k,zone] of Object.entries(g.zones)){
    check(['1','2','3'].includes(k)&&zone&&typeof zone==='object')
    for(const [field,v] of Object.entries(zone))check(Object.hasOwn(limits,field)&&num(v,...limits[field]))
  }
  check(g.coverage===undefined||num(g.coverage,0,150))
  check(g.friction===undefined||num(g.friction,0,150))
  check(g.renderMode===undefined||g.renderMode==='hybrid'||g.renderMode==='strands')
  check(g.accent===undefined||typeof g.accent==='string'&&/^#[a-f0-9]{6}$/i.test(g.accent))
  check(g.strandDetail===undefined||typeof g.strandDetail==='boolean')
  check(g.adaptiveStrands===undefined||typeof g.adaptiveStrands==='boolean')
  check(g.rootColor===undefined||typeof g.rootColor==='string'&&/^#[a-f0-9]{6}$/i.test(g.rootColor))
  check(g.rootLength===undefined||num(g.rootLength,0,120))
  check(g.rootFeather===undefined||num(g.rootFeather,1,80))
  if(g.rootOffsets!==undefined){
    check(Array.isArray(g.rootOffsets)&&g.rootOffsets.length===guides)
    for(const offset of g.rootOffsets)check(num(offset,-120,120))
  }
  if(g.guideWidths!==undefined){
    check(Array.isArray(g.guideWidths)&&g.guideWidths.length===guides)
    for(const width of g.guideWidths)check(Number.isInteger(width)&&num(width,50,180))
  }
  check(g.strandDepth===undefined||num(g.strandDepth,0,100))
  check(g.strandChroma===undefined||num(g.strandChroma,0,100))
  check(g.tipFullness===undefined||num(g.tipFullness,0,100))
  check(g.rootFade===undefined||num(g.rootFade,0,24))
  if(g.curlGuides!==undefined){
    check(Array.isArray(g.curlGuides)&&g.curlGuides.length<=guides&&new Set(g.curlGuides).size===g.curlGuides.length)
    for(const id of g.curlGuides)check(Number.isInteger(id)&&num(id,0,guides-1))
  }
  if(g.lockGroups!==undefined){
    check(Array.isArray(g.lockGroups)&&g.lockGroups.length<=128)
    const names=new Set()
    for(const group of g.lockGroups){
      const name=group?.name,ids=group?.guides
      check(validLockGroupName(name))
      check(!names.has(name.toLowerCase()))
      names.add(name.toLowerCase())
      check(Array.isArray(ids)&&ids.length>0&&ids.length<=guides&&new Set(ids).size===ids.length)
      for(const id of ids)check(Number.isInteger(id)&&num(id,0,guides-1))
    }
  }
  check(Array.isArray(g.edits))
  let trimmed=false,refined=false
  for(const e of g.edits){
    if(e?.op==='Refine'){
      check(!refined&&validRefinement(e.locks,guides))
      refined=true
      continue
    }
    if(e?.op==='Shape'){
      // Each selected guide stores its first changed station and XYZ
      // displacements in hundredths of a millimetre. Never move the root.
      check(Array.isArray(e.hits)&&e.hits.length>0&&e.hits.length<=guides)
      const seen=new Set()
      for(const hit of e.hits){
        check(Array.isArray(hit)&&hit.length===2)
        const [id,path]=hit
        check(Number.isInteger(id)&&num(id,0,guides-1)&&!seen.has(id))
        seen.add(id)
        check(Array.isArray(path)&&Number.isInteger(path[0])&&num(path[0],1,N-1))
        check(path.length===1+3*(N-path[0]))
        for(const v of path)check(Number.isInteger(v)&&num(v,-50000,50000))
      }
      continue
    }
    if(e?.op==='Scissors'){
      check(!trimmed&&Array.isArray(e.cuts)&&e.cuts.length>0&&e.cuts.length%2===0&&e.cuts.length<=2*(20000+guides))
      trimmed=true
      const seen=new Set()
      for(let i=0;i<e.cuts.length;i+=2){
        const id=e.cuts[i],end=e.cuts[i+1]
        check(Number.isInteger(id)&&id>=0&&id<(g.cut==='cascade'?20000+guides:20000)&&!seen.has(id))
        check(Number.isFinite(end)&&end>0&&end<N-1)
        seen.add(id)
      }
      continue
    }
    check(e&&['Comb','Grab','Cut','Grow','Smooth','Puff','Pin','Tint','Untint'].includes(e.op)&&num(e.t,0,1))
    check(Array.isArray(e.delta)&&e.delta.length===3&&e.delta.every(x=>num(x,-.19,.19)))
    check(Array.isArray(e.hits)&&e.hits.length<=guides)
    for(const h of e.hits)check(Array.isArray(h)&&Number.isInteger(h[0])&&num(h[0],0,guides-1)&&num(h[1],0,1))
  }
  if(g.cut==='custom'){
    check(hasWig&&g.fit&&typeof g.pending==='boolean')
    check(g.fit.up===undefined||g.fit.up==='y'||g.fit.up==='z')
    for(const k of ['scale','height','depth'])check(num(g.fit[k],40,220))
    for(const k of ['pitch','yaw','x','y','z'])check(num(g.fit[k],-180,180))
    for(const k of ['hairline','drape','sweep'])if(g.fit[k]!=null)check(num(g.fit[k],-150,150))
    for(const key of ['longLocks','comb','bangs','follow'])if(g.fit[key]!=null)check(typeof g.fit[key]==='boolean')
    check(Number.isInteger(g.fit.parting)&&num(g.fit.parting,0,4))
  }else check(!g.pending)
}
export function region(x,z){return z>.048?1:abs(x)>.05&&z>-.052?2:3}

// A longitude sweep sends the left and right of the hairline around opposite
// sides of the head. The two center locks must instead pass over the crown.
// Follow great circles on the scalp ellipsoid with a small lateral correction
// to even out the fan. Keep the original arc-length parameterization so guide
// IDs, root bindings and every point below the tie stay identical.
function gatherOverCrown(src,start,curve,depth,azimuth){
  // Control point 6 is the last scalp point before the tie at point 7.
  const end=6/(curve.points.length-1)
  const arc=curve.getLengths(),t=end*(arc.length-1),k=Math.floor(t)
  const count=(N-1)*(arc[k]+(arc[k+1]-arc[k])*(t-k))/arc.at(-1)
  const root=curve.points[0]
  const x=root.x/.084,y=(root.y-1.61)/.111,z=(root.z-.01)/.105
  const radius=1.05+.055*depth,up=sin(.48),back=-cos(.48)
  const angle=Math.acos(T.MathUtils.clamp((y*up+z*back)/radius,-1,1))
  // Roots behind the ears turn quickly around the lower hairline. Ease
  // their possibly uneven spacing into a regular fan around the tie.
  const from=Math.atan2(x,-back*y+up*z)
  const to=azimuth-.22*sin(azimuth)
  for(let j=1;j<count;j++){
    const f=j/count
    const lift=radius+.14*sin(2.8)*f+.049*sin(PI*f)
    const phi=from+(to-from)*smooth(0,.44,f)*.82
    const r=lift*sin(angle*(1-f)),a=r*cos(phi),b=lift*cos(angle*(1-f))
    const p=start+3*j
    src[p]=.084*r*sin(phi)
    src[p+1]=1.61+.111*(-back*a+up*b)
    src[p+2]=.01+.105*(up*a+back*b)
  }
}

// Sweep from an off-center sagittal part over the crown, then fall toward the shoulders.
// A guide is a bundle. Children have deterministic individual offsets along its length.
export function preset(cut){
  if(!Object.hasOwn(cuts,cut))throw Error('Unknown hair preset.')
  if(Object.hasOwn(shortCuts,cut)){
    const base=shortCut(cut,guides,N)
    base.links=linkFibers(base.src,base.fibers)
    return base
  }
  if(cut==='cascade')return cascade(guides,N)
  const src=new Float32Array(guides*stride),rng=random(20261213)
  for(let i=0;i<guides;i++){
    const side=i%2?1:-1, u=((i>>1)+rng())/(guides/2)
    const depth=rng(), wave=cut==='waves',coil=cut==='coils'
    const angle=.49+u*(PI-.49)+.014*sin(u*83)
    // Graduated nape, tucked tips and a longer face-framing section.
    const lob=cut==='lob'
    const endY=lob?-.146+.054*smooth(.05,.78,u)+.024*depth+.007*sin(38*u)+rng()*.006:
      (cut==='bob'?-.091:-.205)+rng()*.044+.106*max(0,1-u*6)
    const start=1.01-1.46*u
    const root=new T.Vector3(side*(.002+depth**3*.021),1.61+.108*cos(start),.01+.101*sin(start))
    const x=side*(.089+depth*.018)*sin(angle), z=.006+(.111+depth*.016)*cos(angle)
    const knot=new T.Vector3(0,1.666,-.121)
    const points=[root]
    const tied=cut==='tail'||cut==='braid',azimuth=side*(.012+u*3.12)
    if(tied){
      const b=hairline(azimuth,false)+depth*.42
      for(let j=0;j<=6;j++){
        const f=j/6, phi=azimuth*(1-f)+side*PI*f
        const lat=b*(1-f)+.48*f+.71*sin(PI*f)*(1-u)
        const r=1.05+.14*sin(f*2.8)+.055*depth
        const p=new T.Vector3(.084*sin(phi)*cos(lat)*r,1.61+.111*sin(lat)*r,.01+.105*cos(phi)*cos(lat)*r)
        if(!j)points[0]=p
        else points.push(p)
      }
      points.push(knot.clone().add(new T.Vector3(x*.13,depth*.018,0)))
      const t=2*PI*i/3
      for(let j=1;j<=16;j++){
        const f=j/16,braid=cut==='braid', s=1-.7*f
        points.push(new T.Vector3(s*(braid?.023*sin(t+18*f)+x*.11:x*.39),
          1.675-.31*f+.027*sin(f*PI),-.126-.066*sin(f*2.2)+s*(braid?.014*sin(2*t+36*f)+z*.08:z*.26)))
      }
    }else{
      const phase=angle*6+side*.3+depth*.48
      const top=new T.Vector3(root.x/.089,(root.y-1.61)/.108,(root.z-.01)/.102).normalize()
      const edge=new T.Vector3(side*sin(angle),.035,cos(angle)).normalize()
      for(let j=1;j<=10;j++){
        const f=j/10,g=f*f*(2-f)
        const d=top.clone().lerp(edge,g).normalize()
        const lift=(.009+depth*.016)*smooth(0,.45,f)+.013*sin(PI*f)
        const xx=(.082+lift)*d.x
        const yy=1.61+(.109+lift)*d.y
        const zz=.007+(.101+lift)*d.z
        points.push(new T.Vector3(xx,yy,zz))
      }
      for(let j=1;j<=12;j++){
        const f=j/12, t=phase+f*(coil?18:7),amp=coil?.013:wave?.01:.0015
        const fall=smooth(0,.42,f), sweep=fall*(1-u)*.024
        const tuck=lob?.015*smooth(.65,1,f):0
        const xx=x+side*(sweep+.006*sin(PI*f)-.009*f**5-tuck*sin(angle))
        const zz=z-tuck*cos(angle)-.022*fall*max(0,1-u*3)-.025*fall*max(0,u-.4)
        points.push(new T.Vector3(xx+amp*sin(t)*fall,1.614+(endY-.014)*f,zz+amp*cos(t)*fall))
      }
    }
    const curve=new T.CatmullRomCurve3(points)
    for(let j=0;j<N;j++)curve.getPointAt(j/(N-1)).toArray(src,i*stride+j*3)
    if(tied)gatherOverCrown(src,i*stride,curve,depth,azimuth)
  }
  return {src}
}

// Preserve the same source curve for geometry and any per-curve metadata.
const sourceIndex=(i,total,count)=>Math.floor(i*total/count)
export function resample(positions,offsets,count){
  const result=new Float32Array(count*stride)
  for(let i=0;i<count;i++){
    const k=sourceIndex(i,offsets.length-1,count),a=offsets[k],b=offsets[k+1]
    for(let j=0;j<N;j++){
      const t=a+(b-a-1)*j/(N-1),l=Math.floor(t),r=min(l+1,b-1)
      for(let d=0;d<3;d++){
        const v=positions[l*3+d]+(positions[r*3+d]-positions[l*3+d])*(t-l)
        result[i*stride+3*j+d]=d===1?-v:d===2?v+1.61:v
      }
      const p=i*stride+j*3
      const z=result[p+1];result[p+1]=result[p+2];result[p+2]=z
      // Keep curves outside the skin as they rise from the part, fading out below the ears.
      const y=result[p+1]-1.61
      if(j&&y>-.025){
        const depth=z-.01
        const d=Math.hypot(result[p]/.089,y/.12,depth/.111)
        if(d>0&&d<1){
          const lift=(1/d-1)*smooth(-.025,.023,y)*smooth(0,3,j)
          result[p]+=result[p]*lift;result[p+1]+=y*lift;result[p+2]+=depth*lift
        }
      }
    }
  }
  if(result.some(x=>!Number.isFinite(x)||abs(x)>5))throw Error('Invalid curve coordinates')
  return result
}

// Optional for long cuts. Short traces can end on a seam in the proxy.
// Follow a neighboring longer curve and retain a small independent spread.
export function smoothLongLocks(paths){
  const rng=random(971),usable=[],renew=[]
  for(let i=0;i<paths.length;i+=stride){
    const tip=i+stride-3
    if(paths[tip+1]<1.405)usable.push(i)
    if(paths[tip+1]>1.674||paths[tip+1]>1.5&&rng()<.33)renew.push(i)
  }
  if(usable.length<paths.length/stride*.14)return
  for(const i of renew){
    let best=Infinity,donor
    for(let j=0;j<128;j++){
      const k=usable[Math.floor(rng()*usable.length)]
      const score=(paths[i]-paths[k])**2+(paths[i+1]-paths[k+1])**2+(paths[i+2]-paths[k+2])**2
      if(score<best){best=score;donor=k}
    }
    // A short trace may be an intentional temple wisp. Only extend it when
    // a long path starts nearby. Transfer the bend, never the follicle.
    if(best>.045**2)continue
    const dx=(rng()-.5)*.035,dz=(rng()-.5)*.017,dy=(rng()-.5)*.025
    for(let j=1;j<N;j++){
      const k=i+j*3,l=donor+j*3,t=j/(N-1)
      const fall=smooth(.12,.86,t),anchor=1-smooth(.025,.31,t)
      for(let d=0;d<3;d++)paths[k+d]=paths[l+d]+(paths[i+d]-paths[donor+d])*anchor
      paths[k]+=dx*fall
      paths[k+1]+=dy*t*t
      paths[k+2]+=dz*fall
    }
  }
  for(let i=0;i<paths.length;i+=stride){
    const copy=paths.slice(i,i+stride)
    for(let j=1;j<N-1;j++){
      for(let d=0;d<3;d++){
        const k=j*3+d
        paths[i+k]=copy[k]*.56+.22*(copy[k-3]+copy[k+3])
      }
    }
    // Low-frequency bends follow the lock's height, keeping adjacent fibers together.
    const phase=paths[i+stride-3]*22,front=paths[i+stride-1]>.04
    for(let j=1;j<N;j++){
      const k=i+j*3,y=1.61-paths[k+1],wave=smooth(.06,.205,y)
      paths[k]+=wave*(.010*sin(y*36+phase)+(front?.003:0))
      paths[k+2]+=wave*(.006*cos(y*36+phase)-(front?.009:0))
    }
  }
}

// Repair short seam traces in continuous parted cuts. Sample the nearby
// longer paths on the same side, leaving the attachment of each hair fixed.
export function combCrown(paths,bangs=false){
  const rng=random(1281),usable=[]
  for(let p=0;p<paths.length;p+=stride){
    if(paths[p+stride-2]<1.61)usable.push(p)
  }
  if(usable.length<paths.length/stride*.28)return
  for(let p=0;p<paths.length;p+=stride){
    const tip=p+stride-3
    const sweep=!bangs&&paths[tip+2]>.077&&paths[tip+1]>1.622&&abs(paths[tip])<.052
    if(!sweep&&(paths[tip+1]<1.67||paths[p+1]<1.68))continue
    let best=.054**2,donor
    for(let j=0;j<160;j++){
      const q=usable[Math.floor(rng()*usable.length)]
      if(paths[p]*paths[q+15]<0)continue
      const score=(paths[p]-paths[q])**2+(paths[p+1]-paths[q+1])**2+(paths[p+2]-paths[q+2])**2
      if(score<best){best=score;donor=q}
    }
    if(donor===undefined)continue
    for(let j=1;j<N;j++){
      const anchor=1-smooth(0,.44,j/(N-1))
      for(let d=0;d<3;d++)paths[p+j*3+d]=paths[donor+j*3+d]+(paths[p+d]-paths[donor+d])*anchor
    }
  }
  const tmp=new Float32Array(stride)
  for(let p=0;p<paths.length;p+=stride){
    // Comb over an ellipsoid toward the point where the lock starts
    // falling freely. Preserve the lower waves and the shape at the tip.
    let end=1
    while(end<N-1&&paths[p+end*3+1]>1.617)end++
    const q=p+end*3
    if(end>=4&&paths[p+1]>1.652){
      const x0=paths[p],y0=paths[p+1]-1.61,z0=paths[p+2]-.01
      const x1=paths[q],y1=paths[q+1]-1.61,z1=paths[q+2]-.01
      const radius=1.046+.025*rng()
      const partDrift=(.006*sin(p*17)-.002*Math.sign(x1))*(1-smooth(.003,.018,abs(x0)))
      for(let j=1;j<end;j++){
        const k=p+j*3,t=j/end
        const sweep=(!bangs&&z1>.06 ? .012 : 0)*Math.sign(x1)*sin(PI*t)
        const x=x0+(x1-x0)*t+sweep+partDrift*(1-smooth(.05,.42,t)),y=y0+(y1-y0)*t,z=z0+(z1-z0)*t
        const r=radius/max(.55,Math.hypot(x/.091,y/.121,z/.112))
        const w=.96*(1-smooth(.63,1,t))
        paths[k]+=(x*r-paths[k])*w
        paths[k+1]+=(1.61+y*r-paths[k+1])*w
        paths[k+2]+=(.01+z*r-paths[k+2])*w
      }
    }
    // When a cut has bangs, comb their tips into small neighboring groups.
    // All distances are in head-local meters. Retain the solver's side,
    // width and approximate fringe length rather than clipping to a plane.
    const tip=p+stride-3
    if(bangs&&paths[tip+2]>.075&&paths[tip+1]>1.6&&paths[p+1]>1.651){
      const side=Math.sign(paths[p])||Math.sign(paths[tip])||1
      const u=min(.069,abs(paths[tip])*.48+abs(paths[p])*.52)
      const lock=.009*Math.round(u/.009)
      const extent=.001+.82*u+.29*lock+.005*(rng()-.5)
      const x1=side*extent
      const y1=.029+.002*cos(lock*280)+.006*(rng()-.5)+.105*(paths[tip+1]-1.635)
      const depth=.122+.004*rng()-.022*(extent/.076)**2
      const x0=paths[p],y0=paths[p+1]-1.61,z0=paths[p+2]
      for(let j=1;j<N;j++){
        const t=j/(N-1),k=p+j*3
        const x=x0+(x1-x0)*t+side*.001*sin(PI*t)
        const y=y0+(y1-y0)*t
        const z=z0+(depth-z0)*t
        const r=1/max(.6,Math.hypot(x/.095,y/.126,(z-.01)/.115))
        const lift=1+(r-1)*(1-smooth(.62,1,t))
        paths[k]=x*lift
        paths[k+1]=1.61+y*lift
        paths[k+2]=.01+(z-.01)*lift
      }
    }
    // Keep the back layers flowing toward the nape. Preserve the end
    // length and the section below the shoulders.
    if(paths[p+2]<.01&&paths[tip+2]<-.035&&paths[tip+1]<1.625){
      let end=1
      while(end<N-1&&paths[p+end*3+1]>1.535)end++
      const q=p+end*3
      for(let j=1;j<end;j++){
        const k=p+j*3,t=j/end
        const x=paths[p]+(paths[q]-paths[p])*t
        const y=paths[p+1]-1.61+(paths[q+1]-paths[p+1])*t
        const z=paths[p+2]-.01+(paths[q+2]-paths[p+2])*t
        const r=1.063/max(.5,Math.hypot(x/.092,max(0,y)/.121,z/.115))
        const w=.83*(1-smooth(.52,1,t))
        paths[k]+=w*(x*r-paths[k])
        paths[k+1]+=w*(1.61+y*r-paths[k+1])
        paths[k+2]+=w*(.01+z*r-paths[k+2])
      }
    }
    for(let pass=0;pass<5;pass++){
      tmp.set(paths.subarray(p,p+stride))
      for(let j=3;j<stride-3;j++)paths[p+j]=tmp[j]*.5+(tmp[j-3]+tmp[j+3])*.25
    }
  }
}

// AnyHair lock labels can be negative, sparse, or shared by multiple guides.
// Only links[] addresses the editable guide array.
export function hasLockIds({guideLockId,renderLockId},guideCount,renderCount){
  if(guideLockId===undefined&&renderLockId===undefined)return false
  if(!(guideLockId instanceof Int32Array)||!(renderLockId instanceof Int32Array)||
    !guideCount||!renderCount||guideLockId.length!==guideCount||renderLockId.length!==renderCount)
    throw Error('Invalid hair lock IDs.')
  return true
}

function sampleLockIds(ids,count){
  return Int32Array.from({length:count},(_,i)=>ids[sourceIndex(i,ids.length,count)])
}

export function sampleFibers(groom){
  if(!groom.renderCount||!groom.guideCount)throw Error('No strands found. Check orientation and remove all non-hair geometry.')
  if(groom.guideOffsets.length!==groom.guideCount+1||groom.renderOffsets.length!==groom.renderCount+1)
    throw Error('Invalid hair curve counts.')
  const locked=hasLockIds(groom,groom.guideCount,groom.renderCount)
  const m=min(20000,groom.renderCount)
  const fibers=resample(groom.renderPositions,groom.renderOffsets,m)
  return {fibers,renderLockId:locked?sampleLockIds(groom.renderLockId,m):undefined}
}

export function compressSolve(groom,{longLocks=false,comb=false,bangs=false}={}){
  const {fibers,renderLockId}=sampleFibers(groom)
  const n=min(guides,groom.guideCount)
  const src=resample(groom.guidePositions,groom.guideOffsets,n)
  for(const paths of [src,fibers]){
    if(longLocks)smoothLongLocks(paths)
    if(comb)combCrown(paths,bangs)
  }
  const result={src,fibers,links:linkFibers(src,fibers)}
  if(renderLockId){
    result.guideLockId=sampleLockIds(groom.guideLockId,n)
    result.renderLockId=renderLockId
  }
  return result
}

export function linkFibers(src,fibers){
  const n=src.length/stride
  const links=new Uint16Array(fibers.length/stride),mid=33,tip=stride-3
  const term=(p,q)=>(fibers[p]-src[q])**2+(fibers[p+1]-src[q+1])**2+(fibers[p+2]-src[q+2])**2
  const search=linkGrid(src,n),point=new Float64Array(9)
  for(let i=0;i<links.length;i++){
    const p=i*stride
    let best=Infinity,link=0
    const visit=k=>{
      const q=k*stride
      let dist=term(p,q)
      if(dist>best||dist===best&&k>=link)return
      dist+=term(p+mid,q+mid)
      if(dist>best||dist===best&&k>=link)return
      dist+=term(p+tip,q+tip)
      if(dist<best||dist===best&&k<link){best=dist;link=k}
    }
    if(i&&n)visit(links[i-1])
    for(let s=0;s<9;s++)point[s]=fibers[p+linkStations[s/3|0]+s%3]
    if(!search||!point.every(Number.isFinite))for(let k=0;k<n;k++)visit(k)
    else search(point,visit,()=>best)
    if(best<Infinity)links[i]=link
  }
  return links
}

const linkStations=[0,33,stride-3]
function linkGrid(src,n){
  if(n<32)return null
  const rows=new Float64Array(n*9),mean=new Float64Array(9)
  for(let k=0;k<n;k++)for(let s=0;s<9;s++){
    const v=src[k*stride+linkStations[s/3|0]+s%3]
    if(!Number.isFinite(v))return null
    rows[k*9+s]=v
    mean[s]+=v/n
  }
  const cov=new Float64Array(81)
  for(let k=0;k<n;k++)for(let a=0;a<9;a++)for(let b=0;b<9;b++)
    cov[a*9+b]+=(rows[k*9+a]-mean[a])*(rows[k*9+b]-mean[b])
  const axes=[]
  for(let c=0;c<3;c++){
    let axis=Float64Array.from({length:9},(_,s)=>1+((s*7+c*3)%9)*.1)
    for(let pass=0;pass<60;pass++){
      const next=new Float64Array(9)
      for(let a=0;a<9;a++)for(let b=0;b<9;b++)next[a]+=cov[a*9+b]*axis[b]
      for(const u of axes){
        let dot=0
        for(let s=0;s<9;s++)dot+=next[s]*u[s]
        for(let s=0;s<9;s++)next[s]-=dot*u[s]
      }
      const norm=Math.hypot(...next)
      if(!(norm>1e-30))break
      axis=next.map(v=>v/norm)
    }
    for(const u of axes){
      let dot=0
      for(let s=0;s<9;s++)dot+=axis[s]*u[s]
      for(let s=0;s<9;s++)axis[s]-=dot*u[s]
    }
    const norm=Math.hypot(...axis)
    if(!(norm>.5))return null
    axes.push(axis.map(v=>v/norm))
  }
  const project=(row,out)=>{
    for(let c=0;c<3;c++){
      let sum=0
      for(let s=0;s<9;s++)sum+=axes[c][s]*row[s]
      out[c]=sum
    }
    return out
  }
  const keys=new Float64Array(n*3),lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  for(let k=0;k<n;k++){
    project(rows.subarray(k*9,k*9+9),keys.subarray(k*3,k*3+3))
    for(let c=0;c<3;c++){
      lo[c]=min(lo[c],keys[k*3+c])
      hi[c]=max(hi[c],keys[k*3+c])
    }
  }
  const size=max(1e-9,max(...hi.map((v,c)=>v-lo[c]))/Math.cbrt(n/2))
  const dims=hi.map((v,c)=>Math.floor((v-lo[c])/size)+1),[nx,ny,nz]=dims
  if(nx*ny*nz>1<<20)return null
  const bin=(v,c)=>Math.min(dims[c]-1,Math.max(0,Math.floor((v-lo[c])/size)))
  const slots=new Uint32Array(n),starts=new Uint32Array(nx*ny*nz+1),items=new Uint32Array(n)
  for(let k=0;k<n;k++){
    slots[k]=bin(keys[k*3],0)+nx*(bin(keys[k*3+1],1)+ny*bin(keys[k*3+2],2))
    starts[slots[k]+1]++
  }
  for(let c=0;c<nx*ny*nz;c++)starts[c+1]+=starts[c]
  const fill=starts.slice(0,-1)
  for(let k=0;k<n;k++)items[fill[slots[k]]++]=k
  const rings=max(nx,ny,nz),at=new Float64Array(3)
  return (point,visit,best)=>{
    project(point,at)
    const cx=bin(at[0],0),cy=bin(at[1],1),cz=bin(at[2],2)
    for(let r=0;r<=rings;r++){
      const bound=max(0,(r-1)*size*(1-1e-6)-1e-9)
      if(bound*bound>best())return
      for(let k=max(0,cz-r);k<=min(nz-1,cz+r);k++)for(let j=max(0,cy-r);j<=min(ny-1,cy+r);j++){
        const row=nx*(j+ny*k),edge=abs(k-cz)===r||abs(j-cy)===r
        for(let i=max(0,cx-r);i<=min(nx-1,cx+r);i+=edge||i!==cx-r||cx+r>=nx?1:2*r){
          if(!edge&&i!==cx-r&&i!==cx+r)continue
          for(let id=starts[row+i];id<starts[row+i+1];id++)visit(items[id])
        }
      }
    }
  }
}

// Reuse guide IDs for colour. The mask survives density changes and follows
// every follower of a lock in poses, offline exports and motion playback.
export const defaultAccent='#bc6746'
export function accentMask(s){
  const weights=new Float32Array(guides)
  for(const edit of s.edits||[]){
    if(edit.op!=='Tint'&&edit.op!=='Untint')continue
    const goal=edit.op==='Tint'?1:0
    for(const [id,w] of edit.hits)weights[id]+=(goal-weights[id])*w
  }
  return weights
}

export function style(base,s,roots){
  const {src}=base,out=new Float32Array(src.length),rng=random(3814)
  const holds=new Float32Array(src.length/stride),zones=new Uint8Array(holds.length)
  const edits=new Map()
  for(const e of s.edits||[])if(e.op!=='Scissors'&&e.op!=='Tint'&&e.op!=='Untint'&&e.op!=='Refine')for(const [i,f] of e.hits){
    if(!edits.has(i))edits.set(i,[])
    edits.get(i).push([e,f])
  }
  for(let i=0;i<holds.length;i++){
    const p=i*stride,side=Math.sign(src[p+15])||1, zone=region(src[p+15],src[p+17])
    zones[i]=zone
    const opts={...s,...s.zones?.[zone]}
    const phase=rng()*6.28
    holds[i]=opts.hold/100
    let length=opts.length/100
    for(const [e,f] of edits.get(i)||[]){
      if(e.op==='Cut')length*=1-.41*f
      if(e.op==='Grow')length*=1+.22*f
      if(e.op==='Pin')holds[i]=max(holds[i],f*.96)
    }
    length=max(.09,min(2,length))
    // Leave authored control points untouched on a neutral, unshifted guide.
    if(base.strandOnly&&length===1&&!opts.curl&&!opts.volume&&!opts.part&&!edits.has(i)&&
      roots[3*i]===src[p]&&roots[3*i+1]===src[p+1]&&roots[3*i+2]===src[p+2]){
      out.set(src.subarray(p,p+stride),p)
      continue
    }
    for(let j=0;j<N;j++){
      const t=j/(N-1),k=p+3*j
      const u=max(0,t-.25)/.75, v=max(0,t-min(.25,t))*(length-1)+t
      const l=max(0,min(N-2,Math.floor(v*(N-1)))),mix=v*(N-1)-l
      for(let d=0;d<3;d++){
        const a=p+3*l+d
        const point=base.strandOnly&&length===1?src[k+d]:src[a]+(src[a+3]-src[a])*mix
        out[k+d]=point+(roots[3*i+d]-src[p+d])*(base.short?1:1-smooth(0,.29,t))
      }
      const r=opts.curl*.00022*smooth(0,.44,t),b=opts.volume*.00039*smooth(0,.2,t)
      out[k]+=b*side+sin(phase+u*16)*r+opts.part*.00045*sin(PI*t)**2*(1-u)
      out[k+1]+=b*.8*sin(PI*t)
      out[k+2]+=cos(phase+u*16)*r+b*Math.sign(out[k+2])*.48
      for(const [e,f] of edits.get(i)||[]){
        if(e.op==='Shape'){
          if(j>=f[0])for(let d=0;d<3;d++)out[k+d]+=f[1+(j-f[0])*3+d]*.00001
          continue
        }
        const fall=f*smooth(0,.24,t)*Math.exp(-((t-e.t)**2)/.16)
        if(e.op==='Comb'||e.op==='Grab')for(let d=0;d<3;d++)out[k+d]+=e.delta[d]*fall*(e.op==='Comb'?t:1)
        if(e.op==='Puff'){out[k]+=side*.019*fall;out[k+1]+=.017*fall}
        if(e.op==='Smooth'&&j>1)for(let d=0;d<3;d++)out[k+d]+=((2*out[k+d-3]-out[k+d-6])-out[k+d])*.42*fall
      }
    }
  }
  return {out,holds,zones}
}

// The same generator feeds the viewport, card bake and Alembic.
export function children(base,styled,s,count=s.density){
  const {src,fibers,links}=base,n=src.length/stride
  const authored=base.strandOnly||base.short
  const follow=!authored&&fibers&&s.fit?.follow,combed=!authored&&fibers&&s.fit?.comb
  const layer=follow?fillLayer(fibers,!!base.widths):null
  const paths=layer?.out??fibers
  const widths=(layer||authored)&&base.widths?new Uint8Array(count*N):undefined
  let inner=layer||widths?new Uint8Array(count):null
  const variation=combed ? .004 : base.cut==='cascade' ? .018 : .038
  const rng=random(746),out=new Float32Array(count*stride),ids=new Uint16Array(count),shade=new Float32Array(count)
  let nextId=0
  for(let i=0;i<count;i++){
    const id=fibers?Math.floor(i*links.length/count):0
    const g=ids[i]=fibers?links[id]:base.cut==='cascade'?Math.floor(i*n/count):i%n
    const p=g*stride,narrow=g>=base.wispStart
    let phase,fly,a=0,b=0,drop=0
    if(authored){
      // Preserve the authored part, length and taper. User edits still move
      // all followers of the selected guide.
      if(widths)widths.set(base.widths.subarray(id*N,id*N+N),i*N)
      // Keep phase and shade attached to the same strand at lower density.
      for(;nextId<id;nextId++){rng();rng()}
      nextId=id+1
      phase=rng()*6.28;fly=1
      shade[i]=.72+rng()*.56
    }else if(layer){
      phase=layer.phase[id];fly=layer.fly[id]
      shade[i]=layer.shade[id];inner[i]=layer.inner[id]
      if(widths)widths.set(base.widths.subarray(id*N,id*N+N),i*N)
    }else{
      const rad=rng()**.55,theta=rng()*6.283
      const w=(fibers?.001:narrow?.0022:base.cut==='cascade'?.006:.008)*rad
      phase=rng()*6.28;fly=rng()<.026?3:1
      a=w*cos(theta);b=w*sin(theta);drop=(rng()-.5)*variation
      shade[i]=(.58+rng()*.9)*(fly>1?1.23:1)
    }
    for(let j=0;j<N;j++){
      const t=j/(N-1),k=i*stride+j*3,l=p+j*3
      const lock=base.cut==='cascade'?smooth(0,.15,t)*(1-.55*smooth(.77,1,t)):1
      const r=(1-s.clump*.009*t)*(.48+.52*smooth(0,.3,t))*lock
      const f=(narrow?.000055:.00012)*s.frizz*(t+.24)*fly
      const rootBlend=base.short?1:1-smooth(0,.29,t)
      for(let d=0;d<3;d++){
        let v=styled.out[l+d]
        if(fibers){
          const original=paths[id*stride+j*3+d],off=original-src[l+d]
          const snap=(base.fiberRoots?.[id*3+d]??fibers[id*stride+d])-fibers[id*stride+d]
          const guideSnap=styled.out[p+d]-src[p+d]
          if(authored){
            // Subtract the projected guide at the same precision as style().
            // Transfer only the edit, then apply the follower's own binding.
            const projected=Math.fround(src[l+d]+guideSnap*rootBlend)
            const delta=v-projected+snap*rootBlend-off*s.clump*.003*t
            v=delta?original+delta:original
          }else v+=off*(1-s.clump*.003*t)+(snap-guideSnap)*rootBlend
        }
        out[k+d]=v
      }
      if(fibers&&!j||authored&&!s.frizz)continue
      out[k]+=a*r+f*sin(phase+13*t)
      out[k+1]+=b*r*(1-t)+drop*t**3
      out[k+2]+=b*r+f*cos(phase+10*t)
      if(base.cut==='cascade'&&!narrow&&j)out[k+2]+=a*.85*smooth(.24,.07,t)
    }
  }
  if(combed&&!follow)inner=spreadUndercoat(out,false)
  if(inner)for(let i=0;i<count;i++)if(inner[i])shade[i]*=.73
  const rows=refinementRows(s)
  if(rows)refineFollowers(out,ids,styled.out,rows,stride)
  return {out,ids,shade,inner,widths}
}

// Fan a subset of followers across the lock, keeping the outer detail.
// Work in the local tangent plane so the fill follows the hair around the
// skull, then rides the same guide as the lock when it moves.
function spreadUndercoat(out,follow){
  const rng=random(709),copy=new Float32Array(stride),inner=new Uint8Array(out.length/stride)
  const shift=follow?new Float32Array(stride):null
  for(let i=0;i<inner.length;i++){
    if(rng()>(follow?.55:.49))continue
    const p=i*stride,offset=(rng()-.5)*(follow?.068:.044)
    copy.set(out.subarray(p,p+stride))
    let u=0,v=0,w=0,arc=0,peak=0
    for(let j=1;j<N-1;j++){
      const k=j*3,x=copy[k],y=max(0,copy[k+1]-1.61),z=copy[k+2]-.01
      const a=max(k-9,0),b=min(k+9,stride-3)
      const tx=copy[b]-copy[a],ty=copy[b+1]-copy[a+1],tz=copy[b+2]-copy[a+2]
      const ax=y*tz-z*ty,ay=z*tx-x*tz,az=x*ty-y*tx
      const norm=max(.0004,Math.hypot(ax,ay,az))
      u=u*.58+.42*ax/norm;v=v*.58+.42*ay/norm;w=w*.58+.42*az/norm
      const reach=Math.hypot(x-copy[0],copy[k+1]-copy[1],copy[k+2]-copy[2])
      const taper=1-smooth(follow?.70:.64,1,j/(N-1))
      if(!follow){
        const spread=offset*smooth(0,.048,reach)*taper*(1-.64*smooth(.064,.104,z))
        out[p+k]+=u*spread;out[p+k+1]+=v*spread;out[p+k+2]+=w*spread
        continue
      }
      // A curl can turn back toward its own root. Use the travelled
      // distance as well as the chord so its inner layer stays continuous.
      arc+=Math.hypot(x-copy[k-3],copy[k+1]-copy[k-2],copy[k+2]-copy[k-1])
      // Fade the fill away from the head to avoid widening free tips.
      const radius=Math.hypot(x/.09,y/.121,z/.109)
      const scalp=smooth(-.115,-.052,copy[k+1]-1.61)*(1-smooth(1.22,1.95,radius))
      const weight=smooth(0,.045,(arc+reach)/2)*taper*(1-.55*smooth(.064,.104,z))*(.16+.84*scalp)
      const spread=offset*weight,pull=.36*weight*scalp*min(.15,max(0,1-1.025/radius))
      shift[k]=u*spread-x*pull
      shift[k+1]=v*spread-y*pull
      shift[k+2]=w*spread-z*pull
      peak=max(peak,weight)
    }
    if(follow){
      if(peak<.06)continue
      // Smooth only the offsets, in both directions, with fixed ends.
      for(let j=3;j<stride-3;j++)shift[j]=.68*shift[j]+.32*shift[j-3]
      for(let j=stride-4;j>=3;j--)shift[j]=.68*shift[j]+.32*shift[j+3]
      for(let j=3;j<stride-3;j++)out[p+j]+=shift[j]
    }
    inner[i]=1
  }
  return inner
}

// Preserve free locks. The same hairline as the built-in cuts defines where
// extra coverage is useful. Fade across the brow, nape and outer volume.
// This only scales the displacement of the inner layer, never the source.
const forehead=Float32Array.from({length:256},(_,i)=>hairline((i/256-.5)*2*PI,false))
function support(p,k){
  const x=p[k]/.09,y=(p[k+1]-1.61)/.111,z=(p[k+2]-.01)/.105
  const horizontal=Math.sqrt(x*x+z*z)
  const radius=Math.sqrt(x*x+y*y+z*z)
  const angle=Math.atan2(x,z)*(256/(2*PI))+128
  const above=Math.atan2(y,horizontal)-forehead[angle&255]
  const face=smooth(.17,.68,z/(horizontal+1e-6))
  return (1-face*(1-smooth(-.38,.02,above)))*(1-smooth(1.6,2.2,radius))*smooth(-1,-.65,y)
}

function limitFill(out,inner,source){
  const weight=new Float32Array(N)
  for(let i=0;i<inner.length;i++)if(inner[i]){
    const p=i*stride
    for(let j=1;j<N-1;j++){
      const k=p+j*3
      // Evaluate both positions so a free curl cannot be pulled into the
      // cap and a scalp strand cannot be pushed out over an eye.
      weight[j]=.03+.97*min(support(source,k),support(out,k))
    }
    weight[0]=weight[1];weight[N-1]=weight[N-2]
    for(let j=1;j<N-1;j++)weight[j]=.7*weight[j]+.3*weight[j-1]
    for(let j=N-2;j>0;j--)weight[j]=.7*weight[j]+.3*weight[j+1]
    for(let j=3;j<stride-3;j++)out[p+j]=source[p+j]+(out[p+j]-source[p+j])*weight[j/3|0]
  }
}

// The density field and follower positions belong to the imported rest
// shape. Reuse them for brush strokes and density changes. Sample original
// IDs so a strand keeps its layer when the preview count changes.
const importedLayers=new WeakMap()
function fillLayer(fibers,surface){
  let layer=importedLayers.get(fibers)
  if(!layer||layer.surface!==surface){
    // The scalp solver already allocated a second layer at uncovered
    // roots. A second lateral spread would move stubble over the ears.
    const out=surface?fibers:fibers.slice()
    const inner=surface?new Uint8Array(fibers.length/stride):spreadUndercoat(out,true)
    if(surface)inner.fill(1,surfaceCount(inner.length))
    else{
      balance(out,inner)
      limitFill(out,inner,fibers)
      alignFlow(out,N,inner)
    }
    // Keep the six draws of the full-density sequence. A density
    // adjustment must not reroll colour or frizz for surviving fibers.
    const rng=random(746),n=inner.length
    const phase=new Float64Array(n),fly=new Uint8Array(n),shade=new Float32Array(n)
    for(let i=0;i<n;i++){
      rng();rng()
      phase[i]=rng()*6.28
      fly[i]=rng()<.026?3:1
      rng()
      shade[i]=(.58+rng()*.9)*(fly[i]>1?1.23:1)
    }
    layer={out,inner,phase,fly,shade,surface}
    importedLayers.set(fibers,layer)
  }
  return layer
}

// Even out the fill across each lock without redirecting the visible
// surface. Deposit length on a spherical shell so parallel layers count
// together. Trilinear sampling avoids a seam at the part or the poles.
function balance(out,inner){
  // The reference shell is 100 mm in radius with 10 mm grid spacing.
  const width=25,plane=width*width,field=new Float32Array(plane*width)
  const offset=new Float32Array(stride)
  function sample(x,y,z,value=0){
    const scale=10/max(.03,Math.sqrt(x*x+y*y+z*z))
    const a=12+x*scale,b=12+y*scale,c=12+z*scale
    const base=(a|0)+(b|0)*width+(c|0)*plane,u=a-(a|0),v=b-(b|0),w=c-(c|0)
    let sum=0
    for(let n=0;n<8;n++){
      const id=base+(n&1)+(n&2?width:0)+(n&4?plane:0)
      const weight=(n&1?u:1-u)*(n&2?v:1-v)*(n&4?w:1-w)
      if(value)field[id]+=weight*value
      else sum+=field[id]*weight
    }
    return sum
  }
  for(let i=0;i<out.length;i+=stride)for(let k=i+3;k<i+stride;k+=3){
    const x=out[k],y=out[k+1]-1.61,z=out[k+2]-.01
    if(y<-.115)continue
    const dx=x-out[k-3],dy=out[k+1]-out[k-2],dz=out[k+2]-out[k-1]
    const length=Math.sqrt(dx*dx+dy*dy+dz*dz)*100
    const n=min(4,max(1,Math.ceil(length)))
    for(let j=0;j<n;j++){
      const t=(j+.5)/n
      sample(x-t*dx,y-t*dy,z-t*dz,length/n)
    }
  }
  for(let i=0;i<inner.length;i++){
    if(!inner[i])continue
    const p=i*stride
    offset.fill(0)
    let arc=0
    for(let k=3;k<stride-3;k+=3){
      const j=p+k,x=out[j],y=out[j+1]-1.61,z=out[j+2]-.01
      if(y<-.105)continue
      const r=Math.sqrt(x*x+y*y+z*z)
      if(r<.05||r>.18)continue
      arc+=Math.hypot(x-out[j-3],out[j+1]-out[j-2],out[j+2]-out[j-1])
      const a=max(p,j-6),b=min(p+stride-3,j+6)
      const dx=out[b]-out[a],dy=out[b+1]-out[a+1],dz=out[b+2]-out[a+2]
      const u=y*dz-z*dy,v=z*dx-x*dz,w=x*dy-y*dx
      const size=max(.00015,Math.sqrt(u*u+v*v+w*w)),step=.012/size
      const left=sample(x-u*step,y-v*step,z-w*step)
      const right=sample(x+u*step,y+v*step,z+w*step)
      if(!left||!right)continue
      // Taper at unsupported edges, the neck, roots and tips. Keep the
      // redistributed hair slightly inside the detail layer.
      const weight=.020*smooth(0,.028,arc)*(1-smooth(.84,1,k/(stride-3)))*
        smooth(-.105,-.028,y)*(1-smooth(.125,.18,r))*
        smooth(0,1,min(left,right))*smooth(0,7,sample(x,y,z))
      const across=weight*(left-right)/(left+right)/size,below=.22*weight/r
      offset[k]=u*across-x*below
      offset[k+1]=v*across-y*below
      offset[k+2]=w*across-z*below
    }
    for(let k=3;k<stride-3;k++)offset[k]=.45*offset[k]+.55*offset[k-3]
    for(let k=stride-4;k>=3;k--)offset[k]=.45*offset[k]+.55*offset[k+3]
    for(let k=3;k<stride-3;k++)out[p+k]+=offset[k]
  }
}
