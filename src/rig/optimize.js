import * as T from 'three'
import {MeshoptSimplifier} from 'meshoptimizer/meshopt_simplifier.module.js'

function remapAttribute(attr,remap,unique){
  const itemSize=attr.itemSize
  const src=attr.array
  const dst=new src.constructor(unique*itemSize)
  for(let old=0;old<remap.length;old++){
    const next=remap[old]
    if(next>=unique)continue
    const from=old*itemSize,to=next*itemSize
    for(let k=0;k<itemSize;k++)dst[to+k]=src[from+k]
  }
  const result=new T.BufferAttribute(dst,itemSize,attr.normalized)
  result.name=attr.name
  return result
}

// The neutral shape alone cannot tell meshoptimizer which vertices move
// during a blink. Uniform translations survive any vertex selection.
function expressionLocks(targets,count){
  let locks
  for(const {array,itemSize} of targets){
    if(array.every((value,i)=>value===array[i%itemSize]))continue
    locks??=new Uint8Array(count)
    for(let i=0;i<array.length;i++)if(array[i])locks[Math.floor(i/itemSize)]=1
  }
  return locks
}

// Simplify an indexed mesh for real-time game budgets while preserving
// skinning weights, UVs, normals, morph targets and border seams.
export async function simplifyGeometry(geometry,{ratio=0.5,error=0.01,lockBorder=true}={}){
  if(!(ratio>0&&ratio<=1)||!(error>=0&&Number.isFinite(error)))
    throw Error('Choose a simplification ratio in (0, 1] and a finite error bound.')
  const index=geometry.getIndex(),position=geometry.getAttribute('position')
  const targets=Object.values(geometry.morphAttributes).flat()
  const group=geometry.groups[0]
  if(ratio===1||!index||!position||index.count<9||geometry.groups.length>1||
    (group&&(group.start!==0||group.count!==index.count))||
    (targets.length&&!geometry.morphTargetsRelative)||
    [...Object.values(geometry.attributes),...targets].some(attr=>attr.isInterleavedBufferAttribute)){
    const triangles=index?index.count/3:0
    return {simplified:false,trianglesBefore:triangles,trianglesAfter:triangles,
      verticesBefore:position?.count||0,verticesAfter:position?.count||0,error:0}
  }
  await MeshoptSimplifier.ready
  const trianglesBefore=index.count/3,verticesBefore=position.count
  const target=Math.max(3,Math.floor((index.count*ratio)/3)*3)
  const indices=index.array instanceof Uint32Array?index.array:new Uint32Array(index.array)
  const positions=position.array instanceof Float32Array?position.array:new Float32Array(position.array)
  const flags=lockBorder?['LockBorder']:[]
  const locks=expressionLocks(targets,verticesBefore)
  const [simplified,resultError]=locks?
    MeshoptSimplifier.simplifyWithAttributes(indices,positions,3,new Float32Array(0),0,[],locks,target,error,flags):
    MeshoptSimplifier.simplify(indices,positions,3,target,error,flags)
  if(simplified.length<3||simplified.length>=index.count){
    return {simplified:false,trianglesBefore,trianglesAfter:trianglesBefore,
      verticesBefore,verticesAfter:verticesBefore,error:resultError}
  }
  const [remap,unique]=MeshoptSimplifier.compactMesh(simplified)
  const compactIndex=unique<=65535?new Uint16Array(simplified):simplified
  for(const [name,attr] of Object.entries(geometry.attributes))
    geometry.setAttribute(name,remapAttribute(attr,remap,unique))
  for(const [name,targets] of Object.entries(geometry.morphAttributes)){
    geometry.morphAttributes[name]=targets.map(attr=>remapAttribute(attr,remap,unique))
  }
  geometry.setIndex(new T.BufferAttribute(compactIndex,1))
  if(geometry.groups.length===1)geometry.groups[0].count=compactIndex.length
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return {simplified:true,trianglesBefore,trianglesAfter:compactIndex.length/3,
    verticesBefore,verticesAfter:unique,error:resultError}
}

export async function optimizeGameScene(out,options={}){
  const seen=new Set()
  const stats={meshes:0,trianglesBefore:0,trianglesAfter:0,verticesBefore:0,verticesAfter:0}
  const geometries=[],ribbons=new Set()
  out.traverse(obj=>{
    if(!obj.isMesh||!obj.geometry||seen.has(obj.geometry))return
    seen.add(obj.geometry)
    // Fiber expression targets are emitted from ordered pairs at write
    // time. Arbitrary triangle collapse would invalidate that attachment.
    if(obj.userData.faceHair)ribbons.add(obj.geometry)
    geometries.push(obj.geometry)
  })
  for(const geometry of geometries){
    const result=await simplifyGeometry(geometry,ribbons.has(geometry)?{...options,ratio:1}:options)
    if(result.simplified)stats.meshes++
    stats.trianglesBefore+=result.trianglesBefore
    stats.trianglesAfter+=result.trianglesAfter
    stats.verticesBefore+=result.verticesBefore
    stats.verticesAfter+=result.verticesAfter
  }
  if(out.userData?.ultrahuman)out.userData.ultrahuman.lod={
    ratio:options.ratio??0.5,trianglesBefore:stats.trianglesBefore,trianglesAfter:stats.trianglesAfter
  }
  return stats
}
