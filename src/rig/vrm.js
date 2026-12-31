import {Matrix4,Quaternion,Vector3} from 'three'
import {poseChannel} from '../posing/ik.js'
import {expressionNames} from '../character/expressions.js'
import {gameRigProfiles} from './game.js'
import {chunks,sparseRows,writeGlb} from './sparse.js'

// The editor's T-pose still has relaxed fingers and turned-out feet.
// Solve in the fitted character's world frame, then let the normal skin
// and corrective pipeline apply these offsets on the neutral export copy.
export function vrmAngles(body,model){
  const ctx={body,model,s:{angles:{}}},angles={}
  const index=name=>{
    const i=body.jointNames.indexOf(name)
    if(i<0)throw Error('Missing VRM bone: '+name)
    return i
  }
  const point=name=>new Vector3().fromArray(model.joints,3*index(name))
  const frame=(x,y)=>{
    const z=new Vector3().crossVectors(x,y).normalize()
    return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x,z.clone().cross(x),z))
  }
  for(const side of ['_l','_r']){
    const sign=side==='_l'?1:-1
    const direction=(a,b)=>point(b+side).sub(point(a+side)).normalize()
    const write=(name,motion,parent)=>{
      poseChannel(ctx,index(name+side)).write(angles,motion,parent)
      return motion
    }
    const foot=direction('foot','ball')
    write('foot',new Quaternion().setFromAxisAngle(new Vector3(0,1,0),-Math.atan2(foot.x,foot.z)))
    const out=new Vector3(sign,0,0)
    const arm=write('upperarm',new Quaternion().setFromUnitVectors(direction('upperarm','lowerarm'),out))
    const elbow=write('lowerarm',new Quaternion().setFromUnitVectors(direction('lowerarm','hand'),out),arm)
    // Local signed X runs toward the tip and negative signed Y toward
    // the nail. Use actual segment endpoints when the fit moved a joint.
    const flat=frame(new Vector3(1,0,0),new Vector3(0,-sign,0))
    const thumb=frame(new Vector3(1,0,sign).normalize(),new Vector3(1,0,-sign))
    function orient(name,next,target,parent){
      const world=new Quaternion().fromArray(model.rotations,4*index(name+side)).normalize()
      const source=next?frame(direction(name,next).multiplyScalar(sign),new Vector3(0,1,0).applyQuaternion(world)):world
      return write(name,target.clone().multiply(source.invert()),parent)
    }
    const hand=orient('hand',null,flat,elbow)
    for(const digit of ['thumb','index','middle','ring','pinky']){
      const key=digit+'_0',target=digit==='thumb'?thumb:flat
      let parent=hand
      for(let i=1;i<=3;i++){
        parent=orient(key+i,i<3?key+(i+1):null,target,parent)
      }
    }
  }
  return angles
}

// The game rig uses posed local frames. VRM 0.x expects a normalized
// T-pose, facing -Z. Use the same normalized frames facing +Z for 1.0.
// Each rigid mesh, like each skin, already has model-space vertices.
export function prepareVrm(out,{skeleton},{name,author,version='1.0',scale=1}){
  if(!['1.0','0.0'].includes(version))throw Error('Unsupported VRM version.')
  if(typeof author!=='string'||!author.trim())throw Error('Enter a VRM author.')
  const legacy=version==='0.0',sign=legacy?-1:1
  const basis=new Vector3(sign,1,sign).multiplyScalar(scale)
  // VRM 1.0 viewers generate MikkTSpace tangents. These geometries
  // belong to the disposable export scene, including its morph targets.
  if(!legacy)out.traverse(obj=>{
    if(!obj.isMesh)return
    obj.geometry.deleteAttribute('tangent')
    delete obj.geometry.morphAttributes.tangent
  })
  out.updateMatrixWorld(true)
  const positions=new Map(skeleton.bones.map(bone=>[bone,new Vector3().setFromMatrixPosition(bone.matrixWorld).multiply(basis)]))
  for(const [bone,position] of positions){
    bone.position.copy(position)
    if(bone.parent.isBone)bone.position.sub(positions.get(bone.parent))
    bone.quaternion.identity()
    bone.scale.setScalar(1)
    for(const child of bone.children)if(child.isMesh){
      child.position.copy(position).negate()
      child.quaternion.identity()
      child.scale.setScalar(1)
    }
  }
  out.updateMatrixWorld(true)
  skeleton.calculateInverses()
  const info=out.userData.ultrahuman
  Object.assign(info,{bind:'T',preset:'vrm',profile:'VRM '+version,naming:'VRM 1.0',limitations:info.limitations.slice(1)})

  // Work on the disposable game GLB so this includes sparse fiber morphs
  // written by the exporter as well as regular Three.js morph attributes.
  return file=>{
    const {json,bin}=chunks(file)
    if(legacy||scale!==1)transformGeometry(json,bin,sign,scale)
    const extra=[]
    const bones=humanBones(json,legacy),channels=morphs(json,bin,extra,legacy)
    const avatar={name,author:author.trim(),bones,channels,scale}
    const extension=legacy?'VRM':'VRMC_vrm'
    ;(json.extensionsUsed??=[]).push(extension)
    ;(json.extensions??={})[extension]=legacy?vrm0(avatar,json.materials??[]):vrm1(avatar)
    return writeGlb(json,bin,extra)
  }
}

function transformGeometry(json,bin,sign,scale){
  const seen=new Set()
  function transform(id,factor){
    if(id==null||seen.has(id))return
    seen.add(id)
    const a=json.accessors[id]
    const values=a.sparse?.values??a,view=json.bufferViews[values.bufferView]
    const stride=view.byteStride?view.byteStride/4:a.type==='VEC4'?4:3
    const start=bin.byteOffset+(view.byteOffset||0)+(values.byteOffset||0)
    const data=new Float32Array(bin.buffer,start,stride*(a.sparse?.count??a.count))
    const xz=sign*factor
    for(let i=0;i<data.length;i+=stride){
      data[i]*=xz
      data[i+1]*=factor
      data[i+2]*=xz
    }
    if(a.min&&a.max)for(const [k,m] of [xz,factor,xz].entries()){
      const lo=Math.fround(a.min[k]*m),hi=Math.fround(a.max[k]*m)
      a.min[k]=Math.min(lo,hi)
      a.max[k]=Math.max(lo,hi)
    }
  }
  for(const mesh of json.meshes)for(const primitive of mesh.primitives){
    for(const attributes of [primitive.attributes,...primitive.targets??[]]){
      transform(attributes.POSITION,scale)
      if(sign<0){
        transform(attributes.NORMAL,1)
        transform(attributes.TANGENT,1)
      }
    }
  }
}

function humanBones(json,legacy){
  const names=new Map()
  for(const skin of json.skins)for(const id of skin.joints)names.set(json.nodes[id].name,id)
  return Object.fromEntries(Object.values(gameRigProfiles.godot.names).map(name=>{
    const node=names.get(name)
    if(node==null)throw Error('Missing VRM bone: '+name)
    let bone=name[0].toLowerCase()+name.slice(1)
    if(legacy)bone=bone.replace('ThumbProximal','ThumbIntermediate').replace('ThumbMetacarpal','ThumbProximal')
    return [bone,{node}]
  }))
}

// Keep all individual capture channels alongside the standard VRM presets.
// Vowels and emotions are approximations composed from the fitted shapes.
// Reserve 85% of jaw opening for speech and keep the stretched vowel
// independent of the smile. Bake the mix so viewers that overwrite shared
// targets when another expression resets cannot clear an active vowel.
const presets={
  happy:{mouthSmileLeft:1,mouthSmileRight:1,cheekSquintLeft:.5,cheekSquintRight:.5},
  angry:{browDownLeft:1,browDownRight:1,mouthPressLeft:.6,mouthPressRight:.6},
  sad:{browInnerUp:.8,mouthFrownLeft:1,mouthFrownRight:1},
  relaxed:{mouthSmileLeft:.35,mouthSmileRight:.35,eyeSquintLeft:.25,eyeSquintRight:.25},
  surprised:{eyeWideLeft:1,eyeWideRight:1,browInnerUp:1,jawOpen:.15},
  aa:{jawOpen:.85},ih:{jawOpen:.15,mouthStretchLeft:.55,mouthStretchRight:.55},
  ou:{mouthPucker:.9,jawOpen:.12},ee:{mouthStretchLeft:.75,mouthStretchRight:.75,jawOpen:.32},
  oh:{mouthFunnel:.85,jawOpen:.45},
  blink:{eyeBlinkLeft:1,eyeBlinkRight:1},blinkLeft:{eyeBlinkLeft:1},blinkRight:{eyeBlinkRight:1},
  lookLeft:{eyeLookOutLeft:1,eyeLookInRight:1},lookRight:{eyeLookInLeft:1,eyeLookOutRight:1},
  lookUp:{eyeLookUpLeft:1,eyeLookUpRight:1},lookDown:{eyeLookDownLeft:1,eyeLookDownRight:1}
}
const legacyPresets={happy:'joy',sad:'sorrow',relaxed:'fun',angry:'angry',
  aa:'a',ih:'i',ou:'u',ee:'e',oh:'o',blink:'blink',blinkLeft:'blink_l',blinkRight:'blink_r',
  lookLeft:'lookleft',lookRight:'lookright',lookUp:'lookup',lookDown:'lookdown'}

// The compact exporter emits float VEC3 deltas, either contiguous or
// sparse over a zero base. Only expand one combined attribute at a time.
function presetWriter(json,bin,extra){
  let byteOffset=bin.byteLength
  const append=array=>{
    const byteLength=array.byteLength
    const id=json.bufferViews.push({buffer:0,byteOffset,byteLength})-1
    extra.push(new Uint8Array(array.buffer,array.byteOffset,byteLength))
    byteOffset+=Math.ceil(byteLength/4)*4
    return id
  }
  const read=(a,Type,length)=>{
    const view=json.bufferViews[a.bufferView]
    return new Type(bin.buffer,bin.byteOffset+(view.byteOffset||0)+(a.byteOffset||0),length)
  }
  const cache=new Map()
  return sources=>{
    // Material groups can share the same set of morph accessors.
    const key=JSON.stringify(sources)
    if(cache.has(key))return cache.get(key)
    const count=json.accessors[sources[0][0]].count
    const data=new Float32Array(3*count)
    for(const [id,weight] of sources){
      const a=json.accessors[id],s=a.sparse,n=s?.count??count
      const indices=s&&read(s.indices,s.indices.componentType===5125?Uint32Array:Uint16Array,n)
      const values=read(s?.values??a,Float32Array,3*n)
      for(let i=0;i<n;i++){
        const k=3*(indices?indices[i]:i)
        for(let c=0;c<3;c++)data[k+c]+=weight*values[3*i+c]
      }
    }
    const rows=sparseRows(data),values=rows?.values??data
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity]
    if(rows){min.fill(0);max.fill(0)}
    for(let i=0;i<values.length;i++){
      const c=i%3
      min[c]=Math.min(min[c],values[i])
      max[c]=Math.max(max[c],values[i])
    }
    const a={count,componentType:5126,type:'VEC3',min,max}
    if(rows)a.sparse={count:rows.indices.length,indices:{bufferView:append(rows.indices),
      componentType:rows.componentType},values:{bufferView:append(values)}}
    else a.bufferView=append(values)
    const id=json.accessors.push(a)-1
    cache.set(key,id)
    return id
  }
}

function morphs(json,bin,extra,legacy){
  const bake=presetWriter(json,bin,extra)
  const custom=new Map(expressionNames.map(name=>[name,[]]))
  const preset=new Map(Object.keys(presets).map(name=>[name,[]]))
  for(const [mesh,definition] of json.meshes.entries()){
    const names=definition.extras?.targetNames
    if(!names?.some(name=>custom.has(name)))continue
    const nodes=[]
    json.nodes.forEach((n,i)=>{if(n.mesh===mesh)nodes.push(i)})
    if(!nodes.length)continue
    const bind=(array,index)=>{
      // 0.x addresses the mesh once, 1.0 addresses each instance.
      for(const node of legacy?nodes.slice(0,1):nodes)array.push({node,mesh,index,weight:1})
    }
    names.forEach((name,index)=>{if(custom.has(name))bind(custom.get(name),index)})
    for(const [name,shape] of Object.entries(presets)){
      const mix=Object.entries(shape).map(([key,w])=>[names.indexOf(key),w]).filter(([i])=>i>=0)
      if(!mix.length)continue
      for(const {targets} of definition.primitives){
        const attributes=new Set(mix.flatMap(([i])=>Object.keys(targets[i])))
        const target={}
        for(const attr of attributes){
          const sources=mix.map(([i,w])=>[targets[i][attr],w]).filter(([id])=>id!=null)
          target[attr]=bake(sources)
        }
        targets.push(target)
      }
      bind(preset.get(name),names.length)
      names.push(name)
      definition.weights?.push(0)
      for(const node of nodes)json.nodes[node].weights?.push(0)
    }
  }
  for(const [name,binds] of custom)if(!binds.length)throw Error('Missing VRM expression: '+name)
  return {preset:[...preset],custom:[...custom]}
}

function vrm1({name,author,bones,channels,scale}){
  const expressions=entries=>Object.fromEntries(entries.map(([name,binds])=>[name,{
    morphTargetBinds:binds.map(({node,index,weight})=>({node,index,weight}))
  }]))
  const range={inputMaxValue:30,outputScale:1}
  return {
    specVersion:'1.0',
    meta:{name,version:'1.0',authors:[author],licenseUrl:'https://vrm.dev/licenses/1.0/',
      avatarPermission:'onlyAuthor',commercialUsage:'personalNonProfit',creditNotation:'required',
      allowRedistribution:false,modification:'prohibited'},
    humanoid:{humanBones:bones},
    expressions:{preset:expressions(channels.preset),custom:expressions(channels.custom)},
    lookAt:{type:'expression',offsetFromHeadBone:[0,.06*scale,.08*scale],
      rangeMapHorizontalInner:range,rangeMapHorizontalOuter:range,rangeMapVerticalUp:range,rangeMapVerticalDown:range}
  }
}

function vrm0({name,author,bones,channels,scale},materials){
  const range={curve:[0,0,0,1,1,1,1,0],xRange:30,yRange:1}
  return {
    specVersion:'0.0',exporterVersion:'Humanoit',
    meta:{title:name,version:'1.0',author,allowedUserName:'OnlyAuthor',violentUssageName:'Disallow',
      sexualUssageName:'Disallow',commercialUssageName:'Disallow',licenseName:'Redistribution_Prohibited'},
    humanoid:{humanBones:Object.entries(bones).map(([bone,{node}])=>({bone,node,useDefaultValues:true}))},
    blendShapeMaster:{blendShapeGroups:[...channels.preset,...channels.custom].map(([name,targets])=>({
      name,presetName:legacyPresets[name]??'unknown',isBinary:false,materialValues:[],
      binds:targets.map(({mesh,index,weight})=>({mesh,index,weight:weight*100}))
    }))},
    firstPerson:{firstPersonBone:bones.head.node,firstPersonBoneOffset:{x:0,y:.06*scale,z:.08*scale},
      meshAnnotations:[],lookAtTypeName:'BlendShape',lookAtHorizontalInner:range,lookAtHorizontalOuter:range,
      lookAtVerticalDown:range,lookAtVerticalUp:range},
    secondaryAnimation:{boneGroups:[],colliderGroups:[]},
    materialProperties:materials.map(({name},i)=>({name:name||'Material '+i,shader:'VRM_USE_GLTFSHADER',
      renderQueue:-1,floatProperties:{},vectorProperties:{},textureProperties:{},keywordMap:{},tagMap:{}}))
  }
}
