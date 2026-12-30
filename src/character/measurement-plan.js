// The public IDs stay fixed across old projects. A shared left/right input
// needs only one representative in a symmetric solve.
export function measurementPlan(contours){
  const stage=(ids,...parts)=>[ids.map(id=>contours[id].name),parts]
  return [
    stage([0,27,28,29],'global'),
    stage([4,5,6,7,8],'pelvis','spine_03','joint_pelvis','joint_spine_03','gluteus','groin','joint_calf_l','joint_thigh_l'),
    stage([1,2,3,14,20,21,23],'spine_04','shoulders','joint_shoulders'),
    stage([15,16,17,18,19,25],'elbow_l','bicep_l','forearm_l','wrist_l','joint_upperarm_l','joint_lowerarm_l'),
    stage([11,12,13],'thigh_l','knee_l','calf_l'),
    stage([9,10,24],'neck_01'),
    stage([26],'hand_l','joint_hand_l')
  ]
}

// The floor, bust pivots, imported pins and ray walks use discrete vertices.
// The tape itself can sit just inside the supporting triangle. Resolve the
// two together so they always follow the same fitted mesh after migration.
export function measurementContours({contours,measurementFit},{triangles:t}){
  if(measurementFit===undefined)return contours
  if(measurementFit!==1||!Array.isArray(contours)||!t?.length||t.length%3)
    throw Error('Invalid measurement fit')
  return contours.map(({stations,...c})=>{
    if(c.vertex!==undefined||c.anchors!==undefined)throw Error('Conflicting measurement fit')
    if(c.type==='Semantic'){
      if(stations!==undefined)throw Error('Unexpected semantic stations')
      return c
    }
    if(!Array.isArray(stations)||stations.length<2||stations.length>t.length)
      throw Error('Invalid tape stations')
    const anchors=stations.map(row=>tapeAnchor(t,row))
    return {...c,anchors,vertex:anchors.map(p=>p[0])}
  })
}

function tapeAnchor(t,row){
  if(!Array.isArray(row)||row.length!==3)throw Error('Invalid tape support')
  const [edge,u,v]=row
  if(!Number.isInteger(edge)||edge<0||edge>=t.length||!Number.isFinite(u)||
     !Number.isFinite(v)||u<0||v<0||u+v>2**-16)throw Error('Invalid tape anchor')
  const a=t[edge],b=t[edge%3===2?edge-2:edge+1],d=t[edge%3===0?edge+2:edge-1]
  if(a===b||a===d||b===d)throw Error('Degenerate tape anchor')
  return [a,b,d,1-(u+v),u,v]
}

export function measurementKeypoints(scan,shape,{triangles}){
  const rows=shape.landmarkFit,points=scan?.customKeypoints
  if(rows===undefined)return points?.map(({label:name,index})=>({name,index}))
  if(shape.measurementFit!==1||!Array.isArray(rows)||rows.length!==points?.length)
    throw Error('Invalid landmark fit')
  return points.map(({label:name,index},i)=>{
    const anchor=tapeAnchor(triangles,rows[i])
    if(anchor[0]!==index)throw Error('Landmark support moved away from its pin')
    return {name,index,anchor}
  })
}
