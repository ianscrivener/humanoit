import {EYE} from './archive.js'

// The private conversion record stores only the change of rest shape.
// Keep coordinates of a legacy custom sculpt relative to that rest, with
// no projection, smoothing or vertex reordering applied to the user's edit.
export function shiftEye(points,delta){
  if(points?.length!==3*EYE||delta?.length!==points.length)throw Error('Invalid eye attachment')
  const out=Float32Array.from(points,(x,i)=>x+delta[i])
  if(!out.every(Number.isFinite))throw Error('Invalid eye coordinates')
  return out
}

export async function migrateEye(slot,points){
  if(slot!=='eyeLeft'&&slot!=='eyeRight')throw Error('Invalid eye side')
  const {converted}=await import('../character/compatibility.js')
  const offsets=await converted('eye-edits')
  return shiftEye(points,offsets[slot])
}

// Old DNA has both absolute eyes and lash guides. HFIT only has eyes.
// New HFIT snapshots already use the fitted globe coordinates.
export async function migrateFaceParts(rig,snapshot,version=1){
  const out={...snapshot}
  if(version<2&&rig.migrateDental)out.teeth=await rig.migrateDental(snapshot.teeth)
  if(version<3&&rig.migrateEye){
    for(const slot of ['eyeLeft','eyeRight'])out[slot]=await rig.migrateEye(slot,snapshot[slot])
  }
  if(snapshot.eyelashes&&rig.migrateLashes)out.eyelashes=rig.migrateLashes(snapshot.eyelashes)
  return out
}
