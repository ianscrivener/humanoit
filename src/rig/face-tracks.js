import {Quaternion,Vector3} from 'three'

// A linearly interpolated local offset sweeps an arc when its physical
// parent turns. Recover the motion at the dominant driver, then sample
// that curve back in physical parent space only where the arc matters.
function motionEntry(parent,driver,rows,id){
  const frame=()=>({p:new Vector3(),q:new Quaternion()})
  return {parent,driver,position:new Vector3(),rotation:new Quaternion(),
    a:frame(),b:frame(),local:frame(),p:rows[3*id],q:rows[3*id+1]}
}

// Each limb response and its driver are siblings in segment space. Keep
// the curved path induced by the driver's rotating frame between samples.
export function refineSegmentTracks(rig,rows,times){
  if(!rig.segmentDrivers||times.length<2)return
  const root={position:new Vector3(),rotation:new Quaternion()},actors=[],frames=new Map()
  for(const [i,j] of Object.entries(rig.segmentDrivers)){
    if(rig.stretches?.has(j))continue
    if(!frames.has(j)){
      const pivot=motionEntry(root,root,rows,j)
      frames.set(j,pivot)
      actors.push(pivot)
    }
    actors.push(motionEntry(root,frames.get(j),rows,i))
  }
  // Sparse keys can cover an entire limb turn in one interval.
  return refineTracks(actors,times,256)
}

export function refineFacialTracks(rig,rows,times){
  if(!rig.motionField||times.length<2)return
  const {parents,fieldOffsets,fieldIds,fieldGains}=rig.motionField
  // Work under each static bridge so that body pose, body scale and
  // imported bind orientation never enter the facial curve.
  const {map,unique,count}=rig,entries=[]
  for(const i of unique){
    const parent=entries[map[parents[i]]-count]
    if(!parent){
      entries.push({root:i,position:new Vector3(),rotation:new Quaternion()})
      continue
    }
    let driver=entries[map[parent.root]-count]
    for(let k=fieldOffsets[i];k<fieldOffsets[i+1];k++){
      const candidate=entries[map[fieldIds[k]]-count]
      if(fieldGains[k]>.5&&candidate?.root===parent.root){driver=candidate;break}
    }
    entries.push({root:parent.root,...motionEntry(parent,driver,rows,map[i])})
  }
  return refineTracks(entries.filter(e=>e.parent),times)
}

function refineTracks(actors,times,maxSteps=32){
  const changes=actors.filter(e=>e.parent!==e.driver)
  if(!changes.length)return
  const inv=new Quaternion(),q=new Quaternion(),p=new Vector3()
  function key(f,slot){
    for(const entry of actors){
      const {parent,driver,position,rotation}=entry
      position.fromArray(entry.p.data,3*f).applyQuaternion(parent.rotation).add(parent.position)
      rotation.fromArray(entry.q.data,4*f).premultiply(parent.rotation).normalize()
      inv.copy(driver.rotation).invert()
      entry[slot].p.subVectors(position,driver.position).applyQuaternion(inv)
      entry[slot].q.multiplyQuaternions(inv,rotation)
    }
  }
  function sample(t){
    for(const {position,rotation,driver,a,b} of actors){
      position.lerpVectors(a.p,b.p,t).applyQuaternion(driver.rotation).add(driver.position)
      rotation.slerpQuaternions(a.q,b.q,t).premultiply(driver.rotation)
    }
    for(const {position,rotation,parent,local} of changes){
      inv.copy(parent.rotation).invert()
      local.p.subVectors(position,parent.position).applyQuaternion(inv)
      local.q.multiplyQuaternions(inv,rotation).normalize()
    }
  }
  // Estimate midpoint error against glTF linear and spherical interpolation.
  // Halving a smooth interval reduces its chord error by approximately 4x.
  const extras=new Map()
  function refine(row,current,error){
    if(error<=1)return
    let steps=2
    while(steps<maxSteps&&steps*steps<error)steps*=2
    batch.push({row,current,error,steps})
  }
  // Put an upper bound on extra storage for long, rapidly changing clips.
  // Coarsen the smallest deviations first. The exact authored keys stay.
  const budget=Math.ceil(1500000/(times.length-1)),batch=[]
  key(0,'a')
  for(let f=1;f<times.length;f++){
    key(f,'b')
    sample(.5)
    batch.length=0
    for(const entry of changes){
      const {local}=entry
      p.fromArray(entry.p.data,3*(f-1)).lerp(entry.position.fromArray(entry.p.data,3*f),.5)
      q.fromArray(entry.q.data,4*(f-1)).normalize().slerp(entry.rotation.fromArray(entry.q.data,4*f).normalize(),.5)
      // 0.00015 mm translation, or the same arc at a 10 cm lever arm.
      refine(entry.p,local.p,p.distanceTo(local.p)/1.5e-7)
      refine(entry.q,local.q,q.angleTo(local.q)/1.5e-6)
    }
    let total=batch.reduce((s,o)=>s+o.steps-1,0)
    if(total>budget){
      batch.sort((a,b)=>b.error-a.error)
      while(total>budget)for(let k=batch.length-1;k>=0&&total>budget;k--){
        const o=batch[k]
        if(o.steps>1){o.steps/=2;total-=o.steps}
      }
    }
    const n=batch.reduce((s,o)=>Math.max(s,o.steps),1)
    for(let k=1;k<n;k++){
      const time=Math.fround(times[f-1]+(times[f]-times[f-1])*(k/n))
      if(!(time>times[f-1]&&time<times[f]))continue
      if(n!==2)sample(k/n)
      for(const {row,current,steps} of batch)if(k%(n/steps)===0){
        if(!extras.has(row))extras.set(row,[])
        const data=extras.get(row),d=row.d
        if(data.length&&data[data.length-d-1]>=time)continue
        data.push(time)
        if(d===4&&current.dot(q.fromArray(row.data,4*(f-1)))<0)
          data.push(-current.x,-current.y,-current.z,-current.w)
        else current.toArray(data,data.length)
      }
    }
    for(const entry of actors){const a=entry.a;entry.a=entry.b;entry.b=a}
  }
  // Merge the insertions without re-sampling, rounding or shifting any
  // original key. Body, scale and untouched tracks keep the shared clock.
  const refined=new Map()
  for(const [row,extra] of extras){
    const {d,data}=row,m=times.length+extra.length/(d+1)
    const clock=new Float32Array(m),values=new Float32Array(m*d)
    let h=0,k=0
    for(let f=0;f<times.length;f++){
      while(h<extra.length&&extra[h]<times[f]){
        clock[k]=extra[h++]
        for(let a=0;a<d;a++)values[k*d+a]=extra[h++]
        k++
      }
      clock[k]=times[f]
      for(let a=0;a<d;a++)values[k*d+a]=data[f*d+a]
      k++
    }
    refined.set(row,{times:clock,values})
  }
  return refined
}
