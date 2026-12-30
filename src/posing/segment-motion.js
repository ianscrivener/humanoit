import {Matrix4,Quaternion} from 'three'

// Keep each local swing and twist response for the sibling helpers that
// use it. All frames are segment-relative, independent of the world pose.
export function segmentMotion(drivers){
  const frames=[],channel=new Quaternion()
  for(const i of new Set(Object.values(drivers))){
    frames[i]={matrix:new Matrix4(),rotation:new Quaternion(),scaled:false}
  }
  return function compose(i,matrix,t,r,s,pose){
    const driver=drivers[i],local=pose?.localTRS
    if(frames[i]){
      const frame=frames[i]
      frame.matrix.copy(matrix);frame.rotation.copy(r)
      frame.scaled=s.x!==1||s.y!==1||s.z!==1
    }
    const frame=frames[driver]
    let rotation=r
    if(frame){
      // A scaled pivot can introduce shear. Even uniform scale cannot be
      // folded into the leaf if both scale curves vary between keys.
      matrix.premultiply(frame.matrix)
      if(local&&frame.scaled){
        (pose.localStretch??={})[i]=driver
        rotation=channel.copy(r)
      }else if(local)t.setFromMatrixPosition(matrix)
      r.premultiply(frame.rotation)
    }
    if(local){
      t.toArray(local,10*i);rotation.toArray(local,10*i+3);s.toArray(local,10*i+7)
    }
  }
}
