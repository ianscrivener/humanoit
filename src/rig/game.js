// Keep the fitted A-pose. Profile names identify homologous joints for
// retargeting, while the local bind frames still belong to this character.
const mixamo={pelvis:'mixamorigHips',spine_01:'mixamorigSpine',spine_03:'mixamorigSpine1',spine_05:'mixamorigSpine2',
  neck_01:'mixamorigNeck',head:'mixamorigHead'}
const godot={pelvis:'Hips',spine_01:'Spine',spine_03:'Chest',spine_05:'UpperChest',neck_01:'Neck',head:'Head'}
const ue5={pelvis:'pelvis',spine_01:'spine_01',spine_03:'spine_03',spine_05:'spine_05',neck_01:'neck_01',head:'head'}
const twistBase=['upperarm_twist_01','lowerarm_twist_01','thigh_twist_01','calf_twist_01']
const godotTwists={upperarm_twist_01:'UpperArmTwist',lowerarm_twist_01:'LowerArmTwist',
  thigh_twist_01:'UpperLegTwist',calf_twist_01:'LowerLegTwist'}
const mixamoTwists={upperarm_twist_01:'ArmTwist',lowerarm_twist_01:'ForeArmTwist',
  thigh_twist_01:'UpLegTwist',calf_twist_01:'LegTwist'}
const godotPhalanx={Thumb:['Metacarpal','Proximal','Distal'],default:['Proximal','Intermediate','Distal']}

for(const [side,s] of [['Left','l'],['Right','r']]){
  const mixamoLimbs={clavicle:'Shoulder',upperarm:'Arm',lowerarm:'ForeArm',hand:'Hand',thigh:'UpLeg',calf:'Leg',foot:'Foot',ball:'ToeBase'}
  const godotLimbs={clavicle:'Shoulder',upperarm:'UpperArm',lowerarm:'LowerArm',hand:'Hand',thigh:'UpperLeg',calf:'LowerLeg',foot:'Foot',ball:'Toes'}
  for(const [source,target] of Object.entries(mixamoLimbs)){
    const key=source+'_'+s
    mixamo[key]='mixamorig'+side+target
    godot[key]=side+godotLimbs[source]
    ue5[key]=key
  }
  for(const digit of ['Thumb','Index','Middle','Ring','Pinky']){
    const phalanx=godotPhalanx[digit]??godotPhalanx.default
    const godotDigit=digit==='Pinky'?'Little':digit
    for(let j=1;j<=3;j++){
      const key=digit.toLowerCase()+'_0'+j+'_'+s
      mixamo[key]='mixamorig'+side+'Hand'+digit+j
      godot[key]=side+godotDigit+phalanx[j-1]
      ue5[key]=key
    }
  }
}

// Mixamo's own FBX files separate the prefix with a colon. Three.js removes
// it from animation paths, so the colon-free names stay the default.
const withColon=names=>Object.fromEntries(Object.entries(names).map(([key,name])=>[key,name.replace('mixamorig','mixamorig:')]))
const mixamoTwistNames=Object.fromEntries(
  ['l','r'].flatMap(s=>twistBase.map(t=>[t+'_'+s,'mixamorig'+(s==='l'?'Left':'Right')+mixamoTwists[t]])))
export const gameRigProfiles={
  mixamo:{id:'mixamo',naming:'Mixamo',names:mixamo,twists:mixamoTwistNames},
  mixamoColon:{id:'mixamoColon',naming:'Mixamo (mixamorig: prefix)',names:withColon(mixamo),twists:withColon(mixamoTwistNames)},
  godot:{id:'godot',naming:'Godot Humanoid',names:godot,twists:Object.fromEntries(
    ['l','r'].flatMap(s=>twistBase.map(t=>[t+'_'+s,(s==='l'?'Left':'Right')+godotTwists[t]])))},
  ue5:{id:'ue5',naming:'UE5 Mannequin',names:ue5,twists:Object.fromEntries(
    ['l','r'].flatMap(s=>twistBase.map(t=>[t+'_'+s,t+'_'+s])))}
}

export function matchesGameSkeleton(names,required=mixamo){
  const kept=names.filter(name=>Object.hasOwn(required,name))
  return kept.length===Object.keys(required).length&&new Set(kept).size===kept.length
}

// Several helper joints can map to the same parent. Merge those weights
// and pad unused slots with zeroes as required by glTF.
function remapSkin(geometry,palette){
  const {skinIndex,skinWeight}=geometry.attributes
  const ids=skinIndex.array,weights=skinWeight.array
  if(skinIndex.itemSize!==4||skinWeight.itemSize!==4)throw Error('Expected four skin influences per vertex.')
  for(let i=0;i<ids.length;i+=4){
    let end=i,total=0
    for(let j=i;j<i+4;j++){
      const w=weights[j]
      if(w===0)continue
      const id=palette[ids[j]]
      if(id==null||!(w>0&&Number.isFinite(w)))throw Error('Invalid game skin influence.')
      let k=i
      while(k<end&&ids[k]!==id)k++
      if(k===end){ids[k]=id;weights[k]=w;end++}
      else weights[k]+=w
    }
    // Re-read after merging into float32. The unrounded source sum can
    // leave a collapsed single-joint row just above the glTF limit of 1.
    for(let k=i;k<end;k++)total+=weights[k]
    if(!total)throw Error('Missing game skin influences.')
    for(let k=i;k<end;k++)weights[k]/=total
    for(let k=end;k<i+4;k++)ids[k]=weights[k]=0
  }
}

// Only the temporary export scene is modified. Its expression deltas are
// already fitted to the face, eyes, teeth and lashes in neutral space.
export function reduceGameRig(out,{root,bones,skeleton,segmentDrivers},{profile='mixamo',preserveTwists=false}={}){
  const spec=gameRigProfiles[profile]
  if(!spec)throw Error('Unsupported game rig profile: '+profile)
  const required=spec.names
  const optional=preserveTwists?spec.twists:{}
  if(!matchesGameSkeleton(bones.map(b=>b.name),required))
    throw Error('Missing or duplicate joint in game skeleton.')
  const rename={...required,...optional}
  const kept=bones.filter(b=>Object.hasOwn(rename,b.name))
  if(new Set(kept.map(b=>b.name)).size!==kept.length)
    throw Error('Duplicate optional joint in game skeleton.')
  const index=new Map(kept.map((bone,i)=>[bone,i]))
  const hips=kept.find(b=>b.name==='pelvis')
  function ancestor(bone){
    while(bone?.isBone&&!index.has(bone))bone=bone.parent
    return bone
  }
  // When a twist is retained, collapse its response weights onto that
  // control even if the full rig binds them directly to the segment.
  const palette=bones.map((bone,i)=>index.get(ancestor(bones[segmentDrivers?.[i]]??bone))??index.get(hips))
  const converted=new Set()
  out.traverse(mesh=>{
    if(!mesh.isSkinnedMesh||converted.has(mesh.geometry))return
    if(mesh.skeleton!==skeleton)throw Error('Unexpected second skeleton in game export.')
    remapSkin(mesh.geometry,palette)
    converted.add(mesh.geometry)
  })

  // attach preserves world transforms, including rigid jewelry and nails
  // that were attached to a removed finger helper or toe.
  for(const bone of kept){
    const parent=ancestor(bone.parent)
    if(parent!==bone.parent)parent.attach(bone)
    bone.name=rename[bone.name]
  }
  for(const [i,bone] of bones.entries())if(!index.has(bone)){
    for(const child of bone.children.slice())if(!child.isBone)kept[palette[i]].attach(child)
  }
  for(const bone of bones)if(!index.has(bone))bone.removeFromParent()
  root.updateMatrixWorld(true)
  skeleton.bones=kept
  skeleton.boneInverses=[]
  skeleton.init()
  Object.assign(out.userData.ultrahuman,{
    preset:'game',profile:spec.id,naming:spec.naming,up:'Y',joints:kept.length,body:kept.length,face:0,shared:0,
    limitations:['Retarget animation to the fitted A-pose','Facial animation uses blendshapes only','No independent Mouth Close pose','No tongueRoll channel']
  })
}
