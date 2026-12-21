// Optional Three.js adapter for sampled animation GLBs.
// const pose = bindPoseGrid(gltf.scene)
// pose(0.5, 0.8) // first and second expression strengths in export order
// pose(0, 0)     // release only these expressions and their sample targets

const unit=x=>Number.isFinite(x)?Math.max(0,Math.min(1,x)):0
const basis=(x,knot)=>Math.max(0,1-2*Math.abs(x-knot))

// Each complete pose is a delta from neutral, including dental, ocular
// and hair transforms. The missing (0,0) weight belongs to the bind pose.
export function gridWeights(grid,x,y=0){
  x=unit(x)
  y=grid.inputs.length===2?unit(y):0
  const weights={}
  for(const {name,u,v} of grid.targets)weights[name]=basis(x,u)*basis(y,v)
  return weights
}

export function bindPoseGrid(scene){
  let grid
  scene.traverse(node=>{grid??=node.userData?.ultrahuman?.poseGrid})
  if(grid?.version!==1)throw Error('This scene has no supported expression samples.')
  const meshes=[]
  scene.traverse(node=>{
    const dict=node.morphTargetDictionary
    if(!node.morphTargetInfluences||!dict)return
    if(grid.targets.every(t=>Object.hasOwn(dict,t.name)))meshes.push(node)
  })
  if(!meshes.length)throw Error('No mesh contains the sampled expressions.')
  return (x,y)=>{
    const weights=gridWeights(grid,x,y)
    for(const {morphTargetDictionary:dict,morphTargetInfluences:values} of meshes){
      for(const {name} of grid.targets)values[dict[name]]=weights[name]
    }
  }
}
