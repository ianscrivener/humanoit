// Only older attachments require the private correspondence. Interpolate
// local edits separately from the jaw motion and never map across the bite.
import {Quaternion,Vector3} from 'three'
import {TEETH,HEAD,JOINTS} from './archive.js'

export function remapDental(db,source,map,transforms){
  const {slots,width,ids,weights,correction}=map
  if(source.length!==3*TEETH||width!==6||slots.length!==db.teethMask.filter(Boolean).length||
     ids.length!==slots.length*width||ids.length!==weights.length||correction.length!==3*slots.length)
    throw Error('Invalid dental correspondence')
  const target=new Float32Array(3*TEETH),v=new Vector3(),p=new Vector3()
  const inverse=transforms?.map(m=>m.clone().invert())
  for(const [i,id] of slots.entries()){
    if(!db.teethMask[id])throw Error('Invalid dental destination')
    v.set(0,0,0)
    for(let j=width*i;j<width*(i+1);j++){
      if(!db.teethMask[ids[j]])throw Error('Invalid dental source')
      v.addScaledVector(p.fromArray(source,3*ids[j]),weights[j])
    }
    if(transforms){
      const arch=db.toothUV[2*id+1]>.801?0:1
      v.applyMatrix4(inverse[arch]).add(p.fromArray(correction,3*i)).applyMatrix4(transforms[arch])
    }
    v.toArray(target,3*id)
  }
  if(!target.every(Number.isFinite))throw Error('Invalid dental edit')
  // The conversion retains the original six driver addresses.
  if(!transforms)for(const id of db.dentalPins.flat())p.fromArray(source,3*id).toArray(target,3*id)
  return target
}

// A Creator archive stores unscaled detail in each patch's local axes.
// Only migrate a legacy layout. Current archives store the same evaluated
// positions as the current solver, including any hand-edited dental rows.
export async function migrateArchiveEdits(db,state,entry){
  const offset=HEAD+JOINTS
  const patches=db.patches.filter(p=>p.id==='mouth'||p.id==='nose')
  const rows=patches.map(p=>Array.from(p.ids,(id,i)=>[id-offset,i]).filter(([id])=>db.teethMask[id]))
  if(!rows.some((list,j)=>list.some(([,i])=>entry.patches[patches[j].index].offsets.subarray(3*i,3*i+3).some(Boolean))))return
  const states=entry.patches.map((p,i)=>({...p,quaternion:new Quaternion().fromArray(state.patches[i].quaternion).normalize(),details:[{patch:p,amount:1}]}))
  const predicted=db.regions.geometry(states,1)
  if(rows.every(list=>list.every(([id])=>{
    const i=3*(offset+id)
    return [i,i+1,i+2].every(k=>Math.abs(db.mean[k]+predicted[k]-state.points[k])<.001)
  })))return
  const {converted}=await import('../character/compatibility.js')
  const map=await converted('dental-edits')
  for(const [j,list] of rows.entries()){
    const patch=entry.patches[patches[j].index],old=new Float32Array(3*TEETH)
    for(const [id,i] of list)old.set(patch.offsets.subarray(3*i,3*i+3),3*id)
    const moved=remapDental(db,old,map)
    patch.offsets=patch.offsets.slice()
    for(const [id,i] of list)patch.offsets.set(moved.subarray(3*id,3*id+3),3*i)
  }
}
