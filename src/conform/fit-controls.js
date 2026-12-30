// Pose channel order is part of a saved fit. The offline scan planner needs
// only these names and axes, without loading a pose operator or its tables.
export function controls(b){
  const names=[...b.rawNames,...Array.from({length:15},(_,i)=>'global_'+i),
    ...[...'xyz'].map(k=>'pose_rigid_root.t'+k)]
  const axes=[]
  function add(name,order){
    const j=b.jointNames.indexOf(name)
    for(const axis of order){
      const k='xyz'.indexOf(axis)
      axes.push({j,k,id:names.length})
      names.push((j===1?'pose_rigid_':'pose_driver_')+name+'.r'+axis)
    }
  }
  add('pelvis','yzx')
  for(const name of b.jointNames){
    if(/^(spine_0[1-5]|neck_0[12]|head|(clavicle|upperarm|lowerarm|hand|foot|thigh|calf|ball|thumb_01|\w+_metacarpal)_[lr])$/.test(name))add(name,'xyz')
    else if(/^(index|pinky|thumb|middle|ring)_0[1-3]_[lr]$/.test(name))add(name,'z')
  }
  if(names.length!==580)throw Error('This body has a different pose driver layout.')
  return {axes,names}
}
