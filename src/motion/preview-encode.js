import {knitLength} from './preview-layout.js'

function describe({id,mesh}){
  const {geometry:g,renderOrder,castShadow}=mesh
  const attributes={}
  for(const [name,a] of Object.entries(g.attributes)){
    if(name==='position'||name==='normal'||name==='waleStrain'||name==='knitMagnitude')continue
    attributes[name]={array:a.array,itemSize:a.itemSize}
  }
  const waleIndices=g.userData?.waleIndices
  if(!!waleIndices!==!!g.attributes.waleStrain||!!waleIndices!==!!g.attributes.knitMagnitude)
    throw Error('Incomplete knit preview layout')
  // Preserve the actual material slots carrying a blended cloth dye.
  // A single continuous sheet can cross several garment regions.
  const dyed=attributes.color?mesh.material.filter(m=>m.vertexColors&&m.color.getHex()===0xffffff).map(m=>m.name):undefined
  const tearIds=mesh.knitShell?.tearRuns?.filter(r=>r.pattern).map(r=>r.id)
  return {id,renderOrder,castShadow,attributes,dyed,index:g.index.array,groups:g.groups,waleIndices,
    ...(mesh.userData?.preSettled?{preSettled:true}:{}),
    ...(tearIds?.length?{tearIds}:{}),
    regions:mesh.material.map(m=>m.name),count:g.attributes.position.count}
}

// The standing capture samples every source key. Keep only contacting
// vertices so paused skin highlights follow the same pad as live editing
// without copying a full-body pressure texture into every cache record.
function captureFeet(frame){
  const pressure=frame.footPressure
  let count=0
  for(let i=0;i<pressure.length;i++)if(pressure[i])count++
  const contact=new Float32Array(2*count)
  for(let i=0,j=0;i<pressure.length;i++)if(pressure[i]){
    contact[j++]=i
    contact[j++]=pressure[i]
  }
  return {contact,digits:frame.digits}
}

// The short standing loop fits in memory at full precision. Copy only
// changing channels. Everything else is shared for a given mesh layout.
export function encodePreview(){
  let patch,layout,sources,width
  function changed({mesh,id},i){
    const {geometry:g}=mesh,s=sources[i]
    return s.geometry!==g||id!==layout.meshes[i].id||s.index!==g.index||s.version!==g.index.version||
      s.waleIndices!==g.userData?.waleIndices
  }
  return (frame,meshes,motion)=>{
    const {head,refinement:r}=frame
    if(!layout||patch!==r||sources.length!==meshes.length||meshes.some(changed)){
      patch=r
      sources=meshes.map(({mesh:{geometry:g}})=>({
        geometry:g,index:g.index,version:g.index.version,waleIndices:g.userData?.waleIndices
      }))
      layout=structuredClone({mask:r?.mask,weights:r?.weights.slice(0,r.base),meshes:meshes.map(describe)})
      width=knitLength(layout)
    }
    const positions=[(r??frame).positions,head.anchor,head.teeth,head.eyeLeft,head.eyeRight,head.lashes]
    const strain=[],knit=width?new Float32Array(width):undefined
    let offset=0
    for(let i=0;i<sources.length;i++){
      const a=sources[i].geometry.attributes
      positions.push(a.position.array)
      strain.push(a.strain?.array.slice())
      const {waleIndices,count}=layout.meshes[i]
      if(waleIndices){
        knit.set(a.knitMagnitude.array,offset)
        offset+=count
        for(const id of waleIndices)knit[offset++]=a.waleStrain.array[id]
      }
    }
    // Skin positions are baked. Only keep the matching inspector values,
    // never the live integrator or a dependency on playback order.
    const calfMotion=frame.calfMotion?.map(({drive,fullness,glide})=>({drive,fullness,glide}))
    return {layout,...(frame.footsie?{feet:captureFeet(frame)}:{}),positions:positions.map(a=>a.slice()),strain,knit,motion,pupil:frame.pupil,calfMotion,
      joints:frame.joints.slice(),rotations:frame.rotations.slice(),raw:head.raw.slice(),loads:frame.dynamics.loads.slice()}
  }
}
