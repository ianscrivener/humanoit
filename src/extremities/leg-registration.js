import {Vector3} from 'three'
import {clamp,smooth} from '../math/mesh.js'
import {toes} from './controls.js'
import {station} from './lower-leg-contours.js'

// BodyParts3D 20130619 · left ankle, tibial plateau and second ray in mm.
// The atlas is one subject, not the proportions of the edited character.
// Measure its envelope again from the mounted surfaces, never from world Y.
const tilt=20*Math.PI/180,cos=Math.cos(tilt),sin=Math.sin(tilt)
function local([x,h,z]){
  return [(x-73)*cos-(z-73)*sin,h,(z-73)*cos+(x-73)*sin]
}
const steps=24,knee=380
const lerp=(a,b,u)=>a+(b-a)*u
const boneName=/^(metatarsal|proximal|middle|distal)([1-5])$/
const anatomy={
  tibia:'Tibia',fibula:'Fibula',femur:'Distal femur',patella:'Patella',talus:'Talus',
  calcaneus:'Calcaneus',navicular:'Navicular',cuboid:'Cuboid',medialCuneiform:'Medial cuneiform',
  intermediateCuneiform:'Intermediate cuneiform',lateralCuneiform:'Lateral cuneiform',
  medial:'Gastrocnemius · medial head',lateral:'Gastrocnemius · lateral head',soleus:'Soleus',
  achilles:'Achilles tendon',anterior:'Tibialis anterior',posterior:'Tibialis posterior',
  plantaris:'Plantaris',popliteus:'Popliteus',extensorHallucis:'Extensor hallucis longus',
  flexorHallucis:'Flexor hallucis longus',extensorDigitorum:'Extensor digitorum longus',
  flexorDigitorum:'Flexor digitorum longus',fibularisLongus:'Fibularis longus',
  fibularisBrevis:'Fibularis brevis',fibularisTertius:'Fibularis tertius'
}
const driveKeys={medial:'gastro',lateral:'gastro',soleus:'soleus',achilles:'achilles',
  anterior:'anterior',posterior:'soleus',plantaris:'gastro',popliteus:'flex',
  extensorHallucis:'anterior',extensorDigitorum:'anterior',flexorHallucis:'soleus',
  flexorDigitorum:'soleus',fibularisLongus:'lateral',fibularisBrevis:'lateral',fibularisTertius:'anterior'}
// The reduced source contains long diagonals across thin tendons. Split
// shared edges in material space before fitting, not on a deformed frame.
// This adds transport samples, not additional anatomical detail.
function refine(vertices,faces,step){
  const mid=new Map(),result=[]
  function span(i,j){
    const a=vertices[i],b=vertices[j]
    return (a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2
  }
  function split(i,j,k){
    const a=span(i,j),b=span(j,k),c=span(k,i)
    if(Math.max(a,b,c)<=step*step){result.push(i,j,k);return}
    if(b>a&&b>=c)[i,j,k]=[j,k,i]
    else if(c>a&&c>b)[i,j,k]=[k,i,j]
    const key=Math.min(i,j)*65536+Math.max(i,j)
    if(!mid.has(key)){
      mid.set(key,vertices.length)
      vertices.push(vertices[i].map((v,axis)=>(v+vertices[j][axis])*.5))
    }
    const h=mid.get(key)
    split(i,h,k);split(h,j,k)
  }
  for(let i=0;i<faces.length;i+=3)split(faces[i],faces[i+1],faces[i+2])
  return Uint16Array.from(result)
}
const registered=new WeakMap()
function describe(atlas){
  if(registered.has(atlas))return registered.get(atlas)
  const box=()=>[Infinity,-Infinity,Infinity,-Infinity]
  const rows=Array.from({length:steps+1},box),parts=[]
  for(const [id,{points,indices}] of atlas){
    const digit=boneName.exec(id)
    const label=digit?(digit[1]==='metatarsal'?'Metatarsal':
      digit[1][0].toUpperCase()+digit[1].slice(1)+' phalanx')+' '+digit[2]:anatomy[id]
    const key=driveKeys[id],kind=id==='achilles'?'tendon':key?'muscle':'bone'
    const vertices=[],remap=new Map(),faces=[]
    let min=Infinity,max=-Infinity,lo=Infinity,hi=-Infinity
    for(let i=0;i<points.length;i+=3){
      const [x,h,z]=local(points.subarray(i,i+3))
      if(id==='femur'&&h>468)continue
      remap.set(i/3,vertices.length)
      vertices.push([x,h,z])
      min=Math.min(min,h);max=Math.max(max,h);lo=Math.min(lo,x);hi=Math.max(hi,x)
      if(h<14||h>402)continue
      const pos=h*steps/knee
      for(let j=Math.max(0,Math.ceil(pos-1.4));j<=Math.min(steps,pos+1.4);j++){
        const r=rows[j]
        r[0]=Math.min(r[0],x);r[1]=Math.max(r[1],x)
        r[2]=Math.min(r[2],z);r[3]=Math.max(r[3],z)
      }
    }
    for(let j=0;j<indices.length;j+=3){
      const a=remap.get(indices[j]),b=remap.get(indices[j+1]),c=remap.get(indices[j+2])
      if(a!=null&&b!=null&&c!=null)faces.push(a,b,c)
    }
    const belly=['medial','lateral','soleus'].includes(id)
    const refined=refine(vertices,faces,kind==='bone'?12:belly?6:9)
    const uv=kind==='bone'?null:new Float32Array(vertices.length*2)
    if(uv)vertices.forEach(([x,h],i)=>{uv[2*i]=(x-lo)/(hi-lo);uv[2*i+1]=(h-min)/(max-min)})
    parts.push({id,label,key,kind,digit,uv,vertices,indices:refined})
  }
  const smoothRows=rows.map((r,i)=>r.map((v,k)=>
    .5*v+.25*((rows[i-1]??r)[k]+(rows[i+1]??r)[k])))
  const data={parts,rows:smoothRows}
  registered.set(atlas,data)
  return data
}

// Fit every layer in a section with one map. In particular do not scale
// individual muscles to their own bounds, which destroys shared interfaces.
export function registerLeg(atlas,body,leg,rest,side){
  const {basis,section}=leg,{out,up,front,ankle,length}=basis
  const {parts,rows}=describe(atlas)
  const sign=side==='left'?1:-1
  const names=body.jointNames,suffix=sign>0?'_l':'_r'
  const joints=toes.flatMap(toe=>['01','02'].map(k=>names.indexOf(toe+'_'+k+suffix)))
  const toLocal=id=>new Vector3().fromArray(rest.joints,3*id).sub(ankle)
  const ball=toLocal(leg.ids.ball)
  const reach=ball.dot(front)/117
  const height=clamp(-ball.dot(up)/65,.0007,.00135)
  const width=joints[0]>=0&&joints[8]>=0?
    clamp(toLocal(joints[8]).sub(toLocal(joints[0])).dot(out)/64,.00065,.00155):length/knee
  const footScale=clamp(leg.heel.depth/60,.00065,.00145)
  // Match the proximal and distal digit axes, not just the ball of the
  // foot. Each toe has its own reach; scaling every endpoint together
  // leaves the small phalanges outside the tips of the fitted toes.
  const digits=Array.from({length:5},(_,i)=>{
    if(joints[2*i]<0||joints[2*i+1]<0)return
    const axes=[0,1].map(j=>{
      const p=toLocal(joints[2*i+j])
      return [p.dot(out),p.dot(up),p.dot(front)]
    })
    const p=parts.find(p=>p.id==='proximal'+(i+1)).vertices
    const end=parts.find(p=>p.id==='distal'+(i+1)).vertices
    const start=Math.min(...p.map(v=>v[2])),finish=Math.max(...end.map(v=>v[2]))
    const joint=Math.max(...p.map(v=>v[2]))-1
    function center(v,z){
      const knots=v.filter(q=>Math.abs(q[2]-z)<5)
      return [0,1].map(k=>{
        const a=knots.map(q=>q[k])
        return (Math.max(...a)+Math.min(...a))*.5
      })
    }
    const root=center(p,start),tip=center(end,finish)
    function axis(x,h,z){
      const s=clamp((z-start)/(finish-start),0,1)
      const dx=x-lerp(root[0],tip[0],s),dy=h-lerp(root[1],tip[1],s)
      const t=clamp((z-start)/(joint-start),-.45,1.25)
      return {dx,dy,t}
    }
    return {axis,start,locate(x,h,z){
      const {dx,dy,t}=axis(x,h,z)
      const [a,b,c]=axes[0].map((v,j)=>lerp(v,axes[1][j],t))
      return [a+dx*.8*width,b+(dy*.74-2)*height,c+Math.max(0,z-joint-.25*(joint-start))*.73*reach]
    }}
  })
  function fit(x,h,z,id,digit,rigid){
    const t=clamp(h/knee,0,1),f=t*steps,i=Math.min(steps-1,Math.floor(f))
    const [a,b,c,d]=rows[i].map((n,j)=>lerp(n,rows[i+1][j],f-i))
    // Measure the atlas at its original station, but register the belly
    // in the section it now occupies. Do not stretch the adjacent bones.
    const targetT=station(id,t,leg.layout.offsets)
    const [cx,cz,rx,rz]=section(targetT,rigid)
    const mx=cx+rx*1.68*(x-(a+b)*.5)/(b-a)
    const mz=cz+rz*1.72*(z-(c+d)*.5)/(d-c)
    const foot=smooth(57,-4,h),fore=smooth(15,110,z)
    const fx=lerp((x*.68+1.8)*width,(x-4)*width,fore)
    const fz=lerp(z*footScale*.88,z*reach,smooth(-5,100,z))
    const raw=[lerp(mx,fx,foot),lerp(h*length/knee,h*height*.90,foot),lerp(mz,fz,foot)]
    raw[1]+=(targetT-t)*length
    const band=smooth(248,353,h)
    raw[0]*=1-.084*band
    raw[2]*=1-.1*band
    if(id==='fibula'){
      raw[0]*=1-.11*smooth(70,0,h)
      raw[2]+=.0042*smooth(74,0,h)
    }
    if(id==='femur'){
      raw[0]*=.91
      raw[1]-=.015*smooth(385,465,h)
      raw[2]*=1-.095*smooth(381,433,h)
    }
    // Leave neutral articular space for the talus and the metatarsal
    // heads before rigid motion (dorsiflexion and toe-off).
    if(id==='tibia'){
      raw[2]-=.004*smooth(255,350,h)
      raw[1]+=.009*smooth(65,4,h)-.0019*smooth(330,368,h)
    }
    if(id==='talus')raw[0]-=.0018*smooth(.002,.014,raw[0])
    if(id==='flexorHallucis'||id==='flexorDigitorum')raw[1]+=.003*smooth(22,69,z)
    if(id==='patella')raw[2]-=.002
    if(id.startsWith('metatarsal'))raw[1]-=.0035*smooth(-65,-32,h)
    if(z<73||h>0||!digits.every(Boolean))return raw
    let toe
    if(digit)toe=digits[+digit[2]-1]
    else if(/^(flexor|extensor)/.test(id)){
      const score=d=>Math.abs(d.axis(x,h,z).dx)
      toe=id.endsWith('Hallucis')?digits[0]:digits.slice(1).reduce((u,v)=>score(u)<score(v)?u:v)
    }
    if(!toe)return raw
    const target=toe.locate(x,h,z),factor=smooth(toe.start-26,toe.start+1,z)
    const fitted=raw.map((v,i)=>lerp(v,target[i],factor))
    if(digit?.[1]==='metatarsal')fitted[2]-=.007*factor
    return fitted
  }
  const v=new Vector3()
  return parts.map(({vertices,digit,indices,id,label,key,kind,uv})=>{
    const n=vertices.length,positions=new Float32Array(n*3)
    const local=new Float32Array(n*3),bind=new Float32Array(n*3)
    let bone
    if(kind==='bone'){
      if(id==='femur')bone='thigh'
      else if(id==='tibia'||id==='fibula')bone='calf'
      else if(id==='patella')bone='patella'
      else if(digit&&digit[1]!=='metatarsal'){
        const j=joints[2*(+digit[2]-1)+(digit[1]==='proximal'?0:1)]
        bone=j>=0?j:'foot'
      }else bone='foot'
    }
    for(let j=0;j<n;j++){
      const [x,y,z]=fit(...vertices[j],id,digit,kind==='bone')
      const k=j*3
      local[k]=x;local[k+1]=y;local[k+2]=z
      v.copy(ankle).addScaledVector(out,x).addScaledVector(up,y).addScaledVector(front,z).toArray(bind,k)
    }
    // One digital hinge drives the two short terminal segments of the
    // smaller toes. Share the clearance between their adjoining facets.
    if(digit&&['middle','distal'].includes(digit[1])&&digit[2]!=='1'){
      const center=new Vector3()
      for(let j=0;j<bind.length;j+=3)center.add(v.fromArray(bind,j))
      center.multiplyScalar(1/n)
      for(let j=0;j<bind.length;j+=3)v.fromArray(bind,j).lerp(center,.135).toArray(bind,j)
    }
    const part={id,label,kind,key,positions,uv,indices:sign>0?indices:indices.slice().reverse(),
      layer:['medial','lateral','soleus','achilles'].includes(id)?id:undefined,activation:0,pressure:0}
    return {part,local,bind,bone}
  })
}
