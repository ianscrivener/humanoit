// The welded surface and the local face template use different
// reference frames. Match expression displacement at the weighted center of
// each bone, without moving any bind joint or changing the DNA.
import {Vector3,Matrix3,Matrix4} from 'three'
import {HEAD} from '../head/archive.js'

export function fitDisplacements(bones,map,unique,count,space,face,m,skeleton){
  const world=bones.map(b=>b.matrixWorld.clone())
  const ref=world.map(()=>new Vector3()),src=world.map(()=>new Vector3())
  const dw=new Float64Array(world.length),extra=dw.slice()
  const ps=new Vector3(),pt=new Vector3()
  const project=new Matrix3().setFromMatrix4(space.root.clone().multiply(space.model.clone().invert()))
  const parent=Int32Array.from({length:map.length},(_,i)=>map[face.parents[i]])
  for(let i=0;i<face.skinOffsets.length-1;i++){
    const skin=i<HEAD
    if(skin){
      ps.fromArray(face.head,3*i).applyMatrix4(space.frame)
      pt.fromArray(m.positions,3*i)
    }
    for(let j=face.skinOffsets[i];j<face.skinOffsets[i+1];j++){
      const id=map[face.skinIds[j]]
      if(id<count)continue
      const w=face.skinWeights[j]
      if(!skin){extra[id]+=w;continue}
      const mix=w*face.mask[i]
      src[id].addScaledVector(ps,mix);ref[id].addScaledVector(pt,mix)
      dw[id]+=mix
    }
  }
  // Handles without skin support follow their nearest supported driver.
  // A physical parent can belong to a different moving patch of skin.
  const support=parent.slice()
  if(face.fieldOffsets)for(const i of unique){
    support[i]=-1
    for(let j=face.fieldOffsets[i];j<face.fieldOffsets[i+1];j++){
      const id=map[face.fieldIds[j]]
      if(face.fieldGains[j]>.5&&id<map[i]&&(dw[id]||extra[id])){support[i]=id;break}
    }
  }
  const correction=world.map(()=>new Vector3())
  for(let i=count;i<bones.length;i++)if(dw[i]>0){
    src[i].divideScalar(dw[i])
    ref[i].divideScalar(dw[i])
  }
  const relative=new Matrix4(),tmp=new Matrix3(),v=new Vector3(),d=new Vector3()
  return function correct(raw,transfer){
    for(const i of unique){
      const k=map[i],p=parent[i],bone=bones[k]
      world[k].compose(bone.position,bone.quaternion,bone.scale).premultiply(world[p])
      const delta=correction[k]
      if(dw[k]>0){
        relative.multiplyMatrices(world[k],skeleton.boneInverses[k])
        v.copy(src[k]).applyMatrix4(relative).sub(src[k]).applyMatrix3(project)
        d.copy(ref[k]).applyMatrix4(relative).sub(ref[k])
        delta.subVectors(v,d).multiplyScalar(dw[k]/(dw[k]+extra[k]))
      }else if(extra[k]||support[i]<0)delta.setScalar(0)
      else delta.copy(correction[support[i]])
    }
    transfer?.(raw,world,correction)
    for(const i of unique){
      const k=map[i],p=parent[i],bone=bones[k],delta=correction[k]
      // Parent translation is already inherited. Only the differential is
      // converted to local space. World orientations and scales are intact.
      d.subVectors(delta,correction[p])
      if(d.lengthSq()>1e-24)bone.position.add(d.applyMatrix3(tmp.setFromMatrix4(world[p]).invert()))
    }
  }
}
