// Adapt local, self-contained skeletal clips to Humanoit's fitted joint frames.
import {Matrix4,LoadingManager,AnimationMixer,LoopOnce,Quaternion,Vector3,Euler} from 'three'
import {createPoser} from '../posing/index.js'
import {footPlacer,standing} from './foot-place.js'
const normalize=s=>s.replace(/^.*[:|]/,'').replace(/^mixamorig\d*_?/i,'').replace(/[^a-z0-9]/gi,'').toLowerCase()
const names={pelvis:'Hips',spine_01:'Spine1',spine_03:'Spine2',spine_05:'Chest',neck_01:'Neck1',neck_02:'Neck2',head:'Head'}
for(const [side,s] of [['Left','l'],['Right','r']]){
  for(const [target,source] of Object.entries({clavicle:'Shoulder',upperarm:'Arm',lowerarm:'ForeArm',hand:'Hand',thigh:'Leg',calf:'Shin',foot:'Foot',ball:'ToeBase'}))names[target+'_'+s]=side+source
  for(const digit of ['Thumb','Index','Middle','Ring','Pinky']){
    for(let j=1;j<=3;j++)names[digit.toLowerCase()+'_0'+j+'_'+s]=side+'Hand'+digit+(j+(digit==='Thumb'?0:1))
    if(digit!=='Thumb')names[digit.toLowerCase()+'_metacarpal_'+s]=side+'Hand'+digit+'1'
  }
}
export async function readMotion(buffer,file='Dance.glb'){
  const manager=new LoadingManager()
  manager.setURLModifier(url=>{
    if(/^(blob:|data:)/.test(url))return url
    throw Error('Use a self-contained animation file.')
  })
  let root,animations
  if(/\.fbx$/i.test(file)){
    const {FBXLoader}=await import('three/addons/loaders/FBXLoader.js')
    root=new FBXLoader(manager).parse(buffer,'');animations=root.animations
  }else{
    const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js')
    const asset=await new GLTFLoader(manager).parseAsync(buffer,'')
    root=asset.scene;animations=asset.animations
  }
  const clip=animations.find(a=>a.duration>0&&a.tracks.some(t=>t.name.endsWith('.quaternion')))
  if(!clip||!Number.isFinite(clip.duration))throw Error('No skeletal animation in this file.')
  const nodes=new Map(),bindWorld=new Map()
  root.traverse(o=>{
    if(o.name&&(!nodes.has(normalize(o.name))||o.isBone))nodes.set(normalize(o.name),o)
    // Imported models are never added to the stage.
    // FBX may display the first animated frame at load. Use its actual
    // inverse bind matrices for calibration without mutating the hierarchy.
    if(o.isSkinnedMesh&&/\.fbx$/i.test(file))o.skeleton.bones.forEach((bone,i)=>{
      bindWorld.set(bone,o.skeleton.boneInverses[i].clone().invert())
    })
    if(o.isMesh){o.geometry.dispose();for(const m of [o.material].flat())m?.dispose()}
  })
  const soma=nodes.has('leftshin'),find=n=>nodes.get(normalize(n))
  const map={}
  for(const [key,alias] of Object.entries(names)){
    let alt=alias
    if(!soma){
      alt=({Spine1:'Spine',Spine2:'Spine1',Chest:'Spine2',Neck1:'Neck',Neck2:'_'})[alias]||alias
      if(alt.endsWith('Leg'))alt=alt.replace('Leg','UpLeg')
      else if(alt.endsWith('Shin'))alt=alt.replace('Shin','Leg')
      if(key.includes('metacarpal'))alt='_'
      else alt=alt.replace(/(Index|Pinky|Middle|Ring)(\d)$/,(_,a,b)=>a+(+b-1))
    }
    const node=find(key)||find(alt)
    if(node)map[key]=node
  }
  for(const k of ['pelvis','thigh_l','thigh_r','calf_l','calf_r','foot_l','foot_r','head']){
    if(!map[k])throw Error('Missing '+k+'. Choose a MetaHuman, Mixamo or SOMA skeleton.')
  }
  root.updateMatrixWorld(true)
  const rest=new Map()
  for(const n of Object.values(map)){
    const matrix=bindWorld.get(n)||n.matrixWorld
    const q=new Quaternion(),p=new Vector3()
    matrix.decompose(p,q,new Vector3())
    rest.set(n,{q:q.normalize().invert(),p})
  }
  const hip=rest.get(map.pelvis).p
  const sourceHeight=hip.y-rest.get(map.foot_l).p.y
  if(!(sourceHeight>1e-4))throw Error('Expected an upright skeleton in its bind pose.')
  const tPose=rest.get(map.hand_l)?.p.y>rest.get(map.upperarm_l)?.p.y-sourceHeight*.16
  const mixer=new AnimationMixer(root)
  const action=mixer.clipAction(clip).setLoop(LoopOnce,1)
  action.clampWhenFinished=true;action.play()
  // A sampling call always evaluates an absolute time, including after a seek.
  function bind(b,r){
    const ids=Object.fromEntries(b.jointNames.map((n,i)=>[n,i]))
    const base=tPose?createPoser(b)(r,'t',{clearance:false}):r
    const bind=b.jointNames.map((_,i)=>new Quaternion().fromArray(r.rotations,i*4).normalize())
    const world=bind.map(q=>q.clone()),local=bind.map((q,i)=>b.parents[i]<0?q.clone():bind[b.parents[i]].clone().invert().multiply(q))
    const mapped=b.jointNames.map((key,i)=>{
      const node=map[key]
      if(!node)return
      const ref=new Quaternion().fromArray(base.rotations,i*4).normalize()
      const follow='foot_'+key.at(-1)
      if(/^(thigh|calf)_/.test(key)){
        const end=key.startsWith('thigh')?'calf_'+key.at(-1):follow
        const dir=new Vector3().fromArray(r.joints,ids[end]*3).sub(new Vector3().fromArray(r.joints,i*3)).normalize()
        const src=rest.get(map[end]).p.clone().sub(rest.get(node).p).normalize()
        ref.premultiply(new Quaternion().setFromUnitVectors(dir,src))
      }
      return {node,offset:rest.get(node).q.clone().multiply(ref)}
    })
    const scale=(r.joints[3*ids.pelvis+1]-r.joints[3*ids.foot_l+1])/sourceHeight
    const qMatrix=new Matrix4(),p=new Vector3(),q=new Quaternion(),e=new Euler()
    // Foot paths need toe joints and a standing rest pose. An FBX without a
    // skinned mesh has no bind pose. Its rest is the first frame, even mid-jump.
    const still=k=>rest.get(map[k])?.p,bound=!/\.fbx$/i.test(file)||bindWorld.size
    const balls=bound&&standing(still)&&{l:new Vector3(),r:new Vector3()}
    const place=balls&&footPlacer(b,r,{hip,balls:{l:still('ball_l'),r:still('ball_r')}},scale)
    return (time,d)=>{
      action.paused=false;mixer.setTime(time);root.updateMatrixWorld(true)
      for(let i=0;i<world.length;i++){
        const a=mapped[i],parent=b.parents[i]
        if(!a){
          world[i].copy(local[i]);if(parent>=0)world[i].premultiply(world[parent])
          continue
        }
        world[i].setFromRotationMatrix(qMatrix.extractRotation(a.node.matrixWorld)).multiply(a.offset).normalize()
      }
      p.setFromMatrixPosition(map.pelvis.matrixWorld).sub(hip).multiplyScalar(scale)
      if(place){
        for(const side of ['l','r'])balls[side].setFromMatrixPosition(map['ball_'+side].matrixWorld)
        place(world,p,balls)
      }
      for(let i=0;i<world.length;i++){
        if(!mapped[i])continue
        const parent=b.parents[i],k=9*i
        q.copy(world[i])
        if(parent>=0)q.premultiply(world[parent].clone().invert())
        q.premultiply(local[i].clone().invert())
        e.setFromQuaternion(q,'ZYX')
        d[k+3]=e.x;d[k+4]=e.y;d[k+5]=e.z
      }
      p.applyQuaternion(world[b.parents[ids.pelvis]].clone().invert()).toArray(d,9*ids.pelvis)
    }
  }
  const length=clip.duration,fps=30
  return {id:file.replace(/\.[^.]+$/,''),body:true,external:true,bind,length,fps,frames:Math.round(length*fps)+1,
    sampler:()=>()=>({raw:[]})}
}
