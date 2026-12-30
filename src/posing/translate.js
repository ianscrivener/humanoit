import {controlFrame} from '../character/body-tree.js'
import {Quaternion,Vector3} from 'three'

// Hand-placed offsets are metres in the parent's rotating frame. Apply after
// automatic grounding and foot locks so those solvers can't undo a move.
// Translation is additive in linear skinning, including for nested edits.
export function translatePose(data,pose,moves,scale=1){
  const {jointNames}=data
  const {positions,joints,rotations,skin,skinMatrices}=pose
  const delta=new Float64Array(joints.length),q=new Quaternion(),v=new Vector3()
  for(let i=0;i<jointNames.length;i++){
    const parent=controlFrame(data,i),offset=moves[jointNames[i]]
    v.set(0,0,0)
    if(offset){
      v.fromArray(offset).multiplyScalar(1/scale)
      if(parent>=0&&parent!==i)v.applyQuaternion(q.fromArray(rotations,parent*4).normalize())
    }
    for(let axis=0;axis<3;axis++){
      const k=i*3+axis
      const d=v.getComponent(axis)+(parent<0?0:delta[parent*3+axis])
      delta[k]=d
      joints[k]+=d
      if(skinMatrices)skinMatrices[12*i+axis*4+3]+=d
    }
  }
  const {offsets,jointIds,weights}=skin
  for(let i=0,k=0;k<positions.length;i++,k+=3){
    let x=0,y=0,z=0
    const end=offsets?offsets[i+1]:8*i+8
    for(let n=offsets?offsets[i]:8*i;n<end;n++){
      const w=weights[n],j=3*jointIds[n]
      if(!offsets&&w<=1e-5)break
      x+=delta[j]*w;y+=delta[j+1]*w;z+=delta[j+2]*w
    }
    positions[k]+=x;positions[k+1]+=y;positions[k+2]+=z
  }
}
