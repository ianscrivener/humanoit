import {Quaternion,Vector3} from 'three'
import {readArray} from '../../src/character/arrays.js'

// Each skin centroid supplies a direction even for surface helpers with
// no children. Bound the reach of a joint by its skin and child chains.
function support({jointNames,originMesh,originJoints,parents,offsets,jointIds,weights}){
  const n=jointNames.length,m=originMesh.length/3
  if(!n||originJoints.length!==3*n||!originJoints.every(Number.isFinite)||!originMesh.every(Number.isFinite)||
     parents.length!==n||parents[0]!==-1||parents.some((p,i)=>i&&(p<0||p>=i))||
     !m||offsets.length!==m+1||offsets[0]||offsets[m]!==weights.length||jointIds.length!==weights.length)
    throw Error('Invalid body frame geometry')
  const bones=jointNames.map((_,i)=>({
    pivot:new Vector3().fromArray(originJoints,3*i),center:new Vector3(),mass:0,reach:0,children:[]
  }))
  const p=new Vector3(),center=new Vector3()
  for(let i=0;i<m;i++){
    if(offsets[i]>=offsets[i+1])throw Error('Invalid body frame support')
    p.fromArray(originMesh,3*i)
    center.add(p)
    for(let k=offsets[i];k<offsets[i+1];k++){
      const b=bones[jointIds[k]],w=weights[k]
      if(!b||!(w>0&&w<=1))throw Error('Invalid frame influence')
      b.center.addScaledVector(p,w)
      b.mass+=w
      b.reach=Math.max(b.reach,p.distanceTo(b.pivot))
    }
  }
  for(let i=n-1;i>0;i--){
    const parent=bones[parents[i]],child=bones[i]
    parent.children.push(child)
    parent.reach=Math.max(parent.reach,parent.pivot.distanceTo(child.pivot)+child.reach)
  }
  return {bones,center:center.divideScalar(m)}
}

// Rotate each world bind toward the measured limb and skin directions.
// In the joint frame the steepest correction is the cross product of the
// nearest signed local axis and the measured direction. Use the original
// frames for every sample so the conversion cannot accumulate down a chain.
export function fitBodyFrames(body){
  const {jointRotation,parents}=body
  const {bones,center}=support(body)
  if(!(jointRotation instanceof Float32Array)||jointRotation.length!==4*bones.length||
     !jointRotation.every(Number.isFinite))throw Error('Invalid body bind')
  const fitted=new Float64Array(jointRotation.length),palette=new Float32Array(4)
  let peakRadians=0,peakFloat32Radians=0,peakReachMM=0
  for(const [i,b] of bones.entries()){
    const prior=new Quaternion().fromArray(jointRotation,4*i)
    if(Math.abs(prior.length()-1)>.0001)throw Error('Non-unit body bind')
    const inverse=prior.normalize().clone().conjugate()
    const torque=new Vector3()
    function observe(point){
      const v=point.clone().sub(b.pivot).applyQuaternion(inverse)
      if(!v.lengthSq())return
      const a=v.toArray().map(Math.abs)
      const k=a.indexOf(Math.max(...a))
      const axis=new Vector3().setComponent(k,Math.sign(v.getComponent(k)))
      torque.add(axis.cross(v.normalize()))
    }
    if(i)observe(bones[parents[i]].pivot)
    for(const child of b.children)observe(child.pivot)
    if(b.mass)observe(b.center.divideScalar(b.mass))
    if(torque.lengthSq()<1e-20)observe(center)
    if(torque.lengthSq()<1e-20)throw Error('Unobservable body frame')
    torque.normalize()
    // Keep the unit bind at full precision for FK and retargeting. Also
    // check its single-precision projection for exports and pose palettes.
    let angle=0,rounded=0
    for(let step=2**-24/(1+b.reach);step<=2**-21;step*=2){
      const delta=new Quaternion().setFromAxisAngle(torque,step)
      const candidate=prior.clone().multiply(delta).normalize()
      candidate.toArray(palette)
      const measured=new Quaternion().fromArray(palette).normalize().premultiply(inverse)
      const vector=new Vector3(measured.x,measured.y,measured.z)
      if(vector.dot(torque)<step*.25)continue
      candidate.toArray(fitted,4*i)
      angle=step
      rounded=2*Math.atan2(vector.length(),measured.w)
      break
    }
    if(!(angle>0&&rounded<6e-7))throw Error('Body frame exceeded its fit limit')
    peakRadians=Math.max(peakRadians,angle)
    peakFloat32Radians=Math.max(peakFloat32Radians,rounded)
    peakReachMM=Math.max(peakReachMM,2000*b.reach*Math.sin(Math.max(angle,rounded)/2))
  }
  return {fitted,summary:{changed:bones.length,peakRadians,peakFloat32Radians,peakReachMM}}
}

export function installBodyFrames({assets,body}){
  const spec=JSON.parse(assets.get('model.json')),s=spec.body
  if(s.bodyFrames!==undefined||s.helperFit?.version!==1)throw Error('Expected a fitted helper rig')
  const source=assets.get('body.student'),ref=s.parameters.jointRotation
  const stored=readArray(source,ref)
  if(ref[0]!=='f4'||ref[1]<s.layerBytes||stored.length!==body.jointRotation.length||
     !stored.every((v,i)=>v===body.jointRotation[i]))throw Error('Stale body frames')
  const {fitted,summary}=fitBodyFrames(body)
  const start=ref[1],end=start+stored.byteLength
  for(const other of Object.values(s.parameters)){
    if(other===ref)continue
    const field=readArray(source,other)
    if(other[1]>=end)other[1]+=fitted.byteLength-stored.byteLength
    else if(other[1]+field.byteLength>start)throw Error('Overlapping body frames')
  }
  const bytes=Buffer.concat([source.subarray(0,start),Buffer.from(fitted.buffer),source.subarray(end)])
  ref[0]='f8'
  s.bodyFrames={version:1}
  assets.set('body.student',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return summary
}
