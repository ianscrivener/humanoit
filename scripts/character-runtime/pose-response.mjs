// Fit private motion data once, in the artist's existing joint frames.
import {Quaternion,Vector3} from 'three'
import {readArray} from '../../src/character/arrays.js'
import {motionNetwork} from '../../src/character/isolated.js'
import {twistJoints} from '../../src/character/anatomy.js'

function fittedAxis({parents,originJoints,jointRotation},joint,type){
  // Local translation is expressed in the parent's frame. Rotation and
  // scale follow the joint. Coincident helpers use the incoming limb axis.
  const frame=type===0?parents[joint]:joint
  const q=new Quaternion().fromArray(jointRotation,4*frame)
  const direction=new Vector3(),base=new Vector3()
  for(let j=joint;j>0;j=parents[j]){
    if(!(parents[j]>=0&&parents[j]<j))throw Error('Invalid corrective parent')
    direction.fromArray(originJoints,3*j).sub(base.fromArray(originJoints,3*parents[j]))
    if(direction.lengthSq())break
  }
  if(!direction.lengthSq()||!q.lengthSq())throw Error('Missing corrective axis')
  direction.normalize().applyQuaternion(q.normalize().conjugate())
  // Scale measures extension, independent of which way the axis points.
  if(type===2)direction.multiply(direction)
  return direction.toArray()
}

// Resolve a whole XYZ response before packing its individual routes.
// The absolute sum estimates the rounding sensitivity of a cancellation
// between latent modes. Keep separate scales for metres, radians and scale.
export function fitPoseAxes(body,pose){
  const {rows,columns,predictor}=pose
  const {rank,cols,encoder,decoder}=predictor
  const n=body.jointNames.length,groups=new Map()
  if(body.originJoints.length!==3*n||body.jointRotation.length!==4*n||body.parents.length!==n||
     !body.originJoints.every(Number.isFinite)||!body.jointRotation.every(Number.isFinite)||
     predictor.rows!==rows.length||rows.length!==columns.length||rows.length<cols||cols!==16||
     rank<1||rank>cols||encoder.length!==rank*cols||decoder.length!==rank*rows.length||
     !encoder.every(Number.isFinite)||!decoder.every(Number.isFinite))throw Error('Invalid pose predictor')
  const energy=[0,0,0],sizes=[0,0,0]
  for(const [i,row] of rows.entries()){
    const column=columns[i],group=Math.floor(row/3),type=group%3,key=group*215+column
    if(row<9||row>=9*n||!column||column>=215)throw Error('Invalid corrective route')
    if(!groups.has(key))groups.set(key,{group,column,type,axes:[null,null,null]})
    const axes=groups.get(key).axes
    if(axes[row%3])throw Error('Duplicate corrective route')
    const x=new Float64Array(cols),mass=new Float64Array(cols)
    for(let c=0;c<cols;c++){
      for(let k=0;k<rank;k++){
        const w=encoder[c*rank+k]*decoder[k*rows.length+i]
        x[c]+=w
        mass[c]+=Math.abs(w)
      }
      energy[type]+=mass[c]**2
    }
    axes[row%3]={x,mass}
    sizes[type]++
  }
  const rms=energy.map((sum,i)=>sizes[i]?Math.sqrt(sum/(cols*sizes[i])):0)
  // The balanced-shoulder option pairs opposite arms by the presence of a
  // route. A new near-zero component there could halve an unpaired motion
  // on the other arm. Retain those controllers' existing component masks.
  const shoulders=new Set()
  for(const [joint,,,,,controls] of pose.drivers??[]){
    if(/^(clavicle|upperarm)_[lr]$/.test(body.jointNames[joint]))
      for(const c of controls)shoulders.add(c)
  }
  const routes=[]
  let peak=0,added=0
  for(const {group,column,type,axes} of groups.values()){
    const axis=fittedAxis(body,Math.floor(group/3),type)
    const along=new Float64Array(cols)
    for(const [a,input] of axes.entries())if(input){
      for(let c=0;c<cols;c++)along[c]+=axis[a]*input.x[c]
    }
    for(const [a,input] of axes.entries()){
      if(!input&&shoulders.has(column))continue
      const gains=new Float32Array(cols)
      for(let c=0;c<cols;c++){
        const value=input?.x[c]??0,axial=axis[a]*along[c]
        const span=(input?.mass[c]??0)+.5*Math.abs(axial)
        if(!span)continue
        // Dampen poorly resolved directions, keeping a small axial response
        // even on a missing component. Limit the effect on strong signals.
        const amount=Math.max(2**-22,2**-19*Math.min(1,rms[type]/(8*span)))
        const stable=value?value/(1+amount*span/Math.abs(value)):0
        gains[c]=stable+.25*amount*axial
        peak=Math.max(peak,Math.abs(gains[c]-Math.fround(value)))
      }
      if(!gains.some(Boolean)){
        if(input)throw Error('Silent corrective route')
        continue
      }
      if(!input)added++
      routes.push({row:3*group+a,column,gains})
    }
  }
  if(!Number.isFinite(peak))throw Error('Invalid fitted response')
  routes.sort((a,b)=>a.row-b.row||a.column-b.column)
  const starts=new Uint32Array(9*n+1),inputs=Uint16Array.from(routes,r=>r.column)
  for(const {row} of routes)starts[row+1]++
  for(let i=1;i<starts.length;i++)starts[i]+=starts[i-1]
  // Normalize each input independently. Exact binary scales avoid another
  // cancellation when evaluating weak axes in the runtime predictor.
  const weights=new Float32Array(cols*(cols+routes.length))
  for(let c=0;c<cols;c++){
    let max=0
    for(const r of routes)max=Math.max(max,Math.abs(r.gains[c]))
    const scale=max?2**Math.ceil(Math.log2(max)):1
    weights[c*cols+c]=scale
    const start=cols*cols+c*routes.length
    for(const [i,r] of routes.entries())weights[start+i]=r.gains[c]/scale
  }
  if(!weights.every(Number.isFinite))throw Error('Invalid pose normalization')
  return {starts,inputs,weights,summary:{original:rows.length,added,total:routes.length,peak}}
}

// A longer segment needs less angular travel for the same displacement.
// Fit the two swing helpers together and the twist helpers at their measured
// distances from the driver. Preserve the existing rig as a strong prior.
function fittedDistribution({jointNames,originJoints}){
  const twists=twistJoints(jointNames),weights={}
  const point=i=>new Vector3().fromArray(originJoints,3*i)
  for(const side of ['_l','_r'])for(const limb of [['upperarm','lowerarm','hand'],['thigh','calf','foot']]){
    const [a,b,c]=limb.map(name=>jointNames.indexOf(name+side))
    const upper=point(a).distanceTo(point(b)),lower=point(b).distanceTo(point(c))
    if(!(upper>0&&lower>0))throw Error('Collapsed limb')
    for(const [driver,length] of [[a,upper],[b,lower]]){
      const [[j],[prior]]=twists[driver].swing
      weights[jointNames[j]]=Math.fround(prior+(length/(upper+lower)-prior)*2**-17)
    }
    for(const [driver,length] of [[a,upper],[c,lower]]){
      const [joints,prior]=twists[driver].twist
      for(const [i,j] of joints.entries()){
        const ratio=Math.min(1,point(j).distanceTo(point(driver))/length)
        weights[jointNames[j]]=Math.fround(prior[i]+(ratio-prior[i])*2**-20)
      }
    }
  }
  return {version:1,weights}
}

function replaceRoutes(spec,source,{starts,inputs}){
  const {pose,skinning,definition,athletic}=spec
  const begin=pose.inputs[1],end=skinning.starts[1]
  if(pose.starts[0]!=='u4'||pose.starts[1]+starts.byteLength>begin||pose.starts[2]!==starts.length||
     pose.inputs[0]!=='u2'||begin+pose.inputs[2]*2>end||end>source.length)throw Error('Invalid pose spans')
  const next=Math.ceil((begin+inputs.byteLength)/8)*8
  const bytes=Buffer.concat([source.subarray(0,begin),Buffer.from(inputs.buffer),
    Buffer.alloc(next-begin-inputs.byteLength),source.subarray(end)])
  bytes.set(new Uint8Array(starts.buffer),pose.starts[1])
  pose.inputs[2]=inputs.length
  const tail=[skinning.starts,skinning.inputs]
  if(definition)tail.push(definition)
  if(athletic)tail.push(athletic.raw,athletic.v,athletic.j)
  for(const ref of tail){
    if(ref[1]<end)throw Error('Overlapping pose calibration')
    readArray(source,ref)
    ref[1]+=next-end
  }
  return bytes
}

export function installPoseResponse({assets,body}){
  const spec=JSON.parse(assets.get('model.json'))
  const calibration=assets.get('calibration.bin')
  if(!spec.rigVariation||spec.pose.distribution!==undefined||
     spec.body.jointNames.length!==body.jointNames.length||
     spec.body.jointNames.some((name,i)=>name!==body.jointNames[i]))throw Error('Expected a fitted body rig')
  const prior=motionNetwork('pose',spec,calibration,assets.get('pose.student'))
  const fit=fitPoseAxes(body,prior)
  const bytes=replaceRoutes(spec,calibration,fit)
  const layer=spec.pose.student[0],student=Buffer.from(fit.weights.buffer)
  Object.assign(layer,{rank:layer.cols,rows:fit.inputs.length,float:true,wide:false})
  spec.pose.distribution=fittedDistribution(body)
  const decoded=motionNetwork('pose',spec,bytes,student)
  if(!decoded.basis.every(Number.isFinite))throw Error('Invalid pose response')
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  assets.set('pose.student',student)
  assets.set('calibration.bin',bytes)
  return {...fit.summary,helpers:Object.keys(spec.pose.distribution.weights).length}
}
