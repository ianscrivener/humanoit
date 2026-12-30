import {resolveAsset} from '../../services/epic-paths.mjs'
import {enableFullSkin} from '../../src/rig/influences.js'
// Independent skeletal and surface readback of the exported GLB in Three.
// Texture decoding is checked separately in scripts/rig/inspect.html.
import {readFileSync as read,writeFileSync} from 'node:fs'
import {unzipSync} from 'fflate'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import * as T from 'three'
import {chunks,writeGlb} from '../../src/rig/sparse.js'
import {poses,poseRaw} from '../../src/rig/morphs.js'
import {neutralState} from '../../src/rig/schema.js'
import {loadPoseSkin} from '../../src/posing/skin.js'
import {loadEpic} from '../../src/epic/index.js'
import {loadEpicPresets} from '../../src/presets/epic.js'
import {calculate} from '../../src/app/models.js'
import {loadClip} from '../../src/motion/clip.js'
import {animateIdentity} from '../../src/motion/frame.js'
import {HEAD} from '../../src/head/archive.js'
import {headLandmarks} from '../../src/epic/head-landmarks.js'
import {headFrame} from '../../src/head/index.js'
import {dentition} from '../../src/portrait/dentition.js'
import {follower} from '../../src/portrait/surface.js'
import assert from 'node:assert/strict'
const folder=process.argv[2]||'output/qa/rig-'+(process.env.PORT||5848)+'/ada/'
const mode=process.argv[3]||'shapes',file=folder+mode+'.glb'
const {json,bin}=chunks(read(file))
delete json.textures;delete json.images;delete json.materials
for(const m of json.meshes)for(const p of m.primitives)delete p.material
const {scene,animations}=await new GLTFLoader().parseAsync(writeGlb(json,bin).buffer,'')
enableFullSkin(scene)
scene.updateMatrixWorld(true)
const mesh=scene.getObjectByName('Fitted_body')
const teeth=scene.getObjectByName('Teeth')
const eyeLeft=scene.getObjectByName('Left_eye'),eyeRight=scene.getObjectByName('Right_eye')
assert.ok(teeth&&eyeLeft&&eyeRight,'All articulated face components must be present')
const {bones}=mesh.skeleton
const poseSkin=await loadPoseSkin({bytes:read(resolveAsset('public/posing/skin-v1.bin'))})
const b=await loadEpic({bytes:read(resolveAsset('public/epic/form-v1.bin')),poseSkin})
await b.enableReference()
const head=await b.enableHead({bytes:read(resolveAsset('public/head/model-v1.bin'))})
const library=await loadEpicPresets(b)
const doc=JSON.parse(new TextDecoder().decode(unzipSync(read(folder+'shapes.ultrahuman'),{filter:f=>f.name==='project.json'})['project.json']))
const state=neutralState(doc)
const native=library.get(state.preset)
const source=native?{...b,evaluate:(await library.load(state.preset)).evaluate}:b
if(native?.kind==='preset')await head.enableCreator()
const base=calculate(source,state,{coupledFace:native?.kind==='preset'})
const p=new T.Vector3(),v=p.clone(),q=p.clone(),w=new T.Quaternion(),r=w.clone(),vec=p.clone()
const lookup=new Int32Array(base.positions.length/3).fill(-1)
for(const [i,key] of b.baseIndex.entries())lookup[key]=i
const group=new T.Group(),follow=follower(b.anchor,group)
const rot=new T.Matrix3().setFromMatrix4(base.rest.headProjection?new T.Matrix4().fromArray(base.rest.headProjection):headFrame(base.restPositions,headLandmarks).multiply(headFrame(b.anchor,headLandmarks).invert()))
const obj={file,bind:{},poses:{},clips:{}}
function errors(surface,rest,from,to,step=1){
 let n=0,sum=0,max=0,idx=-1,disp=0
 for(let id=from;id<to;id+=step){
  if(lookup[id]<0)continue
  mesh.getVertexPosition(lookup[id],p)
  const d=p.distanceTo(v.fromArray(surface,id*3))*1000
  const off=v.distanceTo(q.fromArray(rest,id*3))*1000
  n++;sum+=d*d
  if(d>max){max=d;idx=id}
  disp=Math.max(disp,off)
 }
 return {max,idx,rms:Math.sqrt(sum/n),n,disp}
}
function bonesError(m){
 let distance=0,rotation=0,scale=0,idx=0
 for(let i=0;i<342;i++){
   bones[i].matrixWorld.decompose(p,w,vec)
   const d=p.distanceTo(v.fromArray(m.joints,i*3))*1000
   if(d>distance){idx=i;distance=d}
   if(m.localTRS){
     rotation=Math.max(rotation,r.fromArray(m.localTRS,i*10+3).normalize().angleTo(bones[i].quaternion.clone().normalize())*180/Math.PI)
     scale=Math.max(scale,vec.fromArray(m.localTRS,i*10+7).distanceTo(bones[i].scale))
   }else{
     rotation=Math.max(rotation,r.fromArray(m.rotations,4*i).normalize().angleTo(w.normalize())*180/Math.PI)
     scale=Math.max(scale,Math.abs(vec.x-(m.scales?.[i]||1)))
   }
 }
 return {distance,idx,rotation,scale}
}
const mouth=dentition(group,base.head)
function parts(m){
 mouth.update(m.head)
 follow(m.positions,m.head.anchor)
 function check(mesh,point){
   const n=mesh.geometry.attributes.position.count
   assert.equal(n,point.length/3)
   let sum=0,max=0,index=0
   for(let i=0;i<n;i++){
     mesh.getVertexPosition(i,p)
     const d=p.distanceTo(v.fromArray(point,3*i).applyMatrix4(group.matrix))*1000
     if(d>max){max=d;index=i}
     sum+=d*d
   }
   return {max,index,rms:Math.sqrt(sum/n)}
 }
 return {teeth:check(teeth,group.getObjectByName('Teeth').geometry.attributes.position.array),eyeLeft:check(eyeLeft,m.head.eyeLeft),eyeRight:check(eyeRight,m.head.eyeRight)}
}
function full(m){
 if(!m.skinMatrices)return null
 const moves=bones.slice(0,342).map((b,i)=>b.matrixWorld.clone().multiply(mesh.skeleton.boneInverses[i]))
 const a=new T.Vector3(),r=new T.Vector3(),out=new T.Vector3()
 const {offsets,jointIds,weights}=m.skin
 let n=0,sum=0,max=0,idx=0,scale=0,joint=''
 for(let i=0;i<342;i++){
   const t=m.skinMatrices,o=12*i
   const avg=Math.max(...[0,1,2].map(k=>Math.abs(1-Math.hypot(t[o+k],t[o+k+4],t[o+k+8]))))
   if(avg>scale){scale=avg;joint=b.jointNames[i]}
 }
 for(let id=HEAD;id<lookup.length;id++){
  a.fromArray(base.positions,id*3);out.setScalar(0)
  for(let j=offsets[id];j<offsets[id+1];j++)out.addScaledVector(r.copy(a).applyMatrix4(moves[jointIds[j]]),weights[j])
  const d=out.distanceTo(r.fromArray(m.positions,id*3))*1000
  if(d>max){max=d;idx=id}
  n++;sum+=d*d
 }
 return {max,rms:Math.sqrt(sum/n),idx,joint,scale}
}
function diff(m,step=1){
 return {head:errors(m.positions,base.positions,0,HEAD,step),body:errors(m.positions,base.positions,HEAD,lookup.length,step),skeleton:bonesError(m),...parts(m)}
}
obj.bind=diff(base)
console.log('bind',obj.bind)
const mixer=new T.AnimationMixer(scene)
function play(clip){
 mixer.stopAllAction()
 const action=mixer.clipAction(clip)
 action.setLoop(T.LoopOnce,1);action.clampWhenFinished=true;action.play()
 return time=>{
   action.paused=false
   mixer.setTime(time);scene.updateMatrixWorld(true)
 }
}
for(const track of animations){
 const seek=play(track)
 if(track.name==='Expression review'){
   const pose=head.previewPose(state.head)
   const first=pose(new Float32Array(263)),dst=base.positions.slice()
   const targets=poses.map(entry=>poseRaw(head.rawControls,entry.channels))
   const expression=animateIdentity(b,base,state,{sampler:()=>i=>({raw:targets[i]})})
   for(const [k,entry] of poses.entries()){
     const target=pose(targets[k])
     for(let i=0;i<3*HEAD;i+=3){
       p.fromArray(target,i).sub(v.fromArray(first,i)).applyMatrix3(rot).add(q.fromArray(base.positions,i)).toArray(dst,i)
     }
     seek((2*k+1)*.35)
     obj.poses[entry.name]={...errors(dst,base.positions,0,HEAD),...parts(expression.pose(k))}
   }
   console.log('mapped',Object.values(obj.poses).length,Math.max(...Object.values(obj.poses).map(x=>x.max)))
   console.log('attachments',...['teeth','eyeLeft','eyeRight'].map(k=>Math.max(...Object.values(obj.poses).map(x=>x[k].max))))
   continue
 }
 const clip=await loadClip(track.name)
 const list=obj.clips[track.name]=[]
 const player=animateIdentity(b,base,state,clip,{captureLocal:true})
 const samples=Math.max(1,Math.min(30,Math.round(track.duration*clip.fps)))
 for(let i=0;i<=samples;i++){
   const t=Math.round(track.duration*clip.fps*i/samples)/clip.fps
   seek(Math.min(t,track.duration))
   const m=player.pose(t+Number(process.env.START||0),!i)
   list.push({time:t,full:full(m),...diff(m)})
 }
 console.log('clip',track.name,Object.fromEntries(Object.keys(obj.bind).map(k=>[k,k==='skeleton'?
 [Math.max(...list.map(item=>item[k].distance)),Math.max(...list.map(item=>item[k].rotation)),Math.max(...list.map(item=>item[k].scale))]:
 [Math.max(...list.map(item=>item[k].rms)),Math.max(...list.map(item=>item[k].max))]])))
}
if(process.env.DIAG)for(const id of [17655,51308,17041,14011,27216]){
 const {jointIds,weights,offsets}=base.skin
 const w=[]
 for(let j=offsets[id];j<offsets[id+1];j++)w.push([b.jointNames[jointIds[j]],+weights[j].toFixed(3)])
 const ix=lookup[id]*4
 const a=mesh.geometry.attributes
 console.log(id,Array.from(base.positions.slice(3*id,3*id+3),v=>+v.toFixed(3)),w,Array.from(a.skinIndex.array.slice(ix,ix+4),(k,j)=>[bones[k].name,+a.skinWeight.array[ix+j].toFixed(3)]))
}
writeFileSync(folder+mode+'-readback.json',JSON.stringify(obj,null,2))
assert.ok(obj.bind.body.max<.01&&obj.bind.head.max<.01)
assert.ok(Object.values(obj.poses).every(p=>[p,p.teeth,p.eyeLeft,p.eyeRight].every(x=>x.max<.005)))
for(const list of Object.values(obj.clips))for(const f of list)assert.ok(f.skeleton.distance<.005&&f.skeleton.rotation<.005)
