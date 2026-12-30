import {mirroredDab} from './symmetry.js'
import {Matrix3,Vector3} from 'three'
import {clamp,smooth} from '../math/mesh.js'
import {HEAD,JOINTS} from './archive.js'
import {pinnedVertices} from './sculpt.js'
import {frameVertices} from '../epic/head-landmarks.js'

export const smoothRegions=['cheeks','chin','forehead']
const origin=3*JOINTS
const percent=v=>clamp(Number(v)||0,0,100)
export const maxRelaxMm=3
const validOffset=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)&&Math.hypot(...v)<=maxRelaxMm
const validId=id=>Number.isInteger(+id)&&String(+id)===id&&+id>=0&&+id<HEAD

// Local edits are a separate, optional head field. Older editors reject
// unknown regional controls, including on cards in the personal library.
export function checkSmoothing(layer,local){
  const record=v=>v&&typeof v==='object'&&!Array.isArray(v)
  if(local!==undefined&&(!record(local)||Object.entries(local).some(([id,v])=>!validId(id)||!validOffset(v))))
    throw Error('Invalid face smoothing layer')
  if(layer===undefined)return
  if(!record(layer)||Object.entries(layer).some(([key,value])=>{
    if(key==='paint')return !record(value)||Object.entries(value).some(([id,v])=>
      !validId(id)||!Number.isFinite(v)||Math.abs(v)>100)
    return !smoothRegions.includes(key)||!Number.isFinite(value)||percent(value)!==value
  }))throw Error('Invalid face smoothing layer')
}

export function smoothingPins(head,settings){
  const pins=settings.pins?.length?pinnedVertices(head.markers(settings),settings):new Set()
  if(settings.precision?.strength!==0)for(const [i,v] of Object.entries(settings.precision?.points??{})){
    if(v?.[0]===0&&v[1]===0&&v[2]===0)pins.add(+i)
  }
  return pins
}

// Skin close to a lip or lid is editable. Keep the opening itself fixed,
// including the hidden return into the mouth, and leave the frame and neck
// to their own solvers. Use the bind position so expressions cannot move
// vertices into or out of these protections.
export function relaxWeight(anchor,id){
  if(frameVertices.includes(id))return 0
  const j=3*id,x=Math.abs(anchor[j])*1000,y=anchor[j+1]*1000-1600,z=anchor[j+2]*1000
  const throat=smooth(12,64,z),neck=smooth(-58-60*throat,-45-60*throat,y)
  if(!neck)return 0
  if(z<58)return neck
  const eye=Math.hypot((x-32)/18.5,(y-8)/9.5)
  const seam=Math.abs(y+63.2+1.75*smooth(7,25,x))
  const lip=Math.hypot(Math.max(x-25.5,0),Math.max(seam-2.5,0))
  const inside=smooth(96,110,z+.021*x*x)
  const mouth=Math.max(smooth(.55,5.8,lip)*inside,smooth(26,32,x),smooth(11,17,seam))
  return neck*smooth(1,1.35,eye)*mouth
}

// Template coordinates keep the brush attached to the same skin across
// identity edits. Leave the lip border, eyes, nose, ears and neck alone.
export function smoothZone(anchor,i){
  const j=3*i,x=Math.abs(anchor[j])*1000,y=anchor[j+1]*1000-1600,z=anchor[j+2]*1000
  const forehead=smooth(29,49,y)*smooth(113,80,y)*smooth(65,42,x)*smooth(60,88,z)
  if(forehead)return {mask:forehead,forehead:true}
  const cheek=smooth(20,32,x)*smooth(65,53,x)*smooth(-7,-22,y)*smooth(-110,-93,y)
  const chin=smooth(-78,-89,y)*smooth(-111,-101,y)*smooth(46,34,x)
  const mouth=((x/31)**4+((y+63)/18)**4)**.25
  const mask=Math.max(cheek,chin)*smooth(52,78,z)*smooth(.99,1.25,mouth)
  if(mask)return {mask,chin:smooth(40,21,x)*smooth(-65,-82,y)}
}

// Solve the symmetric normal equations for the height at the patch
// centre. Pivoting and a small ridge keep sparse neighbourhoods stable.
function intercept(a){
  for(let i=0;i<6;i++){
    const row=i*7
    a[row+i]+=1e-8
    for(let k=0;k<i;k++)a[row+k]=a[7*k+i]
  }
  for(let k=0;k<6;k++){
    let pivot=k
    for(let i=k+1;i<6;i++)if(Math.abs(a[i*7+k])>Math.abs(a[pivot*7+k]))pivot=i
    if(pivot!==k)for(let j=k;j<7;j++){
      const tmp=a[7*k+j];a[7*k+j]=a[7*pivot+j];a[7*pivot+j]=tmp
    }
    for(let i=k+1;i<6;i++){
      const f=a[i*7+k]/a[k*7+k]
      for(let j=k+1;j<7;j++)a[i*7+j]-=f*a[k*7+j]
    }
  }
  for(let k=5;k>=0;k--){
    for(let j=k+1;j<6;j++)a[k*7+6]-=a[k*7+j]*a[j*7+6]
    a[k*7+6]/=a[k*7+k]
  }
  return a[6]
}

export function surface(p,triangles){
  const n=new Float64Array(p.length),area=new Float64Array(HEAD)
  for(let f=0;f<triangles.length;f+=3){
    const i=3*triangles[f],j=3*triangles[f+1],k=3*triangles[f+2]
    if(Math.max(i,j,k)>=p.length)continue
    const x=p[j]-p[i],y=p[j+1]-p[i+1],z=p[j+2]-p[i+2]
    const u=p[k]-p[i],v=p[k+1]-p[i+1],w=p[k+2]-p[i+2]
    const a=y*w-z*v,b=z*u-x*w,c=x*v-y*u,size=Math.sqrt(a*a+b*b+c*c)
    for(let h=f;h<f+3;h++){
      const id=triangles[h],t=3*id
      area[id]+=size;n[t]+=a;n[t+1]+=b;n[t+2]+=c
    }
  }
  for(let i=0;i<n.length;i+=3){
    const length=Math.hypot(n[i],n[i+1],n[i+2])||1
    n[i]/=length;n[i+1]/=length;n[i+2]/=length
  }
  return {n,area}
}

// Moving least squares in the local tangent frame. A quadratic follows
// broad curvature without the shrinkage of averaging vertex positions.
function pass(p,triangles,rows,sigma){
  const {n,area}=surface(p,triangles),out=p.slice()
  const a=new Float64Array(42)
  const radius=2.9*sigma
  const buckets=new Map()
  const cell=j=>Math.floor(p[j]/radius)+256*Math.floor(p[j+1]/radius)+65536*Math.floor(p[j+2]/radius)
  for(let j=0;j<p.length;j+=3){
    const key=cell(j)
    if(!buckets.has(key))buckets.set(key,[])
    buckets.get(key).push(j)
  }
  const offsets=[]
  for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++)offsets.push(i+256*j+65536*k)
  for(const row of rows){
    const i=3*row.id,nx=n[i],ny=n[i+1],nz=n[i+2]
    const mask=row.mask*smooth(.04,.38,nz)
    if(!mask)continue
    const inv=1/Math.hypot(nx,nz),ux=-nz*inv,uz=nx*inv,key=cell(i)
    a.fill(0)
    for(const offset of offsets){
      const bucket=buckets.get(key+offset)
      if(!bucket)continue
      for(const j of bucket){
        const x=p[j]-p[i],y=p[j+1]-p[i+1],z=p[j+2]-p[i+2],r2=x*x+y*y+z*z
        if(r2>radius*radius)continue
        const alignment=nx*n[j]+ny*n[j+1]+nz*n[j+2]
        if(alignment<=.35)continue
        const w=area[j/3]*Math.exp(-.5*r2/(sigma*sigma))*smooth(.35,.8,alignment)
        const u=(ux*x+uz*z)/sigma,v=(ny*uz*x+(nz*ux-nx*uz)*y-ny*ux*z)/sigma
        // Upper triangle of the weighted normal matrix for
        // [1, u, v, u², uv, v² | height]. This loop visits millions of
        // neighbours per fit. Keep the products in registers.
        const uu=u*u,uv=u*v,vv=v*v,h=nx*x+ny*y+nz*z
        const wu=w*u,wv=w*v,wuu=w*uu,wuv=w*uv,wvv=w*vv
        a[0]+=w;a[1]+=wu;a[2]+=wv;a[3]+=wuu;a[4]+=wuv;a[5]+=wvv;a[6]+=w*h
        a[8]+=wu*u;a[9]+=wu*v;a[10]+=wu*uu;a[11]+=wu*uv;a[12]+=wu*vv;a[13]+=wu*h
        a[16]+=wv*v;a[17]+=wv*uu;a[18]+=wv*uv;a[19]+=wv*vv;a[20]+=wv*h
        a[24]+=wuu*uu;a[25]+=wuu*uv;a[26]+=wuu*vv;a[27]+=wuu*h
        a[32]+=wuv*uv;a[33]+=wuv*vv;a[34]+=wuv*h
        a[40]+=wvv*vv;a[41]+=wvv*h
      }
    }
    const d=mask*.65*Math.tanh(intercept(a)/.65)
    out[i]+=d*nx;out[i+1]+=d*ny;out[i+2]+=d*nz
  }
  return out
}

function regionalStrength(layer,{forehead,chin}){
  return forehead?percent(layer.forehead):percent(layer.cheeks)*(1-chin)+percent(layer.chin)*chin
}

export function smoothingLayer(db,anchor,triangles){
  const m=db.fit
  const v=new Vector3()
  const inverse=new Matrix3().set(m[0],m[1],m[2],m[4],m[5],m[6],m[8],m[9],m[10]).invert()
  const rows=[]
  for(let i=0;i<HEAD;i++){
    if(db.mask[i]<.9)continue
    const zone=smoothZone(anchor,i)
    if(zone)rows.push({id:i,...zone})
  }
  // Cache the three radii against the unfiltered identity. Expressions,
  // painted weights and slider drags only need the inexpensive blend.
  let source,levels
  function prepare(delta){
    let p=new Float64Array(3*HEAD)
    for(let i=0;i<p.length;i+=3){
      const j=i+origin,k=db.mask[i/3]*10
      for(let c=0;c<3;c++){
        const a=c*4
        p[i+c]=1000*anchor[i+c]+k*(m[a]*delta[j]+m[a+1]*delta[j+1]+m[a+2]*delta[j+2])
      }
    }
    const buffers=[p]
    for(const radius of [5.2,7.5,9]){
      p=pass(p,triangles,rows,radius)
      buffers.push(p)
    }
    source=delta;levels=buffers
  }
  function regional(delta,layer,pins,fieldState){
    if(!layer||!smoothRegions.some(k=>percent(layer[k]))&&!layer.paint)return delta
    // During a shape drag transport the settled local offsets on the new
    // surface. Keep this gesture's field even if another view is evaluated.
    // A committed fit always derives its own levels from the final shape.
    if(!fieldState.levels&&delta!==source)prepare(delta)
    const field=fieldState.levels??=levels
    const out=delta.slice()
    for(const row of rows){
      const {id}=row
      if(pins.has(id))continue
      const base=regionalStrength(layer,row)
      const t=percent(base+(Number(layer.paint?.[id])||0))*.03
      if(!t)continue
      const i=3*id,l=Math.min(2,Math.floor(t)),a=field[l],b=field[l+1]
      const offset=j=>a[j]+(b[j]-a[j])*(t-l)-field[0][j]
      v.set(offset(i),offset(i+1),offset(i+2)).multiplyScalar(.1/db.mask[id]).applyMatrix3(inverse)
      out[origin+i]+=v.x;out[origin+i+1]+=v.y;out[origin+i+2]+=v.z
    }
    return out
  }
  return (delta,layer,pins,fieldState={},local)=>{
    let out=regional(delta,layer,pins,fieldState)
    // Local strokes solve the remaining difference on the assembled head.
    // Apply it once in the native frame, after the regional filter and before
    // rigging. Adding a dab never changes the source of the regional field.
    if(local)for(const [key,d] of Object.entries(local)){
      const id=+key
      if(!validId(key)||!validOffset(d))throw Error('Invalid face smoothing layer')
      if(pins.has(id)||db.mask[id]<.9||!relaxWeight(anchor,id))continue
      if(out===delta)out=delta.slice()
      v.fromArray(d).multiplyScalar(.1/db.mask[id]).applyMatrix3(inverse)
      const i=origin+3*id
      out[i]+=v.x;out[i+1]+=v.y;out[i+2]+=v.z
    }
    return out
  }
}

// A stroke takes the strongest dab at each vertex. Revisiting the same
// spot during one drag should not amplify it on faster displays.
export function smoothingStroke({anchor,head},layer,{mirror,radius,strength,mode}){
  const peak=new Map(),paint={...layer?.paint}
  const size=radius*.001,sign=mode==='Erase'?-1:1
  function dab(center,point){
    const k=center*3,[x,y,z]=point??[anchor[k],anchor[k+1],anchor[k+2]]
    let changed=false
    for(let id=0;id<HEAD;id++){
      const i=id*3
      const d2=(anchor[i]-x)**2+(anchor[i+1]-y)**2+(anchor[i+2]-z)**2
      if(d2>=size*size||!head.canDetail(id))continue
      const zone=smoothZone(anchor,id)
      if(!zone)continue
      const weight=Math.round(strength*smooth(size,0,Math.sqrt(d2)))
      if(weight<=(peak.get(id)??0))continue
      peak.set(id,weight)
      const base=regionalStrength(layer??{},zone)
      const initial=percent(base+(layer?.paint?.[id]??0))
      const next=percent(initial+sign*weight)
      if(next===initial)continue
      if(next===base)delete paint[id]
      else paint[id]=next-base
      changed=true
    }
    return changed
  }
  return id=>{
    if(!head.canDetail(id)||!smoothZone(anchor,id))return
    let changed=dab(id)
    if(mirror)changed=mirroredDab(head,id,anchor,dab)||changed
    if(changed)return {...paint}
  }
}
