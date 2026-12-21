// Attach exported facial strands to the animated, UV-split body. This module
// travels in the assembly and needs only Three.js. Install enableFullSkin
// before attaching a multi-weight asset. Call update() after mixer.update().
import {Matrix4,Vector3,DynamicDrawUsage} from 'three'

const installed=new WeakSet()
function skinReader(mesh){
  const a=mesh.geometry.attributes
  if(a.weights_1&&!Object.hasOwn(mesh,'applyBoneTransform'))
    throw Error('Call enableFullSkin(scene) before attaching multi-weight facial hair.')
  const sets=[[a.skinIndex,a.skinWeight]]
  for(let i=1;a['weights_'+i];i++)sets.push([a['joints_'+i],a['weights_'+i]])
  const {bones,boneInverses}=mesh.skeleton
  const palette=bones.map(()=>new Matrix4()),valid=new Uint8Array(bones.length)
  const result=new Matrix4()
  return {
    reset(){valid.fill(0)},
    at(v){
      const e=result.elements
      e.fill(0)
      for(const [ids,weights] of sets)for(let i=0;i<4;i++){
        const w=weights.getComponent(v,i)
        if(!w)continue
        const j=ids.getComponent(v,i)
        if(!valid[j]){
          palette[j].multiplyMatrices(bones[j].matrixWorld,boneInverses[j])
          valid[j]=1
        }
        const b=palette[j].elements
        for(let k=0;k<16;k++)e[k]+=w*b[k]
      }
      // Three.js uses the weighted xyz, without dividing by the weight sum.
      e[15]=1
      return result.premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix)
    }
  }
}

function layer(mesh,host,manifest){
  const info=mesh.userData.faceHair,geometry=mesh.geometry,base=geometry.attributes.position
  const src=info.bindings?info:manifest?.layers.find(x=>x.layer===info.layer)
  const card=info.representation==='cards'
  const count=card?info.columns.length:info.ribbons??info.count
  const stride=card?1:info.stride??base.count/count
  const ring=card?1:info.ringSize??stride/src?.pointsPerCurve
  if(!card&&(!src||info.count!==src.bindings.length||count*stride!==base.count||
    !Number.isInteger(stride)||!Number.isInteger(ring)||ring<1||ring>stride))
    throw Error('Facial hair and binding counts disagree for '+mesh.name+'.')
  if(installed.has(mesh))throw Error('Facial hair is already attached.')
  const skin=skinReader(mesh),original=mesh.frustumCulled
  const position=base.clone().setUsage(DynamicDrawUsage)
  const point=new Vector3(),offset=point.clone(),delta=point.clone()
  const table=Array.from({length:count},(_,i)=>{
    const row=card?info.columns[i]:src.bindings[info.curveIndices?.[i]??i]
    if(!row||row.indices.length!==3||row.weights.length!==3||
      row.indices.some(v=>!Number.isInteger(v)||v<0||v>=host.geometry.attributes.position.count)||
      row.weights.some(w=>!Number.isFinite(w))||Math.abs(row.weights[0]+row.weights[1]+row.weights[2]-1)>1e-5)
      throw Error('Invalid facial attachment for '+mesh.name+'.')
    const rest=new Vector3()
    for(let k=0;k<3;k++)rest.addScaledVector(point.fromBufferAttribute(host.geometry.attributes.position,row.indices[k]),row.weights[k])
    let first=i*stride
    if(card){
      first=row.vertices[0]
      let min=Infinity
      for(const v of row.vertices){
        const d=point.fromBufferAttribute(base,v).distanceToSquared(rest)
        if(d<min){first=v;min=d}
      }
    }
    const lift=new Vector3()
    for(let j=0;j<ring;j++)lift.addScaledVector(point.fromBufferAttribute(base,first+j),1/ring)
    lift.sub(rest)
    return {row,first,lift}
  })
  const relative=new Matrix4(),active=[],morphs=geometry.morphAttributes.position??[]
  const move=v=>position.setXYZ(v,base.getX(v)+delta.x,base.getY(v)+delta.y,base.getZ(v)+delta.z)
  return {
    count,
    install(){
      installed.add(mesh)
      geometry.setAttribute('position',position)
      mesh.frustumCulled=false
    },
    update(vertex){
      relative.copy(mesh.matrixWorld).invert().multiply(host.matrixWorld)
      active.length=0
      for(let i=0;i<morphs.length;i++)if(mesh.morphTargetInfluences[i])active.push(i)
      skin.reset()
      for(const {row:{indices,weights,vertices},first,lift} of table){
        const transform=skin.at(first)
        delta.setScalar(0)
        for(let k=0;k<3;k++)delta.addScaledVector(vertex(indices[k]),weights[k])
        delta.applyMatrix4(relative)
        // Preserve the authored root stand-off under nonuniform joint scale.
        if(lift.lengthSq())delta.addScaledVector(offset.copy(lift).transformDirection(transform),lift.length())
        if(Math.abs(transform.determinant())<1e-10)throw Error('Singular facial skin transform.')
        delta.applyMatrix4(transform.invert())
        // A standard glTF morph is a relative displacement in bind space.
        // Account for all active shapes, including baked motion corrections.
        for(let j=0;j<ring;j++){
          delta.addScaledVector(point.fromBufferAttribute(base,first+j),-1/ring)
          for(const i of active)delta.addScaledVector(point.fromBufferAttribute(morphs[i],first+j),-mesh.morphTargetInfluences[i]/ring)
        }
        if(card)for(const v of vertices)move(v)
        else for(let v=first;v<first+stride;v++)move(v)
      }
      position.needsUpdate=true
    },
    dispose(){
      installed.delete(mesh)
      geometry.setAttribute('position',base)
      mesh.frustumCulled=original
    }
  }
}

export function attachFaceHair(scene,bindings){
  let host
  const meshes=[]
  scene.traverse(o=>{
    if(!o.isSkinnedMesh)return
    if(o.name==='Fitted_body'||o.name==='Fitted body')host=o
    else if(o.userData.faceHair?.layer)meshes.push(o)
  })
  if(!host)throw Error('The fitted body was not found.')
  if(host.geometry.attributes.weights_1&&!Object.hasOwn(host,'applyBoneTransform'))
    throw Error('Call enableFullSkin(scene) before attaching multi-weight facial hair.')
  const layers=meshes.map(mesh=>layer(mesh,host,bindings))
  const cache=[],valid=new Uint8Array(host.geometry.attributes.position.count)
  function vertex(i){
    if(!valid[i]){
      host.getVertexPosition(i,cache[i]??=new Vector3())
      valid[i]=1
    }
    return cache[i]
  }
  for(const layer of layers)layer.install()
  let live=true
  return {
    roots:layers.reduce((n,layer)=>n+layer.count,0),
    update(){
      if(!live)return
      scene.updateMatrixWorld(true)
      valid.fill(0)
      for(const layer of layers)layer.update(vertex)
    },
    dispose(){
      if(!live)return
      live=false
      for(const layer of layers)layer.dispose()
    }
  }
}
