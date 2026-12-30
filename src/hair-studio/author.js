// Expand original hand-drawn paths into the same editable strand format the
// studio uses for imported grooms. No model, source wig or project is read.
import {CatmullRomCurve3,Vector3} from 'three'
import {random,smooth,TAU} from '../portrait/surface.js'
import {guides,N,stride,settings,validateGroom,validLockGroupName} from './curves.js'
import {fitDefaults,validateGroomAsset} from './import.js'
import {rootHold} from './flow.js'
import {scalpOrigin} from './scalp-field.js'

const count=20000
function check(value,message){
  if(!value)throw Error('Lock recipe: '+message)
}
function fields(obj,keys){
  check(obj&&typeof obj==='object'&&!Array.isArray(obj),'expected an object.')
  for(const key of Object.keys(obj))check(keys.includes(key),'unknown field '+key+'.')
}
const between=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b

function parse(recipe){
  fields(recipe,['version','name','seed','color','rootColor','accent','locks'])
  const {version,name,seed=1,color='#714d38',rootColor='#322620',accent='#c39464',locks}=recipe
  check(version===1&&validLockGroupName(name),'use version 1 and a name of 1–64 characters.')
  check(Number.isInteger(seed)&&between(seed,0,0xffffffff),'seed must be an unsigned 32-bit integer.')
  for(const c of [color,rootColor,accent])check(typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c),'use #RRGGBB colors.')
  check(Array.isArray(locks)&&between(locks.length,1,128),'provide 1–128 locks.')
  const names=new Set(),rows=[]
  function add(lock){
    check(validLockGroupName(lock.name)&&!names.has(lock.name.toLowerCase()),'use unique lock names of 1–64 characters.')
    names.add(lock.name.toLowerCase())
    rows.push(lock)
  }
  for(const item of locks){
    fields(item,['name','mirror','points','width','depth','weight','stagger','rootLength','tint','pin','variation','curled'])
    const {points,width=18,depth=7,weight=width,stagger=8,variation=0,rootLength=0,tint=0,pin=0}=item
    check(between(width,1,100)&&between(depth,1,60)&&between(weight,.01,1000),'invalid lock width, depth or weight.')
    check(between(variation,0,1),'variation must be between 0 and 1.')
    check(between(stagger,0,40)&&between(rootLength,0,120)&&between(tint,0,1)&&between(pin,0,1),'invalid stagger, root length, tint or pin.')
    check(Array.isArray(points)&&between(points.length,2,64),'use 2–64 points per lock.')
    const path=points.map(p=>{
      check(Array.isArray(p)&&p.length===3&&p.every(v=>between(v,-2000,2000)),'expected [x,y,z] offsets in millimetres.')
      return new Vector3(...p)
    })
    const root=path[0]
    check(between(root.length(),50,150)&&root.y>=-90,'start each path near the scalp, relative to its center in mm.')
    for(let i=1;i<path.length;i++)check(path[i].distanceTo(path[i-1])>=1,'consecutive points must be at least 1 mm apart.')
    check(item.curled===undefined||typeof item.curled==='boolean','invalid curl contact option.')
    const lock={name:item.name,curled:item.curled,path,width,depth,weight,stagger,variation,rootLength,tint,pin}
    add(lock)
    if(item.mirror!==undefined)add({...lock,name:item.mirror,path:path.map(p=>new Vector3(-p.x,p.y,p.z))})
  }
  check(rows.length<=128,'at most 128 locks including mirrors.')
  return {name,seed,color,rootColor,accent,rows}
}

// More samples near the root. Carry the previous transverse axis along
// the curve to avoid flipping the bundle at inflection points.
function frames(path){
  const curve=new CatmullRomCurve3(path),length=curve.getLength()
  check(between(length,10,3000),'path length must be 10–3000 mm.')
  let axis
  return Array.from({length:N},(_,j)=>{
    const t=j/(N-1),u=t*(.6+.4*t)
    const center=curve.getPointAt(u),tangent=curve.getTangentAt(u)
    check(tangent.lengthSq()>.99,'degenerate path tangent.')
    if(!axis)axis=new Vector3().crossVectors(tangent,center)
    axis=axis.clone().addScaledVector(tangent,-axis.dot(tangent))
    if(axis.lengthSq()<1e-8){
      axis.set(1,0,0)
      if(Math.abs(tangent.x)>.9)axis.set(0,0,1)
      axis.addScaledVector(tangent,-axis.dot(tangent))
    }
    axis.normalize()
    const normal=new Vector3().crossVectors(tangent,axis)
    return {center,tangent,axis,normal,u,length}
  })
}

// Place each follicle on a generic head ellipsoid. The editor binds the
// resulting rays to the actual scalp and settles each path on the outfit.
function writeFiber(out,start,lock,stations,a,b,phase,rng){
  const micro=TAU*rng(),tip=(2*rng()-1)*Math.min(lock.stagger,stations[0].length*.12)
  // Keep the original root distribution and random sequence. Neighbours
  // share the guide phase, but each follower has its own bend and release.
  const v=lock.variation,frequency=5+micro*1.55
  const loose=Math.max(0,(Math.sin(micro*17+phase)-.98)*50)
  const p=new Vector3(),shift=new Vector3()
  for(let j=0;j<N;j++){
    const {center,tangent,axis,normal,u,length}=stations[j]
    const taper=1-(.78-.47*v)*smooth(.60,1,u)
    const free=smooth(0,.25,u)*Math.min(1,length/150)
    const drift=.08*free*Math.sin(9*u+phase)
    const noise=.02*free*Math.sin(21*u+micro)
    p.copy(center).addScaledVector(axis,lock.width*(a*taper+drift+noise))
      .addScaledVector(normal,lock.depth*(b*taper+.1*free*Math.cos(12*u+phase)-noise))
      .addScaledVector(tangent,tip*smooth(.55,1,u))
    if(v&&j){
      const strength=v*smooth(0,.12,u)*Math.min(1,length/140)
      const lift=strength*(1.45+loose*11+2.8*smooth(.58,1,u))
      p.addScaledVector(axis,lift*Math.sin(frequency*u+micro))
        .addScaledVector(normal,lift*Math.sin(phase+micro*4+u*8))
        .addScaledVector(normal,strength*2.1*Math.cos(13*u+phase))
    }
    if(!j){
      const r=Math.hypot(p.x/84,p.y/111,p.z/105)
      check(r>.1,'root spread crosses the center of the scalp.')
      shift.copy(p).multiplyScalar(1/r-1)
    }
    p.addScaledVector(shift,1-smooth(0,.29,u))
    const k=start+3*j
    out[k]=scalpOrigin[0]+p.x*.001
    out[k+1]=scalpOrigin[1]+p.y*.001
    out[k+2]=scalpOrigin[2]+p.z*.001
  }
}

export function authorHair(recipe){
  const {name,seed,color,rootColor,accent,rows}=parse(recipe)
  const rng=random(seed)
  const src=new Float32Array(guides*stride),fibers=new Float32Array(count*stride)
  const guideLockId=new Int32Array(guides),renderLockId=new Int32Array(count)
  const links=new Uint16Array(count),follicleIds=new Uint32Array(count)
  const data={strandOnly:true,src,fibers,links,guideLockId,renderLockId,follicleIds}
  const lockGroups=[],rootOffsets=[],tints=[],pins=[]
  // Allocate at least one guide to every lock. Interleave followers so
  // density reduction does not hide an entire region of the hairstyle.
  const total=rows.reduce((sum,l)=>sum+l.weight,0)
  let weight=0,id=0,index=0
  for(const [label,lock] of rows.entries()){
    const stations=frames(lock.path),group={name:lock.name,guides:[]}
    lockGroups.push(group)
    weight+=lock.weight
    const end=label+1+Math.round((guides-rows.length)*weight/total)
    const first=id
    for(;id<end;id++){
      group.guides.push(id)
      guideLockId[id]=label
      rootOffsets.push(lock.rootLength)
      if(lock.tint)tints.push([id,lock.tint])
      if(lock.pin)pins.push([id,lock.pin])
      const a=(id-first+.5)/(end-first)-.5,b=(rng()-.5)*.8,phase=TAU*rng()
      const stop=Math.round((id+1)*count/guides)
      for(let j=0;index<stop;index++,j++){
        // 7919 and 20000 are coprime. Each physical strand gets one slot.
        const slot=index*7919%count,k=slot*stride
        links[slot]=id
        follicleIds[slot]=index
        renderLockId[slot]=label
        const x=j?a+(rng()-.5)*Math.min(1,.12+1/(end-first)):a
        const y=j?b+(rng()-.5)*.32:b
        writeFiber(fibers,k,lock,stations,x,y,phase,rng)
        if(!j)src.set(fibers.subarray(k,k+stride),id*stride)
      }
    }
  }
  const edits=[]
  for(const [op,hits] of [['Tint',tints],['Pin',pins]])if(hits.length)edits.push({op,t:.5,delta:[0,0,0],hits})
  const groom={...settings('custom'),source:'authored',title:name,fit:{...fitDefaults,follow:false},strandOnly:true,pending:false,
    density:count,clump:0,frizz:0,hold:rootHold(fibers),renderMode:'strands',strandDetail:true,
    lockGroups,rootOffsets,rootLength:0,rootColor,accent,edits}
  if(rows.some(l=>l.curled))groom.curlGuides=lockGroups.flatMap((g,i)=>rows[i].curled?g.guides:[])
  validateGroom(groom,true)
  validateGroomAsset(groom,data)
  return {groom,data,color,name}
}
