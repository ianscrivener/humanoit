import {BufferAttribute,BufferGeometry,DoubleSide,FrontSide,Matrix4,Mesh,MeshStandardMaterial,Quaternion,SkinnedMesh,Vector3} from 'three'
import {fiberState} from '../portrait/fiber-light.js'
import {sampleLashCells} from '../character/lash-surface.js'
import {browVolume,hybridRibbons} from './fiber-hybrid.js'
import {faceRootLookup} from './fiber-roots.js'
import {fiberCorrections} from '../rig/fiber-residual.js'

export function fiberOutput(look){
  if(!look?.faceFidelity)return null
  return ['bake','both','none','hybrid'].includes(look.fiberOutput)?look.fiberOutput:'strands'
}

// The GLB and the editable curves share an attachment on the UV-split body.
// A missing UV can still have a valid welded skin binding. Keep that binding
// and report the missing coordinate instead of sampling the atlas corner.
export function fiberBindings(body){
  const lookup=faceRootLookup(body),split=[]
  body.baseIndex.forEach((id,i)=>{split[id]??=i})
  return ({j,k,l,u,v,id})=>{
    const ref=lookup({j,k,l,u,v})
    const indices=ref?.indices??[split[j/3],split[k/3],split[l/3]]
    if(indices.some(index=>index==null)||!Number.isFinite(u+v)||Math.min(u,v,1-u-v)<-1e-5)
      throw Error('Invalid facial hair attachment. Refit the portrait and try again.')
    return {id,indices,weights:[1-u-v,u,v],uv:ref?[ref.u,ref.v]:null}
  }
}

// Copy the physical ribbon only. Viewport widening, diagnostic overlays,
// shader-only attributes and unused capacity must stay out of glTF and OBJ.
function ribbonGeometry(source,count,segments,subset){
  const stride=2*(segments+1),vertices=count*stride,block=segments*6
  if(!(segments>0)||source.index?.count<count*block||!source.index)throw Error('Invalid facial hair ribbon.')
  const geometry=new BufferGeometry()
  function select(array,size){
    if(!subset)return array.slice(0,count*size)
    const chosen=new array.constructor(subset.length*size)
    subset.forEach((strand,i)=>chosen.set(array.subarray(strand*size,(strand+1)*size),i*size))
    return chosen
  }
  const indices=select(source.index.array,block)
  subset?.forEach((strand,i)=>{
    for(let j=i*block;j<(i+1)*block;j++)indices[j]+=(i-strand)*stride
  })
  geometry.setIndex(new BufferAttribute(indices,1))
  for(const key of ['position','normal','color','uv']){
    const attr=source.attributes[key]
    if(!attr||attr.count<vertices)throw Error('Incomplete facial hair attribute '+key+'.')
    const array=select(attr.array,stride*attr.itemSize)
    if(key==='color')for(let i=0;i<array.length;i++)array[i]=Math.min(1,Math.max(0,array[i]))
    geometry.setAttribute(key,new BufferAttribute(array,attr.itemSize,attr.normalized))
  }
  return geometry
}

function physicalHair(obj,subset,matrix,skinned){
  const {roots,segments,verticesPerStrand,layer}=obj.userData.faceFibers
  if(verticesPerStrand!==2*(segments+1))throw Error('Facial hair binding and ribbon size disagree.')
  fiberState(obj)?.pose?.sync()
  const volume=subset&&layer==='brows'
  const geometry=volume?browVolume(obj,subset):ribbonGeometry(obj.geometry,roots.length,segments,subset)
  if(matrix)geometry.applyMatrix4(matrix)
  const color=geometry.attributes.color
  const transparent=obj.material.opacity<1||color.itemSize===4&&color.array.some((v,i)=>i%4===3&&v<1)
  // Cull the far side of each brow tube to apply its authored alpha once.
  const material=new MeshStandardMaterial({name:obj.name,vertexColors:true,transparent,
    roughness:obj.material.roughness,opacity:obj.material.opacity,side:volume?FrontSide:DoubleSide})
  const mesh=skinned?new SkinnedMesh(geometry,material):new Mesh(geometry,material)
  mesh.name=obj.name
  return mesh
}

// Preview owns the returned mesh, material and geometry. Source is untouched.
export function hybridPreviewMesh(source,look){
  const data=source.userData.faceFibers
  if(!source.visible||!data||fiberOutput(look)!=='hybrid')return null
  if(look.fiberBakeGroup&&look.fiberBakeGroup!=='all'&&look.fiberBakeGroup!==data.layer)return null
  const selected=hybridRibbons(source)
  return selected.length?physicalHair(source,selected):null
}

// Interpolate the *exported* body weights (including the motion fit). Both
// edges and every point of a strand use the same palette. Extra weight sets
// are retained in multi-weight exports, within the body's attribute budget.
export function bindRoots(geometry,skin,bindings,stride){
  const palettes=[[skin.skinIndex,skin.skinWeight]]
  for(let i=1;skin['weights_'+i];i++)palettes.push([skin['joints_'+i],skin['weights_'+i]])
  const n=geometry.attributes.position.count,sets=[]
  let maximum=0
  for(const [r,{indices,weights}] of bindings.entries()){
    const blended=new Map()
    for(let i=0;i<3;i++){
      if(weights[i]<=0)continue
      for(const [joints,values] of palettes){
        for(let k=4*indices[i],end=k+4;k<end;k++){
          const w=values.array[k]*weights[i],bone=joints.array[k]
          if(w>0)blended.set(bone,(blended.get(bone)??0)+w)
        }
      }
    }
    const row=[...blended].sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,palettes.length*4)
    const sum=row.reduce((s,pair)=>s+pair[1],0)
    if(!(sum>0))throw Error('No skin support for a facial hair root.')
    maximum=Math.max(maximum,row.length)
    for(let i=0;i<row.length;i++){
      const set=i>>2
      sets[set]??={ids:new Uint16Array(4*n),values:new Float32Array(4*n)}
      const {ids,values}=sets[set]
      for(let k=r*stride*4+i%4,end=(r+1)*stride*4;k<end;k+=4){
        ids[k]=row[i][0];values[k]=row[i][1]/sum
      }
    }
  }
  sets.forEach(({ids,values},i)=>{
    geometry.setAttribute(i?'joints_'+i:'skinIndex',new BufferAttribute(ids,4))
    geometry.setAttribute(i?'weights_'+i:'skinWeight',new BufferAttribute(values,4))
  })
  // A card may already have a wider joint palette from the generic rig.
  // Remove any unused tail so its old weights cannot survive rebinding.
  for(let i=Math.max(1,sets.length);geometry.attributes['weights_'+i];i++){
    geometry.deleteAttribute('joints_'+i)
    geometry.deleteAttribute('weights_'+i)
  }
  return maximum
}

// Use the same interior sample for positions, UVs and expression deltas.
// Run on the export clone for both the posed body and the full facial rig.
export function portableLashCards(geometry,fans){
  if(!fans)return
  const {position,normal,uv}=geometry.attributes
  const fields=new Set([position,normal,uv,...geometry.morphAttributes.position??[]])
  for(const field of fields){
    if(!field)continue
    if(field.count!==fans.count+fans.bend.length)throw Error('Invalid lash export layout')
    sampleLashCells(fans,field.array,field.itemSize,true)
  }
  if(normal)geometry.normalizeNormals()
  if(geometry.boundingBox)geometry.computeBoundingBox()
  if(geometry.boundingSphere)geometry.computeBoundingSphere()
}

// Cards retain their UV seams and authored shape. Each vertex uses the
// skin palette of its column root, including reduced and multi-weight rigs.
export function bindLashCards(geometry,body,skin,fit){
  const bindings=geometry.userData.lashBindings.map(fiberBindings(body))
  const columns=new Map()
  bindings.forEach(({id,indices,weights},v)=>{
    if(!columns.has(id))columns.set(id,{indices,weights,vertices:[]})
    columns.get(id).vertices.push(v)
  })
  bindRoots(geometry,skin.attributes,bindings,1)
  fit?.add(geometry,skin.attributes,bindings,1)
  // BufferGeometry clones share userData with the live portrait.
  geometry.userData={...geometry.userData}
  delete geometry.userData.lashBindings
  return {layer:'lashes',representation:'cards',columns:[...columns.values()]}
}

function triangleFrame(){
  const x=new Vector3(),y=new Vector3(),z=new Vector3(),basis=new Matrix4()
  return (a,b,c,q)=>{
    x.subVectors(b,a)
    z.crossVectors(x,y.subVectors(c,a))
    if(z.lengthSq()<1e-22)return false
    z.normalize();x.normalize();y.crossVectors(z,x)
    q.setFromRotationMatrix(basis.makeBasis(x,y,z))
    return true
  }
}

// A facial expression translates the follicle by its barycentric delta.
// Rotate the rest path about the follicle with the local triangle so the
// projecting tips move too. A collapsed edge can still carry translation.
function expressionDeltas(mesh,{bindings,stride,base}){
  const position=mesh.geometry.attributes.position
  const data=new Float32Array(position.count*3)
  const a=new Vector3(),b=a.clone(),c=a.clone(),da=a.clone(),db=a.clone(),dc=a.clone()
  const root=a.clone(),move=a.clone(),point=a.clone(),local=a.clone()
  const q=new Quaternion(),rest=q.clone(),frame=triangleFrame()
  return target=>{
    data.fill(0)
    for(let i=0;i<bindings.length;i++){
      const {indices:[j,k,l],weights:[s,t,u]}=bindings[i]
      da.fromBufferAttribute(target,j);db.fromBufferAttribute(target,k);dc.fromBufferAttribute(target,l)
      if(!(da.lengthSq()+db.lengthSq()+dc.lengthSq()))continue
      a.fromBufferAttribute(base,j);b.fromBufferAttribute(base,k);c.fromBufferAttribute(base,l)
      root.copy(a).multiplyScalar(s).addScaledVector(b,t).addScaledVector(c,u)
      move.copy(da).multiplyScalar(s).addScaledVector(db,t).addScaledVector(dc,u)
      if(frame(a,b,c,rest)&&frame(a.add(da),b.add(db),c.add(dc),q))q.multiply(rest.invert())
      else q.identity()
      for(let v=i*stride;v<(i+1)*stride;v++){
        point.fromBufferAttribute(position,v).sub(root)
        local.copy(point).applyQuaternion(q).sub(point).add(move)
        if(local.lengthSq()>1e-16)local.toArray(data,3*v)
      }
    }
    return data
  }
}

// Dense expression arrays for a full beard and fuzz can reach hundreds of
// megabytes. Emit standard sparse glTF targets one at a time, retaining only
// active rows. Keep the ordinary Three.js track names and weights.
const shapes=new WeakMap()
function sparseTarget(writer,data){
  const count=data.length/3,wide=count>65535
  const min=[0,0,0],max=[0,0,0]
  let n=0
  for(let k=0;k<data.length;k+=3)if(data[k]||data[k+1]||data[k+2])n++
  if(n*(wide?16:14)>=data.byteLength)return writer.processAccessor(new BufferAttribute(data,3))
  n=Math.max(1,n)
  const ids=wide?new Uint32Array(n):new Uint16Array(n),values=new Float32Array(n*3)
  for(let k=0,i=0;k<data.length;k+=3)if(data[k]||data[k+1]||data[k+2]){
    ids[i]=k/3
    for(let j=0;j<3;j++){
      const x=data[k+j]
      min[j]=Math.min(min[j],x);max[j]=Math.max(max[j],x)
      values[3*i+j]=x
    }
    i++
  }
  // The writer pads a view to four bytes. Godot 4.7 reports an error for a sparse shape whose view is
  // longer than its entries.
  const view=(array,size,type)=>{
    const {id}=writer.processBufferView(new BufferAttribute(array,size),type,0,n)
    writer.json.bufferViews[id].byteLength=array.byteLength
    return id
  }
  const componentType=wide?5125:5123
  const sparse={count:n,indices:{bufferView:view(ids,1,componentType),componentType},values:{bufferView:view(values,3,5126)}}
  return writer.json.accessors.push({count,type:'VEC3',componentType:5126,min,max,sparse})-1
}
export function writeFiberMorphs(writer,mesh,definition){
  const layout=shapes.get(mesh),correction=fiberCorrections(mesh)
  if(!layout&&!correction)return
  if(!layout&&mesh.geometry.morphAttributes.position?.length)return
  const targets=[]
  if(layout){
    const deltas=expressionDeltas(mesh,layout)
    for(const target of layout.targets)targets.push({POSITION:sparseTarget(writer,deltas(target))})
  }
  if(correction){
    const {stride}=correction
    const data=new Float32Array(mesh.geometry.attributes.position.count*3)
    for(const {values} of correction.targets){
      for(let i=0,p=0;i<values.length;i+=3)for(let j=0;j<stride;j++){
        data[p++]=values[i];data[p++]=values[i+1];data[p++]=values[i+2]
      }
      targets.push({POSITION:sparseTarget(writer,data)})
    }
  }
  for(const primitive of definition.primitives)primitive.targets=targets
}

export function facialHairExport(look,body,skin,skeleton,bind,fit){
  const mode=fiberOutput(look)
  if(!mode)return
  const manifest={version:1,output:mode,bind,layers:[],
    shading:'Standard PBR with linear vertex color and opacity. Fiber lighting stays in Humanoit.',
    maps:mode==='hybrid'&&skeleton?'The skin includes the complementary projection. Keep the supplied 3D hairs.':
      mode==='both'?'Separate Face textures export. Use the groom composite only after hiding corresponding ribbons.':undefined}
  let resolve
  function collect(obj,matrix){
    const {layer,roots,segments,shaved,shavedRoots}=obj.userData.faceFibers
    if(mode==='none')return
    const count=shaved?0:roots.length
    // OBJ has no atlas, so retain the physical surface in that path.
    const subset=skeleton&&mode==='hybrid'?hybridRibbons(obj):undefined
    const ribbons=skeleton&&mode==='bake'&&layer!=='lashes'?0:subset?.length??count
    const retained=shavedRoots?.length??(shaved?roots.length:0)
    const info={layer,count,shaved:retained,ribbons,projected:count-ribbons,
      representation:count?(!ribbons?'atlas':ribbons<count?'hybrid':'ribbons'):retained?'roots':'none'}
    manifest.layers.push(info)
    if(!ribbons)return
    if(subset&&ribbons<count)info.curveIndices=subset
    info.ringSize=subset&&layer==='brows'?4:2
    const stride=info.stride=info.ringSize*(segments+1)
    const mesh=physicalHair(obj,subset,matrix,skeleton),geometry=mesh.geometry
    mesh.userData.faceHair=info
    if(skeleton){
      resolve??=fiberBindings(body)
      const bindings=subset?subset.map(i=>resolve(roots[i])):roots.map(resolve)
      // A bake includes only lashes as geometry and has no curve sidecar.
      if(mode==='bake')info.bindings=bindings.map(({indices,weights})=>({indices,weights}))
      info.missingUV=bindings.filter(x=>!x.uv).length
      info.maxInfluences=bindRoots(geometry,skin.attributes,bindings,stride)
      fit?.add(geometry,skin.attributes,bindings,stride)
      mesh.bind(skeleton,new Matrix4())
      const targets=skin.morphAttributes.position
      if(targets?.length){
        mesh.morphTargetDictionary=Object.fromEntries(targets.map((a,i)=>[a.name,i]))
        mesh.morphTargetInfluences=targets.map(()=>0)
        shapes.set(mesh,{bindings,stride,base:skin.attributes.position,targets})
        info.expressions=targets.length
      }
    }
    return mesh
  }
  return {collect,manifest}
}
