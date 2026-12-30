import {AnimationClip,Object3D,Quaternion,Vector3,QuaternionKeyframeTrack,VectorKeyframeTrack} from 'three'
import {refineFacialTracks,refineSegmentTracks} from './face-tracks.js'

function clearStretch(node){
  node.position.setScalar(0);node.quaternion.identity();node.scale.setScalar(1)
}

// Keep a separate non-joint transform when the user scales a control. This
// preserves shear and interpolation without adding any skin palette entries.
function stretchAxis(assembly,bone,driver){
  const stretches=assembly.stretches??=new Map()
  const frame=assembly.bones[driver]
  if(!stretches.has(driver)){
    const axis=new Object3D()
    frame.parent.add(axis)
    stretches.set(driver,axis)
  }
  const axis=stretches.get(driver)
  if(bone.parent!==axis)axis.add(bone)
  axis.position.copy(frame.position)
  axis.quaternion.copy(frame.quaternion)
  axis.scale.copy(frame.scale)
}

// Convert the preview's global body matrices back to the local bone channels
// expected by glTF. Helpers and animated scales are part of the pose.
export function setBodyPose(assembly,b,m){
  const q=new Quaternion(),p=new Vector3()
  assembly.segmentDrivers=b.segmentDrivers
  assembly.stretches?.forEach(clearStretch)
  for(let i=0;i<assembly.count;i++){
    const bone=assembly.bones[i],parent=b.parents[i]
    if(m.localTRS){
      bone.position.fromArray(m.localTRS,i*10)
      bone.quaternion.fromArray(m.localTRS,i*10+3).normalize()
      bone.scale.fromArray(m.localTRS,i*10+7)
      if(m.localStretch?.[i]!==undefined)stretchAxis(assembly,bone,m.localStretch[i])
      continue
    }
    const sp=parent<0?1:m.scales?.[parent]||1
    bone.position.fromArray(m.joints,i*3)
    bone.quaternion.fromArray(m.rotations,i*4).normalize()
    if(parent>=0){
      q.fromArray(m.rotations,parent*4).normalize().invert()
      bone.position.sub(p.fromArray(m.joints,3*parent)).applyQuaternion(q).divideScalar(sp)
      bone.quaternion.premultiply(q)
    }
    bone.scale.setScalar((m.scales?.[i]||1)/sp)
  }
}

// A clip may first stretch a helper halfway through. Use the same factor
// for the entire track so interpolation does not jump coordinate frames.
function stretchTracks(rig,rows,samples,n){
  const inv=new Quaternion(),q=new Quaternion(),p=new Vector3(),v=new Vector3()
  for(const [driver,active] of samples){
    const axis=rig.stretches.get(driver),offset=3*driver
    const [t,r,s]=rows.slice(offset,offset+3)
    for(const row of [t,r,s])rows.push({...row,name:axis.uuid+'.'+row.key,variable:true})
    for(const [id,frame] of Object.entries(rig.segmentDrivers)){
      if(frame!==driver)continue
      const [position,rotation]=rows.slice(3*id,3*id+2)
      position.variable=rotation.variable=true
      for(let i=0;i<n;i++){
        if(active[i])continue
        inv.fromArray(r.data,4*i).normalize().invert()
        p.fromArray(position.data,3*i).sub(v.fromArray(t.data,3*i)).applyQuaternion(inv)
        p.toArray(position.data,3*i)
        q.fromArray(rotation.data,4*i).premultiply(inv).normalize().toArray(rotation.data,4*i)
      }
    }
  }
}

export function trackTable(rig,n){
  const rows=[],samples=new Map()
  for(const [id,bone] of rig.bones.entries()){
    for(const key of ['position','quaternion','scale']){
      const prop=bone[key],d=key==='quaternion'?4:3
      rows.push({prop,key,d,name:bone.uuid+'.'+key,first:rig.bind[id][key].toArray(),data:new Float32Array(n*d),variable:false})
    }
  }
  function record(frame){
    rig.stretches?.forEach(({scale},i)=>{
      if(scale.x===1&&scale.y===1&&scale.z===1)return
      if(!samples.has(i))samples.set(i,new Uint8Array(n))
      samples.get(i)[frame]=1
    })
    for(const row of rows){
      const {prop,d,data,first}=row,k=frame*d
      prop.toArray(data,k)
      if(d===4){
        const dot=frame?data[k]*data[k-4]+data[k+1]*data[k-3]+data[k+2]*data[k-2]+data[k+3]*data[k-1]:
          data[0]*first[0]+data[1]*first[1]+data[2]*first[2]+data[3]*first[3]
        if(dot<0)for(let i=k;i<k+4;i++)data[i]*=-1
      }
      if(!row.variable)for(let i=0;i<d;i++)if(Math.abs(data[k+i]-first[i])>1e-7){row.variable=true;break}
    }
  }
  function complete(name,times){
    if(samples.size)stretchTracks(rig,rows,samples,n)
    const tracks=[],curves=refineFacialTracks(rig,rows,times),segments=refineSegmentTracks(rig,rows,times)
    for(const row of rows){
      const curve=curves?.get(row)??segments?.get(row)
      if(!row.variable&&!curve)continue
      const Track=row.d===4?QuaternionKeyframeTrack:VectorKeyframeTrack
      tracks.push(new Track(row.name,curve?.times??times,curve?.values??row.data))
    }
    if(!tracks.length)throw Error('The selected range has no motion. Choose a different clip or time.')
    return new AnimationClip(name,times.at(-1),tracks).optimize()
  }
  return {record,complete}
}
export function resetAssembly(rig){
  rig.stretches?.forEach(clearStretch)
  for(const [i,b] of rig.bones.entries()){
    const a=rig.bind[i]
    b.position.copy(a.position);b.quaternion.copy(a.quaternion);b.scale.copy(a.scale)
  }
  rig.root.updateMatrixWorld(true)
}
