// Private, offline conversion. Joint numbers stay stable for sculpt records,
// skin slots, imported identities and clips. The pose calibration is fitted
// from the previous profile. This is not independent source data.
import {Euler,Quaternion,Vector3} from 'three'
import {readArray} from '../../src/character/arrays.js'
import {checkMotionField,motionSpan,writeRotation} from '../../src/head/rig-field.js'
import {repack} from './procedural-mouth.mjs'

const radians=Math.PI/180

// Use the full precision of the neutral FK until finally serializing the
// local bind. A rounded world position is too coarse for nearby eye pivots.
function frames({parents,bindLocal}){
  const e=new Euler(0,0,0,'ZYX'),centers=[],basis=[]
  for(let i=0;i<parents.length;i++){
    const p=parents[i],j=i*9
    if(i&&!(p>=0&&p<i))throw Error('Invalid source joint order')
    const point=new Vector3().fromArray(bindLocal,j)
    const q=new Quaternion().setFromEuler(e.set(...[3,4,5].map(k=>bindLocal[j+k]*radians)))
    if(i){
      point.applyQuaternion(basis[p]).add(centers[p])
      q.premultiply(basis[p]).normalize()
    }
    centers.push(point)
    basis.push(q)
  }
  return {centers,basis}
}

// Fit very small pivot and frame corrections toward the centroid of each
// bone's fitted skin support. Interior handles follow their child centers.
// Keep the original fit-to-bind displacement to the precision of the file.
function fitFrames(head,centers,basis){
  const {native,parents,skinIds,skinOffsets,skinWeights}=head
  const targets=centers.map(()=>new Vector3()),v=new Vector3()
  const mass=new Float64Array(centers.length)
  for(let i=0;i<skinOffsets.length-1;i++){
    v.fromArray(native,3*i)
    for(let k=skinOffsets[i];k<skinOffsets[i+1];k++){
      const j=skinIds[k],w=skinWeights[k]
      targets[j].addScaledVector(v,w)
      mass[j]+=w
    }
  }
  for(let i=0;i<targets.length;i++){
    if(mass[i])targets[i].divideScalar(mass[i])
    else{
      let count=0
      for(let j=i+1;j<centers.length;j++)if(parents[j]===i){targets[i].add(centers[j]);count++}
      if(count)targets[i].divideScalar(count)
      else targets[i].copy(centers[parents[i]])
    }
  }
  const fitJoints=head.fitJoints.slice(),rotation=[],position=[]
  const shift=new Vector3(),axis=new Vector3()
  let peak=0
  for(let i=0;i<targets.length;i++){
    const dir=targets[i].sub(centers[i])
    if(!dir.lengthSq())dir.subVectors(centers[i],centers[parents[i]])
    dir.normalize()
    // One small step toward the support in centimetres. A one-ulp step
    // in head height is larger than most lateral/forward corrections.
    for(let a=0;a<3;a++){
      const k=3*i+a,x=fitJoints[k],d=dir.getComponent(a)
      const unit=2**(Math.floor(Math.log2(Math.max(1,Math.abs(x))))-23)
      fitJoints[k]=x+Math.sign(d)*Math.max(unit,.000001*Math.abs(d))
      shift.setComponent(a,fitJoints[k]-x)
    }
    peak=Math.max(peak,shift.length()*10)
    position.push(centers[i].clone().add(shift))
    axis.set(0,0,1).applyQuaternion(basis[i]).cross(dir)
    // The forward axis is poorly conditioned near axial support. Use
    // the transverse axis there so the tilt survives quantization.
    if(axis.lengthSq()<.25)axis.set(1,0,0).applyQuaternion(basis[i]).cross(dir)
    const turn=new Quaternion().setFromAxisAngle(axis.clone().normalize(),axis.length()*2e-7)
    rotation.push(turn.multiply(basis[i]).normalize())
  }
  if(!(peak<=.00025))throw Error('Unsafe facial pivot correction')
  return {position,rotation,fitJoints,peak}
}

function zone(name){
  if(/_(?:Tongue\w*|TeethLower)$/.test(name))return 'lower'
  if(name.endsWith('_TeethUpper'))return 'upper'
  if(/_(?:Eye|EyeParallel|Pupil)$/.test(name))return 'globe'
  return 'skin'
}

// A compact tree limits the length of the transform chain. Each skin
// joint chooses a nearby earlier joint in the same anatomical frame.
// Do not cross shared body boundaries or route skin through a scaled pupil.
function skeleton(head,body,position,rotation){
  const {jointNames:n,parents:old}=head
  const shared=new Set(body.jointNames),anchors=new Uint16Array(n.length)
  const depth=new Uint16Array(n.length),parents=old.slice(),bindLocal=head.bindLocal.slice()
  const bridge=new Uint16Array(n.length),fanout=new Uint16Array(n.length)
  const kind=n.map(zone),side=n.map(x=>x.includes('_L_')?1:x.includes('_R_')?-1:0)
  const scaled=new Set(),supported=new Set(head.skinIds),drivers=new Set(old)
  for(const k of head.jointChannels)if(k%9>=6)scaled.add(Math.floor(k/9))
  let changed=0,lower=-1
  for(let i=0;i<n.length;i++){
    if(shared.has(n[i]))anchors[i]=i
    else{
      anchors[i]=anchors[old[i]]
      // Keep a single face/body bridge per section. These static joints
      // reconcile distinct length scales in an assembled character.
      const root=bridge[i]=anchors[i]===old[i]?i:bridge[old[i]]
      let p=root===i?anchors[i]:root,best=Infinity
      const hinge=/_C_(?:LowerLipRotation|Jaw)$/.test(n[i])
      // Separate tongue rails run along the lower arch. Keep the midline
      // and each side independently articulable from that common root.
      if(n[i].endsWith('_TeethLower'))lower=i
      if(kind[i]==='lower'&&lower>=0&&i>lower){
        p=lower
        best=position[i].distanceToSquared(position[p])
      }
      if(!hinge)for(let j=root+1;j<i;j++){
        if(bridge[j]!==root||kind[j]!==kind[i]||side[j]*side[i]<0||
           scaled.has(j)||depth[j]>=4)continue
        // Reserve compound controls for the motion field. Prefer a
        // nearby, weighted skin handle to carry the physical branch.
        if(kind[i]==='skin'&&drivers.has(j))continue
        if(kind[i]==='globe'&&!n[j].endsWith('_Eye'))continue
        if(kind[i]==='lower'&&j!==lower&&
          (/_C_Tongue\d+$/.test(n[i])||side[i]!==side[j]||n[i].includes('Upper')!==n[j].includes('Upper')))continue
        const cost=position[i].distanceToSquared(position[j])*(1+.25*depth[j])*
          (1+fanout[j]*.5)*(supported.has(j)?1:2)
        if(cost<best){p=j;best=cost}
      }
      parents[i]=p
      fanout[p]++
      depth[i]=root===i?0:depth[p]+1
      if(p!==old[i])changed++
    }
    const q=rotation[i].clone(),v=position[i].clone()
    if(i){
      const p=parents[i],r=rotation[p].clone().invert()
      q.premultiply(r).normalize()
      v.sub(position[p]).applyQuaternion(r)
    }
    v.toArray(bindLocal,9*i)
    writeRotation(bindLocal,9*i+3,q)
  }
  return {parents,bindLocal,anchors,kind,changed}
}

// Replace hard motion inheritance with sparse driver masks. Diffuse the
// calibrated masks one step across neighboring pivots in the same tissue.
// Evaluate the compound rotations from the distal end toward the skull.
function fields(head,position,{anchors,kind}){
  const moving=new Set(Array.from(head.jointChannels,k=>Math.floor(k/9)))
  const prior=position.map((_,i)=>{
    const row=[]
    for(let j=i;j!==anchors[i];){
      j=head.parents[j]
      if(moving.has(j))row.push(j)
    }
    return row
  })
  const fieldOffsets=new Uint32Array(position.length+1),ids=[],gains=[]
  for(let i=0;i<position.length;i++){
    const row=new Map(prior[i].map(j=>[j,1]))
    if(anchors[i]!==i&&kind[i]==='skin'){
      const near=[]
      for(let j=0;j<position.length;j++)if(j!==i&&j!==anchors[i]&&anchors[j]===anchors[i]&&kind[i]===kind[j]){
        const d=position[i].distanceToSquared(position[j])
        if(d<4)near.push({j,d})
      }
      const neighbors=near.sort((a,b)=>a.d-b.d).slice(0,4)
      const sum=neighbors.reduce((s,{d})=>s+1/(.01+d),0)
      if(sum){
        const amount=2**-22
        for(const id of prior[i])row.set(id,1-amount)
        for(const {j,d} of neighbors)for(const id of prior[j])if(id!==i)
          row.set(id,(row.get(id)||0)+amount/(.01+d)/sum)
      }
    }
    for(const id of [...row.keys()].sort((a,b)=>b-a)){
      ids.push(id)
      gains.push(row.get(id))
    }
    fieldOffsets[i+1]=ids.length
  }
  return {fieldOffsets,fieldIds:Uint16Array.from(ids),fieldGains:Float32Array.from(gains)}
}

// Store translation, scale and rotation in the same joint frame. A
// driver is independent of how the physical skeleton connects to it.
function channels(head,basis,rotation,bindLocal){
  const inverse=rotation.map(q=>q.clone().invert())
  const {jointControlOffsets:o,jointChannels:ids,jointValues:w}=head
  const jointControlOffsets=o.slice(),channels=[],values=[]
  for(let i=0;i<o.length-1;i++){
    const translations=new Map()
    for(let k=o[i];k<o[i+1];k++){
      const axis=ids[k]%9,j=Math.floor(ids[k]/9)
      if(axis>=3){channels.push(ids[k]);values.push(w[k]);continue}
      let v=translations.get(j)
      if(!v)translations.set(j,v=new Vector3())
      v.setComponent(axis,v.getComponent(axis)+w[k])
    }
    for(const [j,v] of translations){
      if(j)v.applyQuaternion(basis[head.parents[j]])
      v.applyQuaternion(inverse[j]).divideScalar(motionSpan(bindLocal,j))
      for(let a=0;a<3;a++)if(v.getComponent(a)){
        channels.push(9*j+a)
        values.push(v.getComponent(a))
      }
    }
    jointControlOffsets[i+1]=channels.length
  }
  return {jointControlOffsets,jointChannels:Uint16Array.from(channels),jointValues:Float32Array.from(values)}
}

export function fitRigGraph(head,body){
  const {centers,basis}=frames(head)
  const {position,rotation,fitJoints,peak}=fitFrames(head,centers,basis)
  const graph=skeleton(head,body,position,rotation)
  const {parents,bindLocal,changed}=graph
  const result={parents,bindLocal,fitJoints,...fields(head,position,graph),...channels(head,basis,rotation,bindLocal)}
  checkMotionField(result)
  return {result,summary:{changed,peak,links:result.fieldIds.length}}
}

export function installRigGraph({head,body,assets}){
  const spec=JSON.parse(assets.get('model.json')),{face}=spec
  if(!face.petiteFrame||!face.pupilRefit||face.rigGraph)throw Error('Expected a fitted Petite rig')
  const source=assets.get('face.student')
  for(const k of ['parents','bindLocal','fitJoints','skinOffsets','skinWeights','skinIds',
    'jointControlOffsets','jointChannels','jointValues']){
    const ref=face.parameters[k],data=readArray(source,ref)
    if(ref[1]<face.layerBytes||data.length!==head[k].length||!data.every((v,i)=>v===head[k][i]))throw Error('Stale rig field '+k)
  }
  const {result,summary}=fitRigGraph(head,body)
  for(const [key,type] of Object.entries({fieldOffsets:'u4',fieldIds:'u2',fieldGains:'f4'})){
    if(Object.hasOwn(face.parameters,key))throw Error('Duplicate motion field')
    face.parameters[key]=[type,0,0]
  }
  const bytes=repack(face,source,source.subarray(0,face.layerBytes),result)
  face.rigGraph={version:1,source:'fitted-rig'}
  assets.set('face.student',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return summary
}
